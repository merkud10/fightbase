import assert from "node:assert/strict";
import test from "node:test";

import { unlocalizedPublishRejection } from "../lib/ingestion";

// 04–05.12.2026 мост к модели лежал 21 час: тексты Championat ушли на сайт
// без рерайта, а английские статьи осели черновиками и больше не разбирались.

test("an article bound for publication is rejected when the model did not rewrite it", () => {
  const reason = unlocalizedPublishRejection(false, "published");
  assert.match(reason ?? "", /AI rewrite unavailable/);
});

test("a rewritten article bound for publication is accepted", () => {
  assert.equal(unlocalizedPublishRejection(true, "published"), null);
});

test("a manual draft may be saved in the source language", () => {
  assert.equal(unlocalizedPublishRejection(false, "draft"), null);
});
