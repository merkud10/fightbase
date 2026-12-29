import test from "node:test";
import assert from "node:assert/strict";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { syncBioRecord } = require("../scripts/bio-record.js");

test("числовой рекорд после слова «рекорд» обновляется", () => {
  assert.equal(
    syncBioRecord("Он известен стилем джиу-джитсу и рекордом 38-19-0, включая 21 победу сабмишеном.", "39-19-0"),
    "Он известен стилем джиу-джитсу и рекордом 39-19-0, включая 21 победу сабмишеном."
  );
});

test("рекорд словами переписывается с правильными окончаниями", () => {
  assert.equal(
    syncBioRecord("Его профессиональный рекорд составляет 20 побед, 7 поражений и 1 ничья, а тренируется он в ATT.", "21-7-1"),
    "Его профессиональный рекорд составляет 21 победа, 7 поражений и 1 ничья, а тренируется он в ATT."
  );
  assert.equal(
    syncBioRecord("Его профессиональный рекорд составляет 9 побед и 1 поражение.", "11-2-0"),
    "Его профессиональный рекорд составляет 11 побед и 2 поражения."
  );
  assert.equal(
    syncBioRecord("Его профессиональный рекорд составляет 19 побед и 6 поражений причём 13 из побед одержаны нокаутом.", "20-6-0"),
    "Его профессиональный рекорд составляет 20 побед и 6 поражений причём 13 из побед одержаны нокаутом."
  );
});

test("рекорд в организации и числа методов побед не трогаем", () => {
  const ufcOnly = "Он представляет Германию и имеет рекорд 0-1-0 в организации.";
  assert.equal(syncBioRecord(ufcOnly, "10-2-0"), ufcOnly);
  const inUfc = "В UFC его рекорд 5-2-0, а всего он провёл 20 боёв.";
  assert.equal(syncBioRecord(inUfc, "15-5-0"), inUfc);
  const methods = "Стиль включает 7 побед нокаутом и 3 сабмишеном.";
  assert.equal(syncBioRecord(methods, "22-6-0"), methods);
});

test("ничьи появляются, только если они были во фразе или в рекорде", () => {
  assert.equal(
    syncBioRecord("Его рекорд — 10 побед и 3 поражения.", "10-3-1"),
    "Его рекорд — 10 побед, 3 поражения и 1 ничья."
  );
});

test("английская биография обновляется так же", () => {
  assert.equal(
    syncBioRecord("He holds a professional record of 19-6-0 with 13 knockouts.", "20-6-0", "en"),
    "He holds a professional record of 20-6-0 with 13 knockouts."
  );
  assert.equal(
    syncBioRecord("His record stands at 9 wins and 1 loss.", "11-2-0", "en"),
    "His record stands at 11 wins and 2 losses."
  );
});

test("пустой или нечисловой рекорд ничего не меняет", () => {
  const bio = "Его рекорд составляет 9 побед и 1 поражение.";
  assert.equal(syncBioRecord(bio, ""), bio);
  assert.equal(syncBioRecord("", "10-1-0"), "");
  assert.equal(syncBioRecord(bio, "0-0-0(В-П-Н)"), bio);
});

test("форма «побед при поражениях» и множественные ничьи", () => {
  assert.equal(
    syncBioRecord("Его рекорд составляет 13 побед при 3 поражениях.", "14-3-0"),
    "Его рекорд составляет 14 побед при 3 поражениях."
  );
  assert.equal(
    syncBioRecord("Его рекорд составляет 8 побед при 1 поражении.", "9-2-0"),
    "Его рекорд составляет 9 побед при 2 поражениях."
  );
  assert.equal(
    syncBioRecord("С профессиональным рекордом 25 побед, 13 поражений и 5 ничьих.", "25-13-5"),
    "С профессиональным рекордом 25 побед, 13 поражений и 5 ничьих."
  );
});

test("ничья в любом падеже и словом не дублируется", () => {
  assert.equal(
    syncBioRecord("Завершил карьеру с рекордом 14 побед, 5 поражений и 1 ничьей.", "14-5-1"),
    "Завершил карьеру с рекордом 14 побед, 5 поражений и 1 ничья."
  );
  assert.equal(
    syncBioRecord("Его рекорд составляет 27 побед, 14 поражений и одна ничья.", "27-14-1"),
    "Его рекорд составляет 27 побед, 14 поражений и 1 ничья."
  );
});

test("винительный «ничью» распознаётся, творительный падеж не трогаем", () => {
  assert.equal(
    syncBioRecord("Имеет профессиональный рекорд 17 побед, 5 поражений и 1 ничью.", "18-5-1"),
    "Имеет профессиональный рекорд 18 побед, 5 поражений и 1 ничья."
  );
  const instrumental = "Завершил карьеру с рекордом 7 побед, 1 поражением и 1 ничьей.";
  assert.equal(syncBioRecord(instrumental, "7-1-1"), instrumental);
});

