import { test } from "node:test";
import assert from "node:assert/strict";
import { addTableRow, readTableRows, removeTableRow, updateTableRow } from "../../src/services/table_doc";

const QUOTES = { heading: "心に残った言葉・座右の銘", mustHave: ["種別", "内容"], columns: ["種別", "内容"] };
const DOC = `## 価値観分析

| 種別 | 内容 |
| --- | --- |
| ちがう表 | 触らない |

## 心に残った言葉・座右の銘

| 種別 | 内容 |
| --- | --- |
| 座右の銘 | 失敗は負けではない |

## 次
`;

test("節の中の表だけ読む・直す・消す", () => {
  const rows = readTableRows(DOC, QUOTES);
  assert.deepEqual(rows.map((r) => r.cells), [["座右の銘", "失敗は負けではない"]]);
  const a = updateTableRow(DOC, QUOTES, rows[0].raw, ["心に残った言葉", "a | b\nc"])!;
  assert.ok(a.includes("| 心に残った言葉 | a \\| b<br>c |"));
  assert.ok(a.includes("| ちがう表 | 触らない |"));
  assert.equal(readTableRows(a, QUOTES)[0].cells[1], "a | b\nc");
  const b = removeTableRow(a, QUOTES, readTableRows(a, QUOTES)[0].raw)!;
  assert.deepEqual(readTableRows(b, QUOTES), []);
  assert.equal(removeTableRow(b, QUOTES, "| x |"), null);
});

test("足す：表の最後・節が無ければ作る", () => {
  const a = addTableRow(DOC, QUOTES, ["心に残った言葉", "新しい"]);
  assert.ok(a.includes("| 座右の銘 | 失敗は負けではない |\n| 心に残った言葉 | 新しい |\n\n## 次"));
  const b = addTableRow("## 価値観分析\n\n- a\n", QUOTES, ["座右の銘", "x"]);
  assert.ok(b.endsWith("## 心に残った言葉・座右の銘\n\n| 種別 | 内容 |\n| --- | --- |\n| 座右の銘 | x |\n"));
  const c = addTableRow("## 心に残った言葉・座右の銘\n\nメモ\n\n## 次\n", QUOTES, ["座右の銘", "y"]);
  assert.ok(c.includes("メモ\n\n| 種別 | 内容 |\n| --- | --- |\n| 座右の銘 | y |\n\n## 次"));
});

test("末尾の | が無い行・後ろの列を残す", () => {
  const doc = "## 心に残った言葉・座右の銘\n\n| 種別 | 内容 | 出典\n| --- | --- | ---\n| 座右の銘 | 言葉 | 本\n";
  const rows = readTableRows(doc, QUOTES);
  assert.deepEqual(rows[0].cells, ["座右の銘", "言葉", "本"]);
  const a = updateTableRow(doc, QUOTES, rows[0].raw, ["座右の銘", "直した"])!;
  assert.ok(a.includes("| 座右の銘 | 直した | 本 |"));
  const b = addTableRow(doc, QUOTES, ["心に残った言葉", "x"]);
  assert.ok(b.includes("| 座右の銘 | 言葉 | 本\n| 心に残った言葉 | x |"));
});
