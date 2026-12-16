import { test } from "node:test";
import assert from "node:assert/strict";
import { habitDayOf, readHabits, readOldWeekNotes, setHabitCheck } from "../../src/services/habit_doc";

const WEEK = `# 週間計画

## ルーティン行動

| 行動 | 月 | 火 | 水 | 木 | 金 | 土 |
| --- | --- | --- | --- | --- | --- | --- |
| 散歩をしよう | [x] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 筋トレ | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |

## 役割と重点タスク
`;

test("習慣とチェックを読む", () => {
  const h = readHabits(WEEK);
  assert.deepEqual(h.map((x) => x.title), ["散歩をしよう", "筋トレ"]);
  assert.equal(h[0].checks["月"], true);
  assert.equal(h[0].checks["日"], undefined);
});

test("1マスだけ書き換え、ほかは残る", () => {
  const out = setHabitCheck(WEEK, "筋トレ", "水", true)!;
  assert.ok(out.includes("| 筋トレ | [ ] | [ ] | [x] | [ ] | [ ] | [ ] |"));
  assert.ok(out.includes("| 散歩をしよう | [x] |"));
  assert.ok(out.includes("## 役割と重点タスク"));
});

test("日曜の列が無ければ足す", () => {
  const out = setHabitCheck(WEEK, "散歩をしよう", "日", true)!;
  assert.ok(out.includes("| 行動 | 月 | 火 | 水 | 木 | 金 | 土 | 日 |"));
  assert.ok(out.includes("| 散歩をしよう | [x] | [ ] | [ ] | [ ] | [ ] | [ ] | [x] |"));
  assert.ok(out.includes("| 筋トレ | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |"));
  assert.equal(readHabits(out)[0].checks["日"], true);
});

test("習慣の表が無ければ null", () => {
  assert.equal(setHabitCheck("# 週間計画\n", "読書", "月", true), null);
});

test("曜日の字", () => {
  assert.equal(habitDayOf(new Date(2026, 11, 20)), "日");
  assert.equal(habitDayOf(new Date(2026, 11, 16)), "水");
});

import { ensureHabitTable } from "../../src/services/habit_doc";

test("表に無い習慣は行を足し、ほかの表は習慣として読まない", () => {
  const out = setHabitCheck(WEEK, "読書", "火", true);
  assert.ok(out!.includes("| 読書 | [ ] | [x] | [ ] | [ ] | [ ] | [ ] |"));
  const other = "## ルーティン行動\n\n| 種別 | 内容 |\n| --- | --- |\n| a | b |\n";
  assert.deepEqual(readHabits(other), []);
  assert.equal(setHabitCheck(other, "a", "月", true), null);
});

test("表が無ければ足す", () => {
  const out = ensureHabitTable("# 週間計画\n\n## 役割と重点タスク\n", ["散歩"]);
  assert.ok(out.includes("## ルーティン行動\n\n| 行動 | 月 | 火 | 水 | 木 | 金 | 土 | 日 |"));
  assert.ok(out.includes("| 散歩 | [ ] |"));
});

test("readOldWeekNotes: 以前の週の振り返りと一言メモの中身だけ", () => {
  const md = [
    "# 週間計画",
    "## ルーティン行動",
    "- 散歩",
    "## 今週の振り返り",
    "",
    "### 良かったこと",
    "- できた",
    "",
    "### 課題",
    "- ",
    "## 日付ごとの一言メモ欄",
    "### 月",
    "- ",
    "### 火",
    "- 雨",
    "## アクションプラン",
    "- [ ] 別のもの",
  ].join("\n");
  assert.deepEqual(readOldWeekNotes(md), [
    { section: "今週の振り返り", label: "良かったこと", items: ["できた"] },
    { section: "日付ごとの一言メモ欄", label: "火", items: ["雨"] },
  ]);
  assert.deepEqual(readOldWeekNotes("# x\n## 今週の振り返り\n### 良かったこと\n- \n"), []);
});

test("readOldWeekNotes: 字下げした見出しで節が終わる", () => {
  const md = "## 日付ごとの一言メモ欄\n### 月\n- 晴れ\n  ## 別件\n- 別の話\n";
  assert.deepEqual(readOldWeekNotes(md), [{ section: "日付ごとの一言メモ欄", label: "月", items: ["晴れ"] }]);
});
