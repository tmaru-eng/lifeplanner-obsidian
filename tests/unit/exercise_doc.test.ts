import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EXERCISES,
  filledCount,
  parseAnswers,
  parseListItems,
  readExerciseSections,
  replaceExerciseSection,
  serializeAnswers,
  serializeList,
} from "../../src/services/exercise_doc";

const SAMPLE = `---
tags:
  - lifeplanner
---

# Exercises

## 価値観分析

-

## 余命1年リスト

- 世界をフラフラと放浪したい。
- エベレストチャレンジ。

## 憧れの人物

-
`;

test("節を読み、リストの項目を取り出す", () => {
  const s = readExerciseSections(SAMPLE);
  assert.deepEqual(parseListItems(s.get("余命1年リスト") ?? ""), ["世界をフラフラと放浪したい。", "エベレストチャレンジ。"]);
  assert.deepEqual(parseListItems(s.get("価値観分析") ?? ""), []);
});

test("質問の答えを書いて読み戻せる（改行・コロンを含む）", () => {
  const qs = ["誰の？どんなところ？", "二つ目"];
  const body = serializeAnswers(qs, new Map([["誰の？どんなところ？", "イチロー: 継続\n努力"]]));
  const { answers, extra } = parseAnswers(body, qs);
  assert.equal(answers.get("誰の？どんなところ？"), "イチロー: 継続\n努力");
  assert.equal(answers.get("二つ目"), "");
  assert.deepEqual(extra, []);
});

test("知らない行は extra に残る", () => {
  const { extra } = parseAnswers("- 自由に書いたメモ\n本文", ["Q"]);
  assert.deepEqual(extra, ["- 自由に書いたメモ", "本文"]);
});

test("その節だけ差し替え、ほかの節と frontmatter は残る", () => {
  const out = replaceExerciseSection(SAMPLE, "余命1年リスト", serializeList(["A", "", "B"]));
  const s = readExerciseSections(out);
  assert.deepEqual(parseListItems(s.get("余命1年リスト") ?? ""), ["A", "B"]);
  assert.ok(out.startsWith("---\ntags:"));
  assert.ok(out.includes("## 憧れの人物"));
  assert.ok(out.includes("# Exercises"));
});

test("無い節は末尾に足す", () => {
  const out = replaceExerciseSection(SAMPLE, "20年後の自分へインタビュー", "- 誰と一緒でしたか？: 家族");
  assert.ok(out.trimEnd().endsWith("## 20年後の自分へインタビュー\n\n- 誰と一緒でしたか？: 家族"));
});

test("空のリストは - だけ（以前の形のまま）", () => {
  assert.equal(serializeList(["", " "]), "-");
});

test("答えの数を数える", () => {
  const values = EXERCISES[0];
  assert.equal(filledCount(values, `- ${values.kind === "questions" ? values.questions[0] : ""}: 好きだから`), 1);
  assert.equal(filledCount(EXERCISES[1], "- a\n- b"), 2);
});

import { editListItem, setAnswerLine } from "../../src/services/exercise_doc";

const DOC2 = `# Exercises

## 余命1年リスト

メモ：思いつき
- A
  - 入れ子
- B

\`\`\`
## コードの中
\`\`\`

## 憧れの人物

- 誰の？どんなところ？: 最初
- 誰の？どんなところ？: 二つ目



## 最後
`;

test("答えの行だけ変え、2つ目の答えや空行は残る", () => {
  const out = setAnswerLine(DOC2, "憧れの人物", "誰の？どんなところ？", "新しい");
  assert.ok(out.includes("- 誰の？どんなところ？: 新しい\n- 誰の？どんなところ？: 二つ目\n\n\n\n## 最後"));
});

test("空の - を答えで置き換える", () => {
  const out = setAnswerLine("## 価値観分析\n\n-\n", "価値観分析", "Q", "a");
  assert.equal(out, "## 価値観分析\n\n- Q: a\n");
});

test("リストの1項目だけ変え、メモと入れ子は残る", () => {
  const out = editListItem(DOC2, "余命1年リスト", "B", "C")!;
  assert.ok(out.includes("メモ：思いつき\n- A\n  - 入れ子\n- C\n"));
  assert.ok(out.includes("## コードの中"));
  const added = editListItem(DOC2, "余命1年リスト", null, "D")!;
  assert.ok(added.includes("- B\nD".replace("\nD", "\n- D")));
  const removed = editListItem(DOC2, "余命1年リスト", "A", null)!;
  assert.ok(removed.includes("メモ：思いつき\n  - 入れ子\n- B"));
  assert.equal(editListItem(DOC2, "余命1年リスト", "無い", "x"), null);
});

test("コードブロックの中の ## は節にしない", () => {
  const out = editListItem(DOC2, "余命1年リスト", null, "E")!;
  assert.ok(out.indexOf("- E") < out.indexOf("```"));
});

test("答えがほかで変わっていたら書かない", () => {
  const doc = "## 憧れの人物\n\n- Q: ほかの端末の答え\n";
  assert.equal(setAnswerLine(doc, "憧れの人物", "Q", "私の答え", ""), null);
  assert.ok(setAnswerLine(doc, "憧れの人物", "Q", "私の答え", "ほかの端末の答え")!.includes("- Q: 私の答え"));
});

test("同じ文の2つ目の項目だけ消す", () => {
  const doc = "## L\n\n- X\n- Y\n- X\n";
  assert.equal(editListItem(doc, "L", "X", null, 1), "## L\n\n- X\n- Y\n");
});

test("コードブロックの中の項目は読まない・触らない", () => {
  const doc = "## L\n\n- A\n```\n- A\n```\n";
  assert.deepEqual(parseListItems(readExerciseSections(doc).get("L") ?? ""), ["A"]);
  assert.equal(editListItem(doc, "L", "A", null, 1), null);
});
