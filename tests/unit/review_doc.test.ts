import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReviewDoc, partTone } from "../../src/services/review_doc";

test("週の節と小見出しに分ける", () => {
  const doc = `# 週次振り返り 2026-12

## 3週目の振り返り（2026-W51）

### mental
つかれた

### keep
- 早起き

\`\`\`
### コードの中
\`\`\`

## 4週目の振り返り（2026-W52）
前置き
### try
散歩
`;
  const e = parseReviewDoc(doc);
  assert.equal(e.length, 2);
  assert.equal(e[0].week, "2026-W51");
  assert.deepEqual(e[0].parts.map((p) => p.title), ["mental", "keep"]);
  assert.ok(e[0].parts[1].body.includes("### コードの中"));
  assert.equal(e[1].intro, "前置き");
  assert.equal(e[1].parts[0].body, "散歩");
});

test("小見出しの種類", () => {
  assert.equal(partTone("mental"), "mental");
  assert.equal(partTone("取り組み事項"), "work");
  assert.equal(partTone("Problem"), "problem");
  assert.equal(partTone("棚卸し"), "inventory");
});

import { upsertWeekReview, findWeekEntry } from "../../src/services/review_doc";

test("週の振り返り：空のファイルに節を作る", () => {
  const out = upsertWeekReview("", "2026-12", 3, "2026-W51", [
    { title: "mental", body: "ふつう" },
    { title: "keep", body: "" },
    { title: "try", body: "- 早く寝る" },
  ]);
  assert.equal(out, "# 週次振り返り 2026-12\n\n## 3週目の振り返り（2026-W51）\n\n### mental\nふつう\n\n### try\n- 早く寝る\n");
  const e = findWeekEntry(out, "2026-W51");
  assert.deepEqual(e?.parts.map((p) => p.title), ["mental", "try"]);
});

test("週の振り返り：既存の節の小見出しを置き換え、ほかは残す", () => {
  const doc = "# 週次振り返り 2026-12\n\n## 3週目の振り返り（2026-W51）\n前置き\n\n### mental\n古い\n\n### メモ\n残す\n\n## 4週目の振り返り（2026-W52）\n\n### try\n散歩\n";
  const out = upsertWeekReview(doc, "2026-12", 3, "2026-W51", [
    { title: "mental", body: "新しい" },
    { title: "problem", body: "- 夜ふかし" },
  ]);
  const e = findWeekEntry(out, "2026-W51")!;
  assert.equal(e.intro, "前置き");
  assert.deepEqual(e.parts.map((p) => [p.title, p.body]), [["mental", "新しい"], ["メモ", "残す"], ["problem", "- 夜ふかし"]]);
  assert.equal(findWeekEntry(out, "2026-W52")!.parts[0].body, "散歩");
  assert.ok(!out.includes("\n\n\n"));
});

test("週の振り返り：前の週の節は後ろの週より前に入れる", () => {
  const doc = "# 週次振り返り 2026-12\n\n## 4週目の振り返り（2026-W52）\n\n### try\n散歩\n";
  const out = upsertWeekReview(doc, "2026-12", 3, "2026-W51", [{ title: "try", body: "読書" }]);
  assert.ok(out.indexOf("2026-W51") < out.indexOf("2026-W52"));
  assert.ok(out.trimEnd().endsWith("散歩"));
});
