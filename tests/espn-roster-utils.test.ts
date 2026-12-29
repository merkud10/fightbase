import assert from "node:assert/strict";
import test from "node:test";

const {
  parseEspnHeightCm,
  parseEspnReachCm,
  extractEspnAthleteProfile,
  getEspnCompetitorId,
  collectScoreboardCompetitors
} = require("../scripts/espn-roster-utils.js");
const { ensureFighter, parseFightsFromEspn, syncEventFightCard } = require("../scripts/sync-event-fights.js");

test("parseEspnHeightCm converts feet and inches", () => {
  assert.equal(parseEspnHeightCm(`5' 9"`), 175);
  assert.equal(parseEspnHeightCm(`6' 0"`), 183);
  assert.equal(parseEspnHeightCm(""), 0);
  assert.equal(parseEspnHeightCm(null), 0);
});

test("parseEspnReachCm converts inches", () => {
  assert.equal(parseEspnReachCm(`74"`), 188);
  assert.equal(parseEspnReachCm(`70.5"`), 179);
  assert.equal(parseEspnReachCm(undefined), 0);
});

test("extractEspnAthleteProfile maps the athlete payload", () => {
  const profile = extractEspnAthleteProfile({
    athlete: {
      id: 3970873,
      displayName: "Jeremiah Wells",
      age: 39,
      displayHeight: `5' 9"`,
      displayReach: `74"`,
      stance: { text: "Switch" },
      displayFightingStyle: "Brazilian Jiu-Jitsu",
      association: { name: "Renzo Gracie Philly" },
      citizenship: "USA",
      weightClass: { text: "Welterweight" },
      active: true,
      headshot: { href: "https://a.espncdn.com/i/headshots/mma/players/full/3970873.png" },
      statsSummary: {
        statistics: [
          { type: "wins-losses-draws", displayValue: "14-4-1" },
          { type: "tkos-tkolosses", displayValue: "5-0" },
          { type: "submissions-submissionLosses", displayValue: "6-1" }
        ]
      }
    }
  });

  assert.equal(profile.espnId, "3970873");
  assert.equal(profile.record, "14-4-1");
  assert.equal(profile.koWins, 5);
  assert.equal(profile.subWins, 6);
  assert.equal(profile.age, 39);
  assert.equal(profile.heightCm, 175);
  assert.equal(profile.reachCm, 188);
  assert.equal(profile.team, "Renzo Gracie Philly");
  assert.equal(profile.style, "Brazilian Jiu-Jitsu");
  assert.equal(profile.country, "USA");
  assert.equal(profile.weightClass, "Welterweight");
  assert.equal(profile.active, true);
  assert.ok(profile.photoUrl?.includes("3970873.png"));
});

test("extractEspnAthleteProfile принимает submissions-submissionlosses в нижнем регистре", () => {
  const profile = extractEspnAthleteProfile({
    athlete: { statsSummary: { statistics: [{ type: "submissions-submissionlosses", displayValue: "7-2" }] } }
  });
  assert.equal(profile.subWins, 7);
});

test("extractEspnAthleteProfile returns nulls for missing data instead of fake zeros", () => {
  const profile = extractEspnAthleteProfile({ athlete: { id: 1, displayName: "Somebody" } });

  assert.equal(profile.record, null);
  assert.equal(profile.age, null);
  assert.equal(profile.heightCm, null);
  assert.equal(profile.reachCm, null);
  assert.equal(profile.team, null);
  assert.equal(profile.style, null);
  assert.equal(profile.photoUrl, null);
});

test("extractEspnAthleteProfile rejects a malformed record", () => {
  const profile = extractEspnAthleteProfile({
    athlete: {
      id: 1,
      statsSummary: { statistics: [{ type: "wins-losses-draws", displayValue: "N/A" }] }
    }
  });

  assert.equal(profile.record, null);
});

