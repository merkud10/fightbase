// Приводит фразу о рекорде в биографии бойца к текущему рекорду из профиля.
// Биографии пишутся один раз, рекорд обновляется синком после каждого боя:
// на проде (сентябрь 2026) у ~500 бойцов текст расходился с цифрой в шапке
// («рекорд составляет 20 побед» при 21-7-1). Меняем только общий рекорд после
// слова «рекорд»/«record»; рекорд в UFC и числа нокаутов/сабмишенов не трогаем.

function parseRecord(record) {
  const match = String(record || "").match(/^\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*$/);
  if (!match) return null;
  return { wins: Number(match[1]), losses: Number(match[2]), draws: Number(match[3] || 0) };
}

function ruPlural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} ${few}`;
  return `${n} ${many}`;
}

function enPlural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// Начало и результат распознаём вместе. Между словом «рекорд» и числами
// разрешаем только связку настоящего времени, а не произвольный текст.
const NUMBER_RECORD = /\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?(?![\p{L}\d/–—-]|[.,]\d)/u;
const RU_LEAD = /(?<![\p{L}\d])(рекорд(?:ом)?(?:\s+в\s+(?:мма|mma))?(?:\s+составляет)?(?:\s*[:–—-]\s*|\s+))/u;
const EN_LEAD = /\b((?:(?:an\s+)?(?:undefeated|unbeaten)\s+(?:professional\s+)?)?record(?:\s+(?:of|is|stands\s+at))?(?:\s*[:–—-]\s*|\s+))/;
const RU_WINS = /\d{1,3}\s+побед[аыу]?/;
const RU_LOSSES = /(?:,?\s+(?:и\s+)?(?:\d{1,3}|одно)\s+поражени[еяй]|\s+при\s+\d{1,3}\s+поражени(?:ях|и))/;
const RU_UNBEATEN = /(?:\s+без\s+(?:поражений(?:\s+и\s+ничьих)?|единого\s+поражения)|\s+и\s+ни\s+одного\s+поражения)/i;
const RU_DRAWS = /(?:,?\s+(?:и\s+)?(?:\d{1,3}|одн[а-яё]{1,2})\s+ничь(?:их|ей|ю|я|и))?/;
const EN_WINS = /\d{1,3}\s+wins?/;
const EN_LOSSES = /,?\s+(?:and\s+)?\d{1,3}\s+loss(?:es)?/;
const EN_UNBEATEN = /(?:,?\s+(?:(?:and|with)\s+)?(?:no|zero)\s+(?:losses|defeats)|\s+without\s+(?:a\s+(?:single\s+)?loss|(?:any\s+)?losses|(?:a\s+)?defeat))(?:\s+and\s+no\s+draws)?/i;
const EN_DRAWS = /(?:,?\s+(?:and\s+)?\d{1,3}\s+draws?)?/;

function recordPattern(lead, wins, losses, unbeaten, draws) {
  const words = wins.source + "(?:" + losses.source + "|" + unbeaten.source + ")" + draws.source + "(?![\\p{L}\\d])";
  return new RegExp(lead.source + "(" + NUMBER_RECORD.source + "|" + words + ")", "giu");
}

const RU_RECORD = recordPattern(RU_LEAD, RU_WINS, RU_LOSSES, RU_UNBEATEN, RU_DRAWS);
const EN_RECORD = recordPattern(EN_LEAD, EN_WINS, EN_LOSSES, EN_UNBEATEN, EN_DRAWS);

// Проверяем только текущую фразу, чтобы «В UFC ...» в предыдущем предложении
// не мешало обновить следующий за ним общий рекорд.
function isScoped(text, start, end) {
  const before = text.slice(0, start).split(/[.!?;\n]/).pop();
  const after = text.slice(end).split(/[.!?;\n]/, 1)[0];
  const context = before + " " + after;
  if (/в (?:его |её |ее )?(?:карточке|профиле) (?:ufc|юфс) (?:указан|привед[её]н|значится)(?: (?:его|её|ее))?\s*$/iu.test(before)) return true;
  if (/(?:^|\s)(?:в|за|на|для|in|for|with|under)\s+(?:the\s+)?(?:ufc|юфс|pfl|bellator|one\b|aca\b|ksw\b|lfa\b|организаци|промоушен|лиг[еи]|октагон|бокс|кикбокс|любител|promotion\b|organization\b|boxing\b|kickboxing\b)/iu.test(context)) return true;
  if (/(?:\b(?:ufc|pfl|bellator|one|aca|ksw|lfa|boxing|amateur|kickboxing)\b|любительск\p{L}*|бокс[её]рск\p{L}*)\s*$/iu.test(before)) return true;
  if (/(?:соперник|оппонент|в начале карьеры|на старте карьеры|по состоянию на|\bopponent\b|\bearly in\b|\bat the start\b)/iu.test(before)) return true;
  if (/(?:^|\s)(?:до|перед|после|тогда|ранее|когда|на момент|на дату|к моменту|имел[аи]?|дебютировал[аи]?|выш[её]л|приш[её]л|был[аи]?|в\s+\d{4}|к\s+\d{4}|previously|had|held|entered|before|after|when|at the time|as of|in\s+\d{4})(?!\p{L})/iu.test(before)) return true;
  return /^\s*(?:до\s|перед\s|после\s|на момент|к моменту|по состоянию|в\s+\d{4}|before\b|after\b|as of\b|when\b|in\s+\d{4})/iu.test(after);
}

function formatRu(rec, previous) {
  const wins = ruPlural(rec.wins, "победа", "победы", "побед");
  const losses = rec.losses === 1 && /одно поражение/i.test(previous)
    ? "одно поражение" : ruPlural(rec.losses, "поражение", "поражения", "поражений");
  if (rec.draws) return wins + ", " + losses + " и " + ruPlural(rec.draws, "ничья", "ничьи", "ничьих");
  if (/\sпри\s/i.test(previous)) {
    const ending = rec.losses % 10 === 1 && rec.losses % 100 !== 11 ? "поражении" : "поражениях";
    return wins + " при " + rec.losses + " " + ending;
  }
  if (!rec.losses && RU_UNBEATEN.test(previous)) return wins + " без поражений";
  return wins + " и " + losses;
}

function formatEn(rec, previous) {
  const wins = enPlural(rec.wins, "win", "wins");
  const losses = enPlural(rec.losses, "loss", "losses");
  if (rec.draws) return wins + ", " + losses + " and " + enPlural(rec.draws, "draw", "draws");
  if (!rec.losses && EN_UNBEATEN.test(previous)) return wins + " and no losses";
  return wins + " and " + losses;
}

function syncBioRecord(text, record, locale = "ru") {
  const rec = parseRecord(record);
  if (!text || !rec || rec.wins + rec.losses + rec.draws === 0) return text;
  const en = locale === "en";
  const numeric = [rec.wins, rec.losses, rec.draws].join("-");
  const updated = text.replace(en ? EN_RECORD : RU_RECORD, (match, lead, previous, offset) => {
    if (isScoped(text, offset, offset + match.length)) return match;
    if (en && rec.losses) {
      lead = lead.replace(/^(an\s+)?(?:undefeated|unbeaten)\s+/i, (_, article) => article ? "a " : "");
    }
    if (NUMBER_RECORD.test(previous)) return lead + numeric;
    return lead + (en ? formatEn(rec, previous) : formatRu(rec, previous));
  });
  if (!en) return updated;
  // Формат из fighter-import-utils.js. Не захватываем адрес зала, который
  // может стоять сразу за рекордом в том же предложении.
  return updated.replace(/\b(The official profile lists )an? \d{1,3}-\d{1,3}(?:-\d{1,3})? professional record\b/gi,
    (match, prefix, offset) => {
      if (isScoped(updated, offset, offset + match.length)) return match;
      const article = /^(?:8|11|18|8\d)$/.test(String(rec.wins)) ? "an" : "a";
      return prefix + article + " " + numeric + " professional record";
    });
}

module.exports = { syncBioRecord, parseRecord };
