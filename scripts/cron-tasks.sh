#!/bin/bash
# =============================================================
# FightBase Cron Tasks
# Usage: bash /opt/fightbase/scripts/cron-tasks.sh <task>
#
# Tasks:
#   drip-social    — publish next article to TG/VK
#   sync-news      — AI news discovery
#   sync-odds      — sync events + fights + odds
#   sync-roster    — sync fighter roster
#   sync-fight-history — восстановить историю боёв из архива ESPN
#   sync-photos-upcoming — фото из Sherdog бойцам ближайших турниров без портрета
#   sync-bio-records — рекорды бойцов и цифры в биографиях
#   indexnow       — сообщить Яндексу (IndexNow) об изменённых страницах
#   localize-upcoming — русское имя и биография новичкам ближайших турниров
#   retry-predictions — догенерировать пики, которые не сделал утренний sync-odds
#   event-night    — в окне турнирной ночи: результаты боёв и ревалидация страниц
# =============================================================
set -euo pipefail

APP_DIR="/opt/fightbase"
BASE_URL="http://localhost:3000"
LOG_DIR="/var/log/fightbase"
LOCK_DIR="/var/lock/fightbase"

mkdir -p "${LOCK_DIR}" "${LOG_DIR}"

MAX_RUNTIME_SECONDS="${MAX_RUNTIME_SECONDS:-1500}"

log_raw() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "${LOG_DIR}/cron.log"
}

reap_stuck_lock_holder() {
  local lockfile="$1"
  local holder state
  holder="$(fuser "${lockfile}" 2>/dev/null | tr -s ' ' | awk '{for(i=1;i<=NF;i++)if($i~/^[0-9]+$/){print $i; exit}}')"
  [ -z "${holder}" ] && return 1
  state="$(ps -o state= -p "${holder}" 2>/dev/null | tr -d ' ' || true)"
  if [[ "${state}" =~ ^[TZ] ]]; then
    log_raw "reaping stuck lock holder PID ${holder} (state ${state}) on ${lockfile}"
    kill -9 "${holder}" 2>/dev/null || true
    return 0
  fi
  return 1
}

TASK_ARG="${1:-}"
if [ -n "${TASK_ARG}" ]; then
  LOCKFILE="${LOCK_DIR}/${TASK_ARG}.lock"
  exec 9>"${LOCKFILE}"
  if ! flock -n 9; then
    if reap_stuck_lock_holder "${LOCKFILE}"; then
      sleep 1
      exec 9>"${LOCKFILE}"
      if ! flock -n 9; then
        log_raw "${TASK_ARG} still locked after reap, skipping"
        exit 0
      fi
      log_raw "${TASK_ARG} lock recovered after reaping stuck holder"
    else
      log_raw "${TASK_ARG} already running, skipping"
      exit 0
    fi
  fi

  SCRIPT_PID=$$
  # FD 9 must be closed in the watchdog (9>&-); otherwise it inherits the
  # flock on LOCKFILE and blocks every subsequent cron run until the sleep
  # ends. Using a plain subshell instead of `setsid -f` so $! captures the
  # real watchdog PID and the EXIT trap can kill it reliably.
  (
    sleep "${MAX_RUNTIME_SECONDS}"
    if kill -0 "${SCRIPT_PID}" 2>/dev/null; then
      echo "[$(date '+%Y-%m-%d %H:%M:%S')] ${TASK_ARG} exceeded ${MAX_RUNTIME_SECONDS}s, killing PID ${SCRIPT_PID}" >> "${LOG_DIR}/cron.log"
      kill -9 "${SCRIPT_PID}" 2>/dev/null || true
    fi
  ) 9>&- >/dev/null 2>&1 &
  WATCHDOG_PID=$!
  CURL_ERR_FILE="$(mktemp -t cron-tasks.curl.XXXXXX)"
  trap 'kill ${WATCHDOG_PID} 2>/dev/null || true; rm -f "${CURL_ERR_FILE}"' EXIT