test("collectScoreboardCompetitors dedupes athletes across fights", () => {
  const competitors = collectScoreboardCompetitors({
    events: [
      {
        competitions: [
          {
            competitors: [
              { id: 1, athlete: { fullName: "Fighter One" } },
              { id: 2, athlete: { fullName: "Fighter Two" } }
            ]
          },
          {
            competitors: [
              { id: 1, athlete: { fullName: "Fighter One" } },
              { id: 3, athlete: { fullName: "Fighter Three" } }
            ]
          }
        ]
      }
    ]
  });

  assert.deepEqual(
    competitors.map((competitor: { espnId: string }) => competitor.espnId),
    ["1", "2", "3"]
  );
});

test("кард и ростер используют competitor.id, при его отсутствии берут athlete.id", () => {
  const competitors = [
    { order: 1, id: 3970873, athlete: { fullName: "Jeremiah Wells" } },
    { order: 2, athlete: { id: "123", displayName: "Mike Malott" } }
  ];
  const scoreboard = { events: [{ competitions: [{ competitors }] }] };
  const [fight] = parseFightsFromEspn(scoreboard);
  assert.deepEqual(fight.fighterA, { name: "Jeremiah Wells", slug: "jeremiah-wells", espnId: "3970873" });
  assert.equal(fight.fighterB.espnId, "123");
  assert.deepEqual(collectScoreboardCompetitors(scoreboard), [
    { fullName: "Jeremiah Wells", espnId: "3970873" },
    { fullName: "Mike Malott", espnId: "123" }
  ]);
  const athlete = { id: 123, fullName: "Mike Malott" };
  assert.equal(getEspnCompetitorId({ id: "456", athlete }), "456");
  assert.equal(getEspnCompetitorId({ id: "0", athlete }), "123");
});

test("заглушки и некорректные ID не попадают в привязки ESPN", () => {
  for (const id of [0, "0", "000", -1, "1.5", "+123", "n/a", "123a", true, [123]]) {
    assert.equal(getEspnCompetitorId({ id, athlete: { id, fullName: "Mike Malott" } }), null);
  }
  const competitors = ["Opponent TBA", "TBD", "Unknown", "To Be Determined", "", "--"].map(
    (displayName, i) => ({ id: i + 1, athlete: { displayName, id: i + 50 } })
  );
  const scoreboard = { events: [{ competitions: [{ competitors }] }] };
  assert.deepEqual(collectScoreboardCompetitors(scoreboard), []);
  const [fight] = parseFightsFromEspn(scoreboard);
  assert.equal(fight.fighterA.espnId, null);
  assert.equal(fight.fighterB.espnId, null);
});

type Fighter = { id: string; slug: string; name: string; espnId: string | null };
const wells: Fighter = { id: "a", slug: "jeremiah-wells", name: "Jeremiah Wells", espnId: null };

function fakeRoster(rows: readonly Fighter[]) {
  return {
    promotion: { findUnique: async () => ({ id: "ufc" }) },
    fighter: {
      findUnique: async ({ where }: { where: Partial<Fighter> }) =>
        rows.find((row) => Object.entries(where).every(([key, value]) => row[key as keyof Fighter] === value)) ?? null,
      findMany: async ({ where: { name } }: { where: { name: { equals?: string; contains?: string } } }) =>
        rows.filter((row) => name.equals ? row.name === name.equals : row.name.toLowerCase().includes(name.contains!)),
      update: async (_query: unknown): Promise<Fighter> => assert.fail("Unexpected update"),
      create: async (_query: unknown): Promise<Fighter> => assert.fail("Unexpected create")
    }
  };
}

test("ensureFighter привязывает ID к существующей карточке по совпадающему ключу имени", async () => {
  const db = fakeRoster([wells]);
  db.fighter.update = async (query) => {
    assert.deepEqual(query, {
      where: { id: wells.id, name: wells.name, AND: { espnId: null } },
      data: { espnId: "3970873" },
      select: { id: true, slug: true, name: true, espnId: true }
    });
    return { ...wells, espnId: "3970873" };
  };
  for (const name of ["Jeremiah Wells", "Jeremiah Wells Jr."]) {
    const found = await ensureFighter(name, "3970873", db);
    assert.equal(found.id, wells.id);
    assert.equal(found.espnId, "3970873");
  }
});