test("после первого поражения меняется вся актуальная фраза о непобеждённости", () => {
  assert.equal(syncBioRecord("Его рекорд составляет 1 победу без поражений и ничьих.", "18-6"),
    "Его рекорд составляет 18 побед и 6 поражений.");
  assert.equal(syncBioRecord("Его рекорд — 15 побед и одно поражение.", "15-2"),
    "Его рекорд — 15 побед и 2 поражения.");
  const bio = "По предоставленным данным, его профессиональный рекорд — 17 побед без поражений.";
  const after = "По предоставленным данным, его профессиональный рекорд — 17 побед и 1 поражение.";
  assert.equal(syncBioRecord(bio, "17-1-0"), after);
  assert.equal(syncBioRecord(after, "17-1"), after);
  assert.equal(syncBioRecord(bio, "17-0-0"), bio);
  assert.equal(syncBioRecord(bio, "21-0"), "По предоставленным данным, его профессиональный рекорд — 21 победа без поражений.");
  assert.equal(syncBioRecord("Его рекорд в ММА — 9 побед без единого поражения.", "22–11–4"),
    "Его рекорд в ММА — 22 победы, 11 поражений и 4 ничьи.");
  assert.equal(syncBioRecord("Её рекорд составляет 12 побед и ни одного поражения.", "13-21-11"),
    "Её рекорд составляет 13 побед, 21 поражение и 11 ничьих.");
});

test("английская фраза без поражений обновляется целиком, со склонением и ничьими", () => {
  for (const previous of ["17 wins without a loss", "17 wins and no losses", "17 wins with zero losses", "17 wins without defeat"]) {
    const text = "His professional record stands at " + previous + ".";
    assert.equal(syncBioRecord(text, "17-1", "en"), "His professional record stands at 17 wins and 1 loss.");
    assert.equal(syncBioRecord(text, "18-2-1", "en"), "His professional record stands at 18 wins, 2 losses and 1 draw.");
  }
  assert.equal(syncBioRecord("Her record is 1 win and no losses.", "1-0-0", "en"), "Her record is 1 win and no losses.");
  assert.equal(syncBioRecord("He holds an undefeated professional record of 17-0.", "17-1-0", "en"),
    "He holds a professional record of 17-1-0.");
  assert.equal(syncBioRecord("The official profile lists a 17-0-0 professional record and 12-15 Gym as the listed camp.", "18-1", "en"),
    "The official profile lists an 18-1-0 professional record and 12-15 Gym as the listed camp.");
});

test("исторические, любительские, промоутерские и чужие рекорды сохраняются", () => {
  for (const text of [
    "До турнира его рекорд — 17 побед без поражений.", "В 2024 году его рекорд 15-0-0.",
    "В начале карьеры его рекорд — 5 побед без поражений.", "Его соперник имеет профессиональный рекорд 16-0.",
    "К моменту дебюта имел рекорд 8 побед и 2 поражения.", "Его рекорд составлял 17 побед без поражений.",
    "В UFC его профессиональный рекорд — 5 побед без поражений.",
    "В его профиле UFC указан рекорд 13–6, а с учётом последующей победы — 14–6.",
    "В профиле UFC указан её рекорд 7–6.",
    "Его рекорд в Bellator — 4 победы без поражений.", "Рекорд 5 побед без поражений в организации.",
    "Любительский рекорд — 12 побед без поражений.", "У соперника рекорд — 9 побед без поражений.",
    "Он установил рекорд дивизиона — 11 побед без поражений.", "В начале карьеры одержал 14 побед без поражений."
  ]) assert.equal(syncBioRecord(text, "17-1-0"), text);
  for (const text of [
    "In the UFC his record is 4 wins and no losses.", "His amateur record was 15-0-0.",
    "He had a professional record of 10 wins and no losses.", "He entered the cage with a record of 9-0.",
    "His record of 5 wins without a loss in Bellator.", "He trains at Record Gym, 17-11 Main St.",
    "His opponent's record stands at 12 wins without defeat."
  ]) assert.equal(syncBioRecord(text, "17-1-0", "en"), text);
  assert.equal(syncBioRecord("В UFC его рекорд 7-0. Его общий рекорд — 17 побед без поражений.", "17-1"),
    "В UFC его рекорд 7-0. Его общий рекорд — 17 побед и 1 поражение.");
});

test("часть даты или дробного значения нельзя принимать за рекорд", () => {
  const bio = "Его рекорд — 17 побед без поражений.";
  for (const broken of ["17-1.5", "17-1/2", "17-1-0-1", "17-1-0 остаток", "2026-03-30", "0-0"]) {
    assert.equal(syncBioRecord(bio, broken), bio);
  }
  for (const fragment of ["17-1.5", "17-1/2", "17-1-0-1", "2026-03-30"]) {
    const text = "Рекорд — " + fragment + ".";
    assert.equal(syncBioRecord(text, "20-2"), text);
  }
});
