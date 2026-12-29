import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const CRON_TASKS_PATH = path.resolve(process.cwd(), "scripts", "cron-tasks.sh");
const gitBash = path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe");
const bash = process.platform === "win32" && existsSync(gitBash) ? gitBash : "bash";

test("cron-tasks.sh has no ${var:-{...}} default-value traps", async () => {
  // Bash ${var:-default} does not honor nested braces: "${2:-{}}" is parsed
  // as "${2:-{}" followed by a literal "}", so a non-empty $2 gets a stray
  // "}" appended. This produced malformed JSON on every cron sync call and
  // caused HTTP 400 from /api/cron/ingest. Guard against the exact pattern.
  const source = await readFile(CRON_TASKS_PATH, "utf8");
  const offenders = source
    .split("\n")
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => {
      const code = line.replace(/#.*$/, "");
      return /\$\{[^{}]*:-\{/.test(code);
    });

  assert.deepEqual(
    offenders,
    [],
    `Found \${var:-{...}} pattern — use an explicit if-branch instead:\n${offenders
      .map(({ number, line }) => `  ${CRON_TASKS_PATH}:${number}: ${line.trim()}`)
      .join("\n")}`
  );
});

test("cron-tasks.sh passes bash -n syntax check", async (context) => {
  try {
    await execFileAsync(bash, ["-n", CRON_TASKS_PATH]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      context.skip("bash is not installed in this environment; CI validates the script on Linux");
      return;
    }

    assert.fail(`bash -n reported a syntax error in cron-tasks.sh: ${String(error)}`);
  }
});

// Исполняем ветку настоящего bash-скрипта без запуска watchdog и чтения .env.
// Все обращения к БД, сети и командам записи заменены локальными функциями.
async function runRecordTask(
  task: "sync-bio-records" | "event-night",
  { summary = '{"updated":0}', recordStatus = 0, bioUpdates = 0, bioStatus = 0, apiStatus = 0 } = {}
) {
  const source = (await readFile(CRON_TASKS_PATH, "utf8")).replace(/\r\n/g, "\n");
  const helpers = source.slice(source.indexOf("extract_json_number()"), source.indexOf("ensure_expected_job()"));
  const branch = source.split(`\n  ${task})\n`)[1]?.split("\n    ;;")[0];
  assert.ok(branch);
  const input = `
    set -euo pipefail
    exec 3>&1
    APP_DIR=.
    LOG_DIR=.
    log() { echo "LOG $*" >&3; }
    send_tg_alert() { :; }
    describe_curl_failure() { echo "curl exit=$1"; }
    call_api() { echo "API $1 $2" >&3; echo 200; return ${apiStatus}; }
    date() { echo 05; }
    rm() { :; }
    grep() { if [[ "$1" == "-E" ]]; then echo DATABASE_URL=mock; else command grep "$@"; fi; }
    psql() { echo test-event; }
    timeout() { shift 3; "$@"; }
    node() {
      echo "NODE $*" >&3
      case "$1" in
        scripts/sync-fighter-records.js)
          echo '{"updated":99}'
          echo "$RECORD_SUMMARY"
          return ${recordStatus} ;;
        scripts/sync-bio-records.js) echo '{"updated":${bioUpdates}}'; return ${bioStatus} ;;
      esac
    }
    ${helpers}
    ${branch}
  `;
  const result = spawnSync(bash, ["--noprofile", "--norc", "-s"], {
    input, encoding: "utf8", env: { ...process.env, RECORD_SUMMARY: summary }, timeout: 10000
  });
  if (result.error) throw result.error;
  assert.equal(result.status, bioStatus ? 1 : 0, result.stderr + result.stdout);
  const lines = result.stdout.split(/\r?\n/);
  const calls = lines.filter((line) => line.startsWith("NODE ")).map((line) => line.slice(5));
  const paths = lines.filter((line) => line.startsWith("API ")).map((line) => {
    assert.match(line, /^API \/api\/cron\/revalidate /);
    return JSON.parse(line.slice(line.indexOf("{"))).paths as string[];
  });
  return { calls, paths, log: result.stdout };
}

const recordPages = ["/fighters/[slug]", "/fighters", "/rankings", "/rankings/[division]", "/champions", "/russian-fighters"];
const noBash = (spawnSync(bash, ["--version"]).error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

test("daily records precede bio sync and invalidate the affected pages once", { skip: noBash }, async () => {
  const run = await runRecordTask("sync-bio-records", { summary: '{"updated": 2, "checked": 10}' });
  assert.deepEqual(run.calls, ["scripts/sync-fighter-records.js --daily --apply", "scripts/sync-bio-records.js --apply"]);
  assert.deepEqual(run.paths, [recordPages]);
  assert.deepEqual((await runRecordTask("sync-bio-records")).paths, []);
  assert.deepEqual((await runRecordTask("sync-bio-records", { bioUpdates: 1 })).paths, [recordPages]);
});

test("event night refreshes records after bouts and preserves the normal revalidation", { skip: noBash }, async () => {
  const run = await runRecordTask("event-night", { summary: '{"updated":3}' });
  assert.deepEqual(run.calls, [
    "scripts/sync-upcoming-events.js", "scripts/sync-event-fights.js",
    "scripts/sync-fighter-records.js --event-night --apply", "scripts/sync-fight-odds.js"
  ]);
  assert.equal(run.paths.length, 1);
  for (const page of [...recordPages, "/events/test-event", "/results"]) assert.ok(run.paths[0]?.includes(page));
  const unchanged = await runRecordTask("event-night");
  assert.deepEqual(unchanged.paths, [run.paths[0]?.filter((page) => !recordPages.includes(page))]);
});

test("a failed record sync logs the error and cannot suppress existing tasks", { skip: noBash }, async () => {
  const failure = { summary: "timeout", recordStatus: 124 };
  const daily = await runRecordTask("sync-bio-records", failure);
  assert.match(daily.log, /sync-fighter-records --daily FAILED .*124/);
  assert.ok(daily.calls.includes("scripts/sync-bio-records.js --apply"));
  const night = await runRecordTask("event-night", failure);
  assert.match(night.log, /sync-fighter-records --event-night FAILED .*124/);
  assert.ok(night.calls.includes("scripts/sync-fight-odds.js"));
  assert.ok(night.paths[0]?.includes("/events/test-event"));
  assert.ok(!night.paths[0]?.includes("/fighters/[slug]"));
  const partial = await runRecordTask("event-night", { summary: '{"updated":2,"failed":1}', recordStatus: 1 });
  assert.match(partial.log, /sync-fighter-records --event-night FAILED/);
  assert.ok(partial.paths[0]?.includes("/fighters/[slug]"));
});

test("daily revalidation survives a bio failure and logs its own HTTP failures", { skip: noBash }, async () => {
  const run = await runRecordTask("sync-bio-records", { summary: '{"updated":1}', bioStatus: 1, apiStatus: 22 });
  assert.deepEqual(run.paths, [recordPages]);
  assert.match(run.log, /sync-bio-records FAILED/);
  assert.match(run.log, /revalidate FAILED \(curl exit=22\)/);
});

test("cron-tasks.sh failure branches surface curl diagnostics, not 'ошибка при запуске'", async () => {
  // Earlier the FAILED branches sent a static 'ошибка при запуске' to Telegram,
  // which hid the actual cause (curl exit / HTTP code). Every POST-style
  // failure branch should now route through describe_curl_failure so the alert
  // carries the real reason.
  const source = await readFile(CRON_TASKS_PATH, "utf8");
  assert.doesNotMatch(
    source,
    /ошибка при запуске/,
    "Replace 'ошибка при запуске' with describe_curl_failure output in the FAILED branch."
  );
});