test("ensureFighter не меняет чужую привязку, заглушку и совпадение только по слагу", async () => {
  const conflict = fakeRoster([{ ...wells, espnId: "777" }]);
  await assert.rejects(ensureFighter(wells.name, "3970873", conflict), /ESPN ID conflict/);
  for (const fighter of [
    { ...wells, espnId: "3970873" }, { ...wells, name: "Other Name" }
  ]) {
    assert.equal(await ensureFighter(wells.name, "3970873", fakeRoster([fighter])), fighter);
  }
  const placeholder = { ...wells, name: "Opponent TBD", slug: "opponent-tbd" };
  assert.equal(await ensureFighter(placeholder.name, "3970873", fakeRoster([placeholder])), placeholder);
});

test("ensureFighter не создаёт третью карточку при неоднозначном имени", async () => {
  const db = fakeRoster([{ ...wells, slug: "older" }, { ...wells, slug: "other", id: "b" }]);
  await assert.rejects(ensureFighter(wells.name, "3970873", db), /Ambiguous fighter name/);
});

test("при конкурирующей записи ensureFighter перечитывает карточку и отклоняет чужой ID", async () => {
  for (const [creating, espnId] of [[true, "3970873"], [false, "3970873"], [false, "777"]] as const) {
    const rows = creating ? [] : [wells];
    const db = fakeRoster(rows);
    const actual = { ...wells, espnId };
    let writes = 0;
    db.fighter[creating ? "create" : "update"] = async () => {
      writes++;
      rows[0] = actual;
      throw Object.assign(new Error("concurrent write"), { code: creating ? "P2002" : "P2025" });
    };
    const found = ensureFighter(wells.name, "3970873", db);
    if (espnId === "777") await assert.rejects(found, /ESPN ID conflict/);
    else assert.equal(await found, actual);
    assert.equal(writes, 1);
  }
});

test("конфликт ESPN пропускает один бой, сохраняет scheduled и не закрывает турнир", async (context) => {
  const warning = context.mock.method(console, "warn", () => {});
  const fighters = [
    { ...wells, espnId: "777" },
    { id: "b", name: "Mike Malott", slug: "mike-malott", espnId: "222" },
    { id: "c", name: "Ilia Topuria", slug: "ilia-topuria", espnId: "333" },
    { id: "d", name: "Charles Oliveira", slug: "charles-oliveira", espnId: "444" }
  ] as const;
  const fights = ([[0, 1], [2, 3]] as const).map(([a, b]) => ({
    id: String(a), slug: `fight-${a}`, status: "scheduled",
    fighterA: fighters[a], fighterB: fighters[b], fighterAId: fighters[a].id, fighterBId: fighters[b].id
  }));
  const competitions = fights.map(({ id, fighterA, fighterB }) => ({
    id, status: { type: { completed: true } },
    competitors: [
      { id: id === "0" ? "3970873" : fighterA.espnId, athlete: { fullName: fighterA.name }, winner: true },
      { id: fighterB.espnId, athlete: { fullName: fighterB.name } }
    ]
  }));
  const update = context.mock.fn(async (_input: unknown) => ({}));
  const db = {
    ...fakeRoster(fighters),
    fight: { findMany: async () => fights, update }
  };
  const event = { id: "ufc", slug: "test-card", status: "live", date: "2026-01-01" };
  const result = await syncEventFightCard(event, db, async () => ({ events: [{ competitions }] }));
  assert.equal(result.conflicts, 1);
  assert.equal(result.removed, 0);
  assert.equal(result.completedEvent, false);
  assert.equal(update.mock.callCount(), 1);
  assert.deepEqual((update.mock.calls[0]?.arguments[0] as { where: unknown }).where, { id: "2" });
  assert.match(String(warning.mock.calls[0]?.arguments[0]), /ESPN ID conflict/);
});
