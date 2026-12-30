// Абсолютный профессиональный W-L-D. В старом импорте UFC встречается
// суффикс "(В-П-Н)". Статистика отдельных промоушенов сюда не подходит.
const { fighterNameKey } = require("./fighter-name-matching");
const { buildRecordEvidence } = require("./fighter-record-history");
const reviewed = require("./reviewed-career-records.json");

// Проверенные по турниру, сопернику и карточке UFC варианты имени. У части
// бойцов есть две публичные карточки, а уникальный espnId хранится на одной.
// Не связываем записи по одной фамилии и не переносим между ними espnId.
const verifiedNames = new Map([
  ["4836549", ["Valesca Machado", "Tina Black"]],
  ["5393007", ["Cameron Nelson", "Cam Nelson"]],
  ["5212598", ["Rafael Cerqueira", "Raffael Cerqueira"]],
  ["5310570", ["Juan Martinetti", "Adrian Luna Martinetti"]],
  ["5143223", ["Zachary Reese", "Zach Reese"]],
  ["5080883", ["Benardo Sopaj", "Bernardo Sopaj"]],
  ["5307814", ["Thomas Gantt", "Tommy Gantt"]],
  ["4693161", ["Luis Dias de Assis", "Luis Felipe Dias"]]
].map(([id, names]) => [id, names.map(fighterNameKey)]));

function recordSourceId(fighter) {
  if (fighter.espnId) return fighter.espnId;
  const name = fighterNameKey(fighter.name);
  if (!name || name !== fighterNameKey(fighter.slug)) return null;
  for (const [id, names] of verifiedNames) {
    if (names.includes(name)) return id;
  }
  return null;
}

function normalizeRecord(value) {
  const m = String(value ?? "").trim().match(
    /^(\d{1,3})\s*[-–—]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?(?:\s*\((?:В-П-Н|W-L-D)\))?$/iu
  );
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)].join("-") : null;
}

function hasRecord(value) {
  const normalized = normalizeRecord(value);
  return Boolean(normalized && normalized !== "0-0-0");
}

function canAdvanceRecord(current, incoming) {
  const before = normalizeRecord(current);
  const after = normalizeRecord(incoming);
  if (!after || after === "0-0-0" || before === after) return false;
  if (!before) return !String(current ?? "").trim() || current === "-";
  const counters = before.split("-").map(Number);
  // Пересмотр исхода или расхождение источников требуют отдельной проверки.
  return after.split("-").every((value, i) => Number(value) >= counters[i]);
}

// Старая цифра может быть больше проверенной (например, отменённая победа).
// После нового боя та же цифра снова допустима. Дата проверки включительна, UTC.
function isRejectedCareerRecord(fighter, incoming, latest) {
  const entry = reviewed.fighters[fighter?.slug];
  if (!entry || !entry.rejected || normalizeRecord(fighter.record) !== normalizeRecord(entry.record)) return false;
  const next = normalizeRecord(incoming);
  if (!next || !entry.rejected.some(value => normalizeRecord(value) === next)) return false;

  const date = latest === undefined ? buildRecordEvidence(fighter, []).latest : latest;
  return !(date instanceof Date && date <= new Date() && date.toISOString().slice(0, 10) > reviewed.reviewedThrough);
}

function sameEspnAthlete(fighter, espnId, profile) {
  if (!espnId || !profile?.espnId || String(espnId) !== String(profile.espnId)) return false;
  if (fighter.espnId && String(fighter.espnId) !== String(espnId)) return false;
  const name = fighterNameKey(profile.name);
  const original = fighterNameKey(fighter.name);
  const aliases = verifiedNames.get(String(espnId));
  return Boolean(name && (original === name || fighterNameKey(fighter.slug) === name
    || (aliases?.includes(original) && aliases.includes(name))));
}

// По данным UFC и Sherdog победа Идриса над Осборном (21.02.2026) отменена.
// https://www.ufc.com/athlete/alibi-idiris
// https://www.sherdog.com/fighter/Alibi-Idiris-350069
// Прежняя цифра ESPN снова возможна после следующего боя.
function isOverturnedRecord(profile, latest) {
  return String(profile.espnId) === "5264470" && normalizeRecord(profile.record) === "11-1-0"
    && (!latest || new Date(latest).getTime() < Date.UTC(2026, 1, 24));
}

module.exports = { normalizeRecord, canAdvanceRecord, hasRecord, sameEspnAthlete, recordSourceId, isOverturnedRecord, isRejectedCareerRecord };
