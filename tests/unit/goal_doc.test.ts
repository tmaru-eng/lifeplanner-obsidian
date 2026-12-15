import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSectionBody, readGoalSections, renameHeading, replaceGoalSectionAt } from "../../src/services/goal_doc";

const doc = `---
tags:
  - lifecycle/goal
kind: 年間目標
---
# FXで利益

## なぜやるか

利益が出る状態にする

## 達成の目安

- 

## メモ

\`\`\`
## これは見出しではない
\`\`\`
    字下げした行  
`;

test("## ごとに読む。コードブロックの中の ## は見出しにしない", () => {
  const s = readGoalSections(doc);
  assert.deepEqual(
    s.map((x) => x.title),
    ["なぜやるか", "達成の目安", "メモ"]
  );
  assert.equal(s[1].body, "");
  assert.ok(s[2].body.includes("## これは見出しではない"));
});

test("1つの見出しだけ差し替え、ほかの行はそのまま残す", () => {
  const out = replaceGoalSectionAt(doc, 1, "達成の目安", "- 月1万円")!;
  assert.equal(readGoalSections(out)[1].body, "- 月1万円");
  assert.ok(out.includes("    字下げした行  \n"));
  assert.equal(out.replace("- 月1万円", "- "), doc);
});

test("最後の見出しを差し替えても末尾の改行を保つ", () => {
  assert.equal(replaceGoalSectionAt("# x\n\n## メモ\n\n- \n", 0, "メモ", "あいう"), "# x\n\n## メモ\n\nあいう\n");
});

test("同じ名前の見出しは位置で区別する", () => {
  const src = "# x\n\n## メモ\n\nA\n\n## メモ\n\nB\n";
  const out = replaceGoalSectionAt(src, 1, "メモ", "C")!;
  assert.deepEqual(readGoalSections(out).map((s) => s.body), ["A", "C"]);
});

test("本文に ## を打っても見出しは増えず、続けて書いても重複しない", () => {
  const src = "# x\n\n## メモ\n\n- \n\n## 次\n\nZ\n";
  let out = replaceGoalSectionAt(src, 0, "メモ", "a\n## b\nc")!;
  out = replaceGoalSectionAt(out, 0, "メモ", "a\n## b\nc\nd")!;
  assert.deepEqual(readGoalSections(out).map((s) => s.title), ["メモ", "次"]);
  assert.equal(readGoalSections(out)[0].body, "a\n### b\nc\nd");
});

test("見出しの名前が変わっていたら書かない", () => {
  assert.equal(replaceGoalSectionAt(doc, 0, "ちがう", "a"), null);
});

test("名前の見出しを変える", () => {
  assert.ok(renameHeading(doc, "FXで安定").includes("\n# FXで安定\n"));
});

test("閉じていないコードブロックを書いても後ろの見出しを消さない", () => {
  const src = "# x\n\n## メモ\n\n- \n\n## 次\n\nZ\n";
  let out = replaceGoalSectionAt(src, 0, "メモ", "~~~\ncode")!;
  out = replaceGoalSectionAt(out, 0, "メモ", "~~~\ncode2")!;
  assert.deepEqual(readGoalSections(out).map((s) => s.title), ["メモ", "次"]);
  assert.equal(readGoalSections(out)[1].body, "Z");
});

test("書いた値と読み戻した値が一致する（## は ### にそろう）", () => {
  const src = "# x\n\n## メモ\n\n- \n";
  const body = "a\n## b";
  const out = replaceGoalSectionAt(src, 0, "メモ", body)!;
  assert.equal(readGoalSections(out)[0].body, normalizeSectionBody(body));
});

import { appendCandidate } from "../../src/services/goal_doc";

test("タスク案に1行足す", () => {
  const doc = "---\nkind: 小目標\n---\n\n## 終わったと言える状態\n\nx\n\n## 1〜2日で終わる単位のタスク\n\n- a\n\n## メモ\n";
  const out = appendCandidate(doc, "b");
  assert.ok(out.includes("- a\n- b\n\n## メモ"));
  assert.ok(appendCandidate("## 1〜2日で終わる単位のタスク\n\n- \n", "c").includes("## 1〜2日で終わる単位のタスク\n\n- c"));
  assert.ok(appendCandidate("本文だけ", "d").endsWith("## 1〜2日で終わる単位のタスク\n\n- d\n"));
});
