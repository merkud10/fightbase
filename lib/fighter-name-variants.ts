// Только проверенные варианты конкретного профиля. Условия поиска в БД
// сужают выборку, но сами по себе не подтверждают связь с бойцом.
const verifiedNames = new Map([
  ["ivan-gnizditskiy", {
    surnameStems: ["Гнездицк", "Гниздицк"],
    fullName: /(?<![\p{L}\p{N}-])(?:Иван\s+Гн[еи]здицкий|Ивана\s+Гн[еи]здицкого|Ивану\s+Гн[еи]здицкому|Иваном\s+Гн[еи]здицким|Иване\s+Гн[еи]здицком)(?![\p{L}\p{N}-])/iu
  }]
]);

export function verifiedFighterName(slug: string) {
  return verifiedNames.get(slug);
}

type Headline = { title: string; excerpt: string };

// В обоих направлениях проверяем одни и те же поля. Имя в конце заголовка
// и фамилия в начале лида не должны склеиться в новое упоминание.
export function verifiedArticleFighterSlugs(article: Headline): string[] {
  const slugs: string[] = [];
  for (const [slug, { fullName }] of verifiedNames) {
    if (fullName.test(article.title) || fullName.test(article.excerpt)) slugs.push(slug);
  }
  return slugs;
}
