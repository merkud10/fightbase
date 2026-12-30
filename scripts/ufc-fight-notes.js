const { normalizeFighterName } = require("./fighter-name-matching");

// Q&A на ufc.com обычно начинается с фамилии владельца профиля и глагола.
// Нельзя искать «won» в любой части фразы: там бывает имя Kwon, описание
// прежнего исхода или фраза о победе соперника.
function inferResultFromNotes(notes, athleteName) {
  const text = String(notes || "").trim().replace(/\s+/g, " ");
  // В старых строках за первым описанием иногда идут ещё несколько боёв.
  // У них могут быть разные исходы, так что общая заметка не доказательство.
  if (/\(\d{1,2}\/\d+\/\d{2,4}\)/.test(text)) return "";
  if (/\b(?:no[- ]contest|(?:ruled|overturned to) (?:an? )?NC)\b/i.test(text)) return "Несостоявшийся бой";
  if (/\boverturned\b/i.test(text)) return "";
  if (/\b(?:fought to (?:a )?(?:(?:three|five)[ -]round )?(?:majority |split |technical )?draw|drew with|ruled (?:a )?draw)\b/i.test(text)) return "Ничья";

  const match = text.match(/^(?:([\p{L} .'’\-]{1,70}?) )??((?:was|got) (?:stopped|submitted|knocked out|defeated|disqualified|TKO'd|KO'd)|lost|dropped|won|stopped|submitted|knocked out|defeated|scored)\b/iu);
  if (!match) return "";
  const [, subject, action] = match;
  if (athleteName && subject) {
    const name = normalizeFighterName(athleteName);
    const prefix = normalizeFighterName(subject);
    if (prefix !== name && !name.endsWith(" " + prefix)) return "";
  }
  if (/^dropped$/i.test(action)) {
    // «dropped his opponent» описывает нокдаун, «dropped a decision» — исход.
    return /\bdropped (?:a |the )?(?:(?:three|five)[ -]round )?(?:unanimous |split |majority |technical )?decision to\b/i.test(text) ? "Поражение" : "";
  }
  if (/^(was |got |lost)/i.test(action)) return "Поражение";
  if (/\b(?:stopped|submitted|knocked out|defeated) by\b/i.test(text)) return "Поражение";
  if (/^scored$/i.test(action) && !/\b(?:victory|win|knockout|decision|TKO|KO)\b/i.test(text)) return "";
  return "Победа";
}

module.exports = { inferResultFromNotes };
