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
});
