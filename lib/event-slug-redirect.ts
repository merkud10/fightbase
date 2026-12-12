// Восстановление адресов после переименований. Синки меняют слаги турниров
// («ufc-330» → «ufc-330-makhachev-vs-machado-garry») и боёв (дубль бойца
// «michael-venom-page» → «michael-page»), а старые адреса уже в выдаче Google.
// Здесь чистые правила подбора; запросы к базе — в lib/db/events.ts.

// Префиксы, по которым старый слаг турнира может найти новый: сам старый слаг
// с дефисом (к нему добавили главный бой или суффикс «-2») и, для номерных
// турниров, номер («ufc-333-»), потому что главный бой могли заменить целиком.
export function eventSlugPrefixCandidates(slug: string): string[] {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) {
    return [];
  }
  const candidates = [`${normalized}-`];
  const numbered = normalized.match(/^(ufc-\d+)(?:-|$)/);
  if (numbered && numbered[1] !== normalized) {
    candidates.push(`${numbered[1]}-`);
  }
  return candidates;
}

const IGNORED_TOKENS = new Set(["vs", "jr", "ii", "iii", "the"]);

function tokens(slug: string) {
  return new Set(
    slug
      .toLowerCase()
      .split("-")
      .filter((token) => token.length >= 3 && !IGNORED_TOKENS.has(token))
  );
}

// Участники могут поменяться местами. Совпадения имени и фамилии
// одного бойца недостаточно, если ему заменили соперника.
function matchSide(oldName = "", newName = "") {
  if (!oldName || !newName) return 0;
  if (oldName === newName) return 1 + tokens(oldName).size;
  const before = [...tokens(oldName)];
  const after = [...tokens(newName)];
  // Одно общее имя (jose-henrique и jose-souza) не подтверждает личность.
  if (!before.length || before.at(-1) !== after.at(-1)) return 0;
  if (before.length === 2 && after.length === 2 && before[0] !== after[0]) return 0;
  return before.filter((part) => after.includes(part)).length;
}

export function pickFightSlugByTokens(oldFightSlug: string, candidateSlugs: readonly string[]): string | null {
  if (candidateSlugs.includes(oldFightSlug)) return oldFightSlug;
  const pair = oldFightSlug.split("-vs-");
  if (pair.length !== 2) return null;
  let best = 0;
  let result: string | null = null;
  for (const slug of candidateSlugs) {
    const sides = slug.split("-vs-");
    if (sides.length !== 2) continue;
    const score = Math.max(...[0, 1].map((i) => {
      const first = matchSide(pair[0], sides[i]);
      const second = matchSide(pair[1], sides[1 - i]);
      return first && second ? first + second : 0;
    }));
    if (score > best) {
      best = score;
      result = slug;
    } else if (score === best) {
      result = null;
    }
  }
  return result;
}