fi

# Load secrets from .env (strip surrounding quotes)
if [ -f "${APP_DIR}/.env" ]; then
  while IFS='=' read -r key value; do
    value="${value%\"}"
    value="${value#\"}"
    value="${value%\'}"
    value="${value#\'}"
    export "$key=$value"
  done < <(grep -E '^(INGEST_CRON_SECRET|INTERNAL_API_SECRET|TELEGRAM_BOT_TOKEN|TELEGRAM_ALERTS_CHAT_ID)=' "${APP_DIR}/.env")
fi

SECRET="${INTERNAL_API_SECRET:-${INGEST_CRON_SECRET:-}}"
TASK="${1:-}"
TIMESTAMP=$(date '+%Y-%m-%d %H:%M:%S')

mkdir -p "${LOG_DIR}"

log() {
  echo "[${TIMESTAMP}] $1" >> "${LOG_DIR}/cron.log"
}

send_tg_alert() {
  local text="$1"
  local token="${TELEGRAM_BOT_TOKEN:-}"
  local chat="${TELEGRAM_ALERTS_CHAT_ID:-}"
  if [ -n "$token" ] && [ -n "$chat" ]; then
    curl -sf -X POST "https://api.telegram.org/bot${token}/sendMessage" \
      -H "Content-Type: application/json" \
      -d "{\"chat_id\": \"${chat}\", \"text\": \"${text}\", \"disable_notification\": true}" \
      > /dev/null 2>&1 || true
  fi
}

call_api() {
  local endpoint="$1"
  # Bash ${var:-default} does not honor nested braces, so "${2:-{}}" is parsed
  # as "${2:-{}" followed by a literal "}", appending a stray } to every
  # non-empty payload and breaking JSON. Default via a plain if-branch instead.
  local data="${2-}"
  if [ -z "${data}" ]; then
    data='{}'
  fi
  : > "${CURL_ERR_FILE}"
  curl --silent --show-error --fail --max-time 30 -w "\n%{http_code}" \
    -X POST "${BASE_URL}${endpoint}" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${SECRET}" \
    -d "${data}" 2>"${CURL_ERR_FILE}"
}

describe_curl_failure() {
  local rc="$1"
  local err
  err="$(tr '\n' ' ' < "${CURL_ERR_FILE}" 2>/dev/null | sed 's/  */ /g; s/^ *//; s/ *$//')"
  echo "curl exit=${rc}${err:+ err=${err}}"
}

process_jobs() {
  local rounds="${1:-6}"
  local pause="${2:-20}"
  sleep 30
  for i in $(seq 1 "$rounds"); do
    curl -sf -X POST "${BASE_URL}/api/cron/jobs" \
      -H "Content-Type: application/json" \
      -H "Authorization: Bearer ${SECRET}" \
      -d '{"limit": 5}' > /dev/null 2>&1 || true
    sleep "$pause"
  done
}

extract_json_field() {
  local json="$1"
  local field="$2"
  sed -n "s/.*\"${field}\":\"\\([^\"]*\\)\".*/\\1/p" <<< "${json}" | head -n1
}

# extract_json_field берёт строковые значения; для числовых нужен свой разбор.
extract_json_number() {
  local json="$1"
  local field="$2"
  sed -n "s/.*\"${field}\": *\\([0-9][0-9]*\\).*/\\1/p" <<< "${json}" | head -n1
}

RECORD_PATHS='"/fighters/[slug]","/fighters","/rankings","/rankings/[division]","/champions","/russian-fighters"'

