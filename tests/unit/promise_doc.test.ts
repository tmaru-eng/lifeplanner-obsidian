import { test } from "node:test";
import assert from "node:assert/strict";
import { addPromiseRow, readPromises, setPromiseDone } from "../../src/services/promise_doc";

const DOC = `# 約束

| 処理 | 誰と | 何を？ |
| --- | --- | --- |
|  | 妻 | ホテル |
| x | 子 | 公園 |

| 種別 | 内容 |
| --- | --- |
| a | b |
`;

test("読む・済みにする・足す", () => {
  const rows = readPromises(DOC);
  assert.deepEqual(rows.map((r) => [r.done, r.who, r.what]), [[false, "妻", "ホテル"], [true, "子", "公園"]]);
  const a = setPromiseDone(DOC, rows[0].raw, true)!;
  assert.ok(a.includes("| x | 妻 | ホテル |"));
  assert.ok(a.includes("| a | b |"));
  assert.equal(setPromiseDone(a, rows[0].raw, true), null);
  const b = addPromiseRow(DOC, "母", "電話 | する");
  assert.ok(b.includes("| x | 子 | 公園 |\n|  | 母 | 電話 \\| する |\n\n| 種別"));
  assert.equal(readPromises(b)[2].what, "電話 | する");
  assert.ok(addPromiseRow("", "", "x").includes("|  |  | x |"));
  assert.ok(addPromiseRow("# 約束\n\n| 処理 | 誰と | 何を？ |\n| --- | --- | --- |\n|  |  |  |\n", "a", "b").includes("|  | a | b |"));
});