# Возвращает число обновлений, в том числе при частичном сбое. На сбой
# источника не прерываем сверку биографий или публикацию результатов турнира.
sync_fighter_records() {
  local mode="$1" limit="$2" output updated rc=0
  output=$(cd "${APP_DIR}" && timeout -k 5s "${limit}" node scripts/sync-fighter-records.js "${mode}" --apply 2>&1) || rc=$?
  updated="$(extract_json_number "${output##*$'\n'}" "updated")" || updated=""
  if [ "${rc}" -ne 0 ] || [ -z "${updated}" ]; then
    log "sync-fighter-records ${mode} FAILED (exit=${rc}): ${output}"
  else
    log "sync-fighter-records ${mode}: ${output}"
  fi
  echo "${updated:-0}"
}

ensure_expected_job() {
  local task_name="$1"
  local expected_job="$2"
  local http_code="$3"
  local body="$4"

  if [ "${http_code}" != "200" ]; then
    return 0
  fi

  local actual_job
  actual_job="$(extract_json_field "${body}" "job")"

  if [ "${actual_job}" != "${expected_job}" ]; then
    log "${task_name} returned unexpected job: expected ${expected_job}, got ${actual_job:-<empty>} | body=${body}"
    send_tg_alert "❌ ${task_name}: API вернул задачу ${actual_job:-пусто} вместо ${expected_job}"
    exit 1
  fi
}

case "${TASK}" in
  drip-social)
    log "Starting drip-social"
    response=$(call_api "/api/cron/drip-social") || {
      rc=$?
      diag="$(describe_curl_failure "${rc}")"
      log "drip-social FAILED (${diag})"
      send_tg_alert "❌ Drip social: ${diag}"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    log "drip-social HTTP ${http_code}: ${body}"
    if [ "$http_code" = "200" ]; then
      published=$(echo "$body" | grep -o '"published":true' || true)
      if [ -n "$published" ]; then
        tg_title=$(echo "$body" | sed -n 's/.*"telegram":{[^}]*"title":"\([^"]*\)".*/\1/p')
        send_tg_alert "📢 Статья отправлена в ТГ/ВК: ${tg_title:-без названия}"
      else
        send_tg_alert "ℹ️ Drip social: нет статей для отправки"
      fi
    else
      send_tg_alert "❌ Drip social: HTTP ${http_code}"
    fi
    ;;

  sync-news)
    log "Starting sync-news"
    response=$(call_api "/api/cron/ingest" '{"job":"ai-discovery","lookbackHours":8,"limit":10,"status":"published"}') || {
      rc=$?
      diag="$(describe_curl_failure "${rc}")"
      log "sync-news FAILED (${diag})"
      send_tg_alert "❌ Сбор новостей: ${diag}"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    log "sync-news HTTP ${http_code}: ${body}"
    if [ "$http_code" = "200" ]; then
      ensure_expected_job "sync-news" "weekly-news" "$http_code" "$body"
      process_jobs 8 20
      send_tg_alert "✅ Сбор новостей завершён"
    else
      send_tg_alert "❌ Сбор новостей: HTTP ${http_code}"
    fi
    ;;

  sync-odds)
    log "Starting sync-odds"
    response=$(call_api "/api/cron/ingest" '{"job":"sync-odds"}') || {
      rc=$?
      diag="$(describe_curl_failure "${rc}")"
      log "sync-odds FAILED (${diag})"
      send_tg_alert "❌ Синхронизация турниров: ${diag}"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    log "sync-odds HTTP ${http_code}: ${body}"
    if [ "$http_code" = "200" ]; then
      ensure_expected_job "sync-odds" "sync-odds" "$http_code" "$body"
      process_jobs 6 20
      send_tg_alert "✅ Турниры + бои + прогнозы обновлены"
    else
      send_tg_alert "❌ Синхронизация турниров: HTTP ${http_code}"
    fi
    ;;

  sync-roster)
    log "Starting sync-roster"
    response=$(call_api "/api/cron/ingest" '{"job":"sync-roster"}') || {
      rc=$?
      diag="$(describe_curl_failure "${rc}")"
      log "sync-roster FAILED (${diag})"
      send_tg_alert "❌ Синхронизация бойцов: ${diag}"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    log "sync-roster HTTP ${http_code}: ${body}"
    if [ "$http_code" = "200" ]; then
      ensure_expected_job "sync-roster" "sync-roster" "$http_code" "$body"
      process_jobs 10 30
      send_tg_alert "✅ Бойцы обновлены"
    else
      send_tg_alert "❌ Синхронизация бойцов: HTTP ${http_code}"
    fi
    ;;

  sync-roster-upcoming)
    log "Starting sync-roster-upcoming"
    # Ежедневно, напрямую к скрипту: участники турниров ближайших 10 дней,
    # только неполные карточки (без привязки к ESPN, рекорда, фото или
    # антропометрии). Замены на коротком уведомлении иначе доходят до прогноза
    # пустыми, а еженедельный sync-roster догоняет их уже после боя.
    output=$(cd /opt/fightbase && node scripts/sync-espn-roster.js --days-back 1 --days-forward 10 --only-missing 2>&1) || {
      log "sync-roster-upcoming FAILED: ${output}"
      send_tg_alert "❌ Карточки к ближайшим турнирам: сбой синхронизации"
      exit 1
    }
    log "sync-roster-upcoming: ${output}"
    updated="$(echo "${output}" | sed -n 's/.*updated=\([0-9]*\).*/\1/p' | tail -n 1)"
    if [ "${updated:-0}" != "0" ]; then
      send_tg_alert "✅ Карточки к ближайшим турнирам: обновлено ${updated}"
    fi
    # Пустая запись-дубль бойца с ближайшего карда (пара «дубль=полный профиль»):
    # сама она не заполнится, склеивать нужно руками.
    duplicates="$(echo "${output}" | sed -n 's/^Suspected duplicates: //p' | tail -n 1)"
    if [ -n "${duplicates}" ]; then
      send_tg_alert "⚠️ Дубли бойцов ближайших турниров (пустая карточка=полный профиль): ${duplicates}"
    fi
    ;;

  sync-photos-upcoming)
    log "Starting sync-photos-upcoming"
    # Запасной источник фото: у новичков DWCS и замен портрета в ESPN нет, а
    # Sherdog отвечает с прода. Идёт после sync-roster-upcoming, чтобы ESPN
    # успел заполнить всё, что может.
    output=$(cd /opt/fightbase && node scripts/fill-fighter-photos-from-sherdog.js --days-back 1 --days-forward 10 --apply 2>&1) || {
      log "sync-photos-upcoming FAILED: ${output}"
      send_tg_alert "❌ Фото к ближайшим турнирам: сбой добора из Sherdog"
      exit 1
    }
    log "sync-photos-upcoming: ${output}"
    updated="$(echo "${output}" | sed -n 's/.*updated=\([0-9]*\).*/\1/p' | tail -n 1)"
    if [ "${updated:-0}" != "0" ]; then
      send_tg_alert "✅ Фото к ближайшим турнирам: добавлено ${updated} из Sherdog"
    fi
    ;;

  localize-upcoming)
    log "Starting localize-upcoming"
    # Русское имя и биография новичкам ближайших турниров (ESPN их не даёт).
    # Утром до sync-bio-records и sync-odds, второй раз после sync-odds, который
    # заводит бойцов новых боёв.
    output=$(cd /opt/fightbase && node scripts/localize-upcoming-fighters.js --days-forward 21 --apply 2>&1) || {
      log "localize-upcoming FAILED: ${output}"
      send_tg_alert "❌ Русские имена к ближайшим турнирам: сбой"
      exit 1
    }
    log "localize-upcoming: ${output}"
    updated="$(extract_json_number "${output}" "updated")"
    if [ "${updated:-0}" != "0" ]; then
      send_tg_alert "✅ Русские имена и биографии к ближайшим турнирам: ${updated}"
    fi
    ;;

  sync-fight-history)
    log "Starting sync-fight-history"
    # Идёт напрямую к скрипту, а не через /api/cron: источник здесь ESPN, и
    # эндпоинта под него нет. ufc.com, откуда историю брали раньше, отдаёт с
    # сервера 403 — Cloudflare блокирует дата-центры.
    # Двух месяцев хватает на свежие турниры, прогон идемпотентен. Глубокий
    # разбор архива запускается вручную с бо́льшим --months.
    output=$(cd /opt/fightbase && node scripts/sync-fight-history-from-espn.js --months 2 --apply 2>&1) || {
      log "sync-fight-history FAILED: ${output}"
      send_tg_alert "❌ История боёв: сбой синхронизации"
      exit 1
    }
    log "sync-fight-history: ${output}"
    # Сравниваем встречные строки за все годы, в том числе старые UFC 1–37.
    history_check=$(cd /opt/fightbase && node scripts/repair-ufc-fabricated-wins.js 2>&1) || {
      log "fight-history audit FAILED: ${history_check}"
      exit 1
    }
    log "fight-history audit: ${history_check}"
    new_rows="$(extract_json_number "${output}" "newRows")"
    fixed="$(extract_json_number "${output}" "resultsCorrected")"
    if [ "${new_rows:-0}" != "0" ] || [ "${fixed:-0}" != "0" ]; then
      send_tg_alert "✅ История боёв: +${new_rows:-0} боёв, исправлено исходов: ${fixed:-0}"
    fi
    ;;

  sync-bio-records)
    log "Starting sync-bio-records"
    # Сначала сверяем рекорды после утренних синков истории и ростера.
    records_updated="$(sync_fighter_records --daily 900s)"
    bio_rc=0
    output=$(cd "${APP_DIR}" && node scripts/sync-bio-records.js --apply 2>&1) || bio_rc=$?
    if [ "${bio_rc}" -ne 0 ]; then
      log "sync-bio-records FAILED: ${output}"
      send_tg_alert "❌ Биографии: сбой сверки рекордов"
    else
      log "sync-bio-records: ${output}"
    fi
    bio_updated="$(extract_json_number "${output##*$'\n'}" "updated")"
    if [ "${records_updated}" != "0" ] || [ "${bio_updated:-0}" != "0" ]; then
      if response=$(call_api "/api/cron/revalidate" "{\"paths\":[${RECORD_PATHS}]}"); then
        log "sync-bio-records revalidate HTTP $(echo "$response" | tail -n1)"
      else
        rc=$?
        log "sync-bio-records revalidate FAILED ($(describe_curl_failure "${rc}"))"
      fi
    fi
    if [ "${bio_rc}" -ne 0 ]; then exit 1; fi
    ;;

  indexnow)
    # Раз в час шлём в IndexNow всё, что изменилось после прошлой удачной отправки.
    # Время отправки храним в файле: если запуск упал, следующий захватит пропущенное.
    log "Starting indexnow"
    state_file="${LOG_DIR}/indexnow.last"
    started_at="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    since="$(cat "${state_file}" 2>/dev/null || true)"
    response=$(call_api "/api/cron/indexnow" "{\"since\":\"${since}\"}") || {
      rc=$?
      log "indexnow FAILED ($(describe_curl_failure "${rc}"))"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    log "indexnow HTTP ${http_code}: ${body}"
    if [ "$http_code" = "200" ]; then
      echo "${started_at}" > "${state_file}"
    fi
    ;;

  silence-check)
    log "Starting silence-check"
    response=$(curl -sf -w "\n%{http_code}" "${BASE_URL}/api/ops/diagnostics" \
      -H "Authorization: Bearer ${SECRET}") || {
      log "silence-check FAILED to reach diagnostics endpoint"
      send_tg_alert "⚠️ Silence check: не удалось опросить /api/ops/diagnostics"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    if [ "$http_code" != "200" ]; then
      log "silence-check HTTP ${http_code}"
      send_tg_alert "⚠️ Silence check: HTTP ${http_code}"
      exit 0
    fi
    warnings=$(echo "$body" | sed -n 's/.*"warnings":\[\([^]]*\)\].*/\1/p')
    if [ -n "$warnings" ] && [ "$warnings" != "" ]; then
      log "silence-check warnings: ${warnings}"
      send_tg_alert "⚠️ FightBase diagnostics: ${warnings}"
    else
      log "silence-check ok"
    fi
    ;;

  retry-predictions)
    # sync-odds зовёт модель раз в сутки, и в окно перед турниром попадают всего
    # два-три прогона. Если в эти дни лежит мост, пиков у боёв так и не будет:
    # 8–10.10.2026 так остались без прогноза 10 из 12 боёв Allen vs. Duncan.
    # Дозапуск трогает только бои, которым нужен разбор (--ai-only), поэтому
    # в обычный день модель не вызывается вовсе. Лежащий мост не алертим здесь:
    # это делает bridge-check.
    bridge_url="${BRIDGE_HEALTH_URL:-http://127.0.0.1:8787/healthz}"
    if ! curl -sf -m 30 "${bridge_url}" | grep -q '"loggedIn": *true'; then
      log "retry-predictions skipped: мост недоступен"
      exit 0
    fi
    output=$(cd /opt/fightbase && node scripts/generate-prediction-snapshots.js --ai-only 2>&1) || {
      log "retry-predictions FAILED: ${output}"
      send_tg_alert "❌ Дозапуск прогнозов: сбой генерации"
      exit 1
    }
    summary="$(echo "${output}" | grep '^AI copy:' | tail -n 1)"
    log "retry-predictions: ${summary:-no AI summary}"
    generated="$(echo "${summary}" | sed -n 's/.*generated \([0-9]*\).*/\1/p')"
    if [ "${generated:-0}" != "0" ]; then
      (cd /opt/fightbase && node scripts/send-pending-push-notifications.js --type predictions >> "${LOG_DIR}/cron.log" 2>&1) || true
      send_tg_alert "✅ Дозапуск прогнозов: новых пиков ${generated}"
    fi
    ;;

  bridge-check)
    # Мост к Codex на VPS (ops/codex-bridge): прод ходит к нему через SSH-туннель
    # на 127.0.0.1:8787. Если туннель или мост упали либо протух логин Codex,
    # новости молча уходят на DeepSeek, а прогнозы не генерируются вовсе.
    # Проверяем до утренних sync-odds и sync-news, чтобы успеть починить.
    log "Starting bridge-check"
    bridge_url="${BRIDGE_HEALTH_URL:-http://127.0.0.1:8787/healthz}"
    body=$(curl -sf -m 30 "${bridge_url}") || {
      log "bridge-check FAILED: ${bridge_url} недоступен"
      send_tg_alert "❌ Мост Codex недоступен с прода: проверь codex-bridge-tunnel на проде и codex-bridge на VPS"
      exit 1
    }
    if ! echo "$body" | grep -q '"ok": *true'; then
      log "bridge-check unexpected body: ${body}"
      send_tg_alert "❌ Мост Codex отвечает неожиданно: ${body}"
      exit 1
    fi
    if ! echo "$body" | grep -q '"loggedIn": *true'; then
      log "bridge-check: Codex не залогинен: ${body}"
      send_tg_alert "❌ Codex на VPS разлогинился: sudo -H -u codexbridge codex login --device-auth"
      exit 1
    fi
    log "bridge-check ok: ${body}"
    ;;

  telegram-picks)
    # Раз в час: пост с пиками ближайшего турнира в Telegram-канал и сообщество VK,
    # правка до начала турнира, закреп, а после турнира — итоги с картинкой-сводкой
    # (lib/telegram-picks-runner.ts, lib/vk-picks-runner.ts).
    log "Starting telegram-picks"
    response=$(call_api "/api/cron/telegram-picks") || {
      rc=$?
      log "telegram-picks FAILED ($(describe_curl_failure "${rc}"))"
      exit 1
    }
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | head -n -1)
    log "telegram-picks HTTP ${http_code}: ${body}"
    ;;

  event-night)
    # Каждые 15 минут: в окне турнирной ночи подтянуть результаты боёв и
    # ревалидировать страницы. Раньше это делал GitHub Actions по расписанию
    # */15, но GitHub режет частые запуски: на UFC 334 (15.11.2026) workflow
    # пришёл в 20:07 и 23:56 UTC и больше ни разу, результаты появились только
    # с утренним sync-odds в 06:00 UTC.
    # Окно — то же, что в lib/event-night.ts. Вне окна выходим молча, без
    # строки в логе.
    db_url="$(grep -E '^DATABASE_URL=' "${APP_DIR}/.env" | head -n1 | cut -d= -f2- | tr -d "\"'")"
    db_url="${db_url%%\?*}"
    slugs=$(psql "${db_url}" -t -A -c "SELECT slug FROM \"Event\" WHERE status IN ('upcoming','live') AND now() BETWEEN coalesce(\"earlyPrelimsAt\", \"prelimsAt\", \"mainCardAt\", date - interval '3 hours') - interval '3 hours' AND coalesce(\"mainCardAt\", \"prelimsAt\", \"earlyPrelimsAt\", date + interval '24 hours') + interval '6 hours';" 2>/dev/null) || {
      log "event-night FAILED: запрос окна турнирной ночи к базе"
      exit 1
    }
    slugs="$(echo "${slugs}" | tr -d '\r' | grep -v '^$' || true)"
    if [ -z "${slugs}" ] && [ "${EVENT_NIGHT_FORCE:-}" != "1" ]; then
      exit 0
    fi
    log "Starting event-night: $(echo "${slugs:-force}" | tr '\n' ' ')"

    # Скрипты зовём напрямую, а не задачей sync-odds: та каждый раз ходит в
    # The Odds API, а у него 500 запросов в месяц — 15-минутный шаг съел бы их
    # за три-четыре турнира. Результатам коэффициенты не нужны.
    failed_marker="${LOG_DIR}/event-night.failed"
    output=$(cd "${APP_DIR}" && node scripts/sync-upcoming-events.js 2>&1 && node scripts/sync-event-fights.js 2>&1) || {
      log "event-night sync FAILED: $(echo "${output}" | tail -n 5 | tr '\n' ' ')"
      # Один алерт на серию сбоев, а не каждые 15 минут всю ночь.
      if [ ! -f "${failed_marker}" ]; then
        : > "${failed_marker}"
        send_tg_alert "❌ Турнирная ночь: сбой синхронизации результатов, см. cron.log"
      fi
      exit 1
    }
    rm -f "${failed_marker}"
    log "event-night sync: $(echo "${output}" | tail -n 1)"

    paths='"/events/[slug]","/predictions/[eventSlug]/[fightSlug]","/predictions","/events","/results","/"'
    records_updated="$(sync_fighter_records --event-night 180s)"
    if [ "${records_updated}" != "0" ]; then
      paths="${paths},${RECORD_PATHS}"
    fi

    # Коэффициенты — раз в час: до начала карда линия ещё двигается, а с его
    # началом sync-fight-odds её замораживает.
    if [ "$((10#$(date '+%M')))" -lt 15 ]; then
      odds_output=$(cd "${APP_DIR}" && node scripts/sync-fight-odds.js 2>&1) || true
      log "event-night odds: $(echo "${odds_output}" | tail -n 1)"
    fi

    for slug in ${slugs}; do
      paths="${paths},\"/events/${slug}\""
    done
    response=$(call_api "/api/cron/revalidate" "{\"paths\":[${paths}]}") || {
      rc=$?
      log "event-night revalidate FAILED ($(describe_curl_failure "${rc}"))"
      exit 1
    }
    log "event-night revalidate HTTP $(echo "$response" | tail -n1)"
    ;;

  *)
    echo "Usage: $0 {event-night|drip-social|sync-news|sync-odds|sync-roster|sync-roster-upcoming|sync-photos-upcoming|sync-fight-history|sync-bio-records|localize-upcoming|indexnow|silence-check|bridge-check|retry-predictions|telegram-picks}"
    exit 1
    ;;
esac
