import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendTodayTask,
  dailyTemplate,
  dayStats,
  isoWeek,
  linkTarget,
  mondayOfIsoWeek,
  parseDateKey,
  parseTasks,
  readSection,
  shiftIsoWeek,
  toDateKey,
  toggleTaskLine,
  weekOfMonth,
} from "../../src/services/cycle_logic";

const d = (s: string) => parseDateKey(s)!;

test("isoWeek matches date +%G-W%V", () => {
  assert.equal(isoWeek(d("2026-12-15")), "2026-W51");
  assert.equal(isoWeek(d("2027-01-01")), "2026-W53");
  assert.equal(isoWeek(d("2026-01-01")), "2026-W01");
  assert.equal(isoWeek(d("2024-12-30")), "2025-W01");
});

test("mondayOfIsoWeek and shift", () => {
  assert.equal(toDateKey(mondayOfIsoWeek("2026-W51")!), "2026-12-14");
  assert.equal(toDateKey(mondayOfIsoWeek("2025-W01")!), "2024-12-30");
  assert.equal(shiftIsoWeek("2026-W53", 1), "2027-W01");
  assert.equal(shiftIsoWeek("2026-W01", -1), "2025-W52");
});

test("weekOfMonth", () => {
  assert.equal(weekOfMonth(d("2026-12-15")), 3);
  assert.equal(weekOfMonth(d("2026-12-01")), 1);
  assert.equal(weekOfMonth(d("2026-12-07")), 2);
  assert.equal(weekOfMonth(d("2026-06-01")), 1);
  assert.equal(weekOfMonth(d("2026-06-08")), 2);
  assert.equal(weekOfMonth(d("2026-12-31")), 5);
});

const sample = `---
date: 2026-12-15
---
# 2026-12-15

## 今日のタスク

- [x] A を終える（[[X]]）
- [ ] B を進める（[[Y|表示]]）

## 持ち越し

- [ ] C を調べる

## ひとこと

がんばった
- [ ] ここは数えない
`;

test("parseTasks counts only task sections", () => {
  const tasks = parseTasks(sample);
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks.map((t) => t.section), ["today", "today", "carried"]);
  assert.deepEqual(tasks[1].links, ["Y"]);
  assert.deepEqual(dayStats(tasks), { planned: 3, done: 1, rate: 33 });
  assert.equal(readSection(sample, "ひとこと").split("\n")[0], "がんばった");
});

test("toggleTaskLine follows moved lines and rejects missing", () => {
  const tasks = parseTasks(sample);
  const next = toggleTaskLine(sample, tasks[2].line, "C を調べる", true)!;
  assert.match(next, /- \[x\] C を調べる/);
  const shifted = "\n" + sample;
  const moved = toggleTaskLine(shifted, tasks[2].line, "C を調べる", true)!;
  assert.match(moved, /- \[x\] C を調べる/);
  assert.equal(toggleTaskLine(sample, 0, "存在しない", true), null);
});

test("appendTodayTask inserts after last task of section", () => {
  const out = appendTodayTask(sample, "D をやる");
  const lines = out.split("\n");
  const i = lines.indexOf("- [ ] D をやる");
  assert.equal(lines[i - 1], "- [ ] B を進める（[[Y|表示]]）");
  const fresh = appendTodayTask(dailyTemplate("2026-12-16"), "E");
  assert.equal(parseTasks(fresh).length, 1);
  assert.equal(parseTasks(fresh)[0].section, "today");
});

test("linkTarget", () => {
  assert.equal(linkTarget('[[親]]'), "親");
  assert.equal(linkTarget("[[親|別名]]"), "親");
  assert.equal(linkTarget("親"), "親");
  assert.equal(linkTarget(undefined), "");
});

import { extractCandidates, markMovedLine, removeTaskLine, reviewSlot, uniqueStats } from "../../src/services/cycle_logic";

test("reviewSlot puts each ISO week in one month (Thursday rule)", () => {
  assert.deepEqual(reviewSlot(d("2026-12-28")), { month: "2026-12", week: 5 });
  assert.deepEqual(reviewSlot(d("2027-01-03")), { month: "2026-12", week: 5 });
  assert.deepEqual(reviewSlot(d("2027-01-04")), { month: "2027-01", week: 1 });
  assert.deepEqual(reviewSlot(d("2026-11-30")), { month: "2026-12", week: 1 });
  assert.deepEqual(reviewSlot(d("2026-12-15")), { month: "2026-12", week: 3 });
});

test("counting rules: indent ignored, moved is not counted (it is the next day's plan)", () => {
  const text = "## 今日のタスク\n\n- [ ] A\n  - [ ] 子タスク\n- [>] B\n- [x] C\n";
  const tasks = parseTasks(text);
  assert.deepEqual(tasks.map((t) => t.text), ["A", "B", "C"]);
  assert.equal(tasks[1].moved, true);
  assert.deepEqual(dayStats(tasks), { planned: 2, done: 1, rate: 50 });
  assert.deepEqual(dayStats(parseTasks("## 今日のタスク\n- [x] A\n- [>] B\n")), { planned: 1, done: 1, rate: 100 });
  assert.deepEqual(dayStats(parseTasks("## 今日のタスク\n- [>] B\n")), { planned: 0, done: 0, rate: null });
});

test("uniqueStats skips moved copies (counted on the day they moved to)", () => {
  const day1 = parseTasks("## 今日のタスク\n- [>] A\n- [x] B\n");
  assert.deepEqual(uniqueStats(day1), { planned: 1, done: 1, rate: 100 });
});

test("uniqueStats dedupes carried copies", () => {
  const day1 = parseTasks("## 今日のタスク\n- [>] A\n- [x] B\n");
  const day2 = parseTasks("## 持ち越し\n- [x] A\n");
  assert.deepEqual(uniqueStats([...day1, ...day2]), { planned: 2, done: 2, rate: 100 });
});

test("move and remove lines", () => {
  const text = "## 今日のタスク\n- [ ] A\n- [ ] B\n";
  assert.match(markMovedLine(text, 1, "A")!, /- \[>\] A/);
  assert.equal(removeTaskLine(text, 2, "B"), "## 今日のタスク\n- [ ] A\n");
  assert.equal(removeTaskLine(text, 2, "Z"), null);
});

test("extractCandidates reads the task plan section", () => {
  const goal = "# X\n\n## 1〜2日で終わる単位のタスク\n\n- 資料を読む\n- [ ] 試す\n- \n\n## メモ\n- 対象外\n";
  assert.deepEqual(extractCandidates(goal), ["資料を読む", "試す"]);
});

import { writeSection } from "../../src/services/cycle_logic";

test("ひとことの節を書き換える", () => {
  const c = "# d\n\n## 今日のタスク\n\n- [ ] a\n\n## ひとこと\n\n前の文\n";
  assert.equal(writeSection(c, "ひとこと", "新しい\n2行"), "# d\n\n## 今日のタスク\n\n- [ ] a\n\n## ひとこと\n\n新しい\n2行\n");
  const d = "## ひとこと\n古い\n## 次\nx";
  assert.equal(writeSection(d, "ひとこと", "新"), "## ひとこと\n\n新\n\n## 次\nx");
  assert.equal(writeSection("# d\n", "ひとこと", "a"), "# d\n\n## ひとこと\n\na\n");
  assert.equal(writeSection(c, "ひとこと", ""), "# d\n\n## 今日のタスク\n\n- [ ] a\n\n## ひとこと\n");
});

import { appendCarriedTask, parseTasks, removeTaskLine as removeLine, taskLineIndex, toggleTaskLine } from "../../src/services/cycle_logic";

test("数えるのは ## 今日のタスク / ## 持ち越し の直下だけ（#40）", () => {
  const c = "## 今日のタスク\n- [ ] a\n### メモ\n- [ ] b\n## 今日の感想\n- [ ] c\n## 持ち越し\n```\n- [ ] d\n```\n- [x] e\n";
  assert.deepEqual(parseTasks(c).map((t) => t.text), ["a", "e"]);
});

test("行がずれたら同じ文が1つのときだけ書く（#32）", () => {
  const c = "## 今日のタスク\n- [ ] 本\n## メモ\n- [ ] 本\n";
  assert.equal(removeLine(c, 5, "本"), "## メモ\n- [ ] 本\n".replace(/^/, "## 今日のタスク\n"));
  const two = "## 今日のタスク\n- [ ] 本\n## 持ち越し\n- [ ] 本\n";
  assert.equal(toggleTaskLine(two, 9, "本", true), null);
  assert.equal(taskLineIndex(two, 3, "本"), 3);
});

test("明日への行き先は持ち越し、同じ文があれば足さない（#31）", () => {
  const base = "# d\n\n## 今日のタスク\n\n## 持ち越し\n\n## ひとこと\n";
  const a = appendCarriedTask(base, "本を読む");
  assert.ok(a.includes("## 持ち越し\n\n- [ ] 本を読む\n\n## ひとこと"));
  assert.equal(appendCarriedTask(a, "本を読む"), a);
  assert.ok(appendCarriedTask("# d\n", "x").endsWith("## 持ち越し\n\n- [ ] x\n"));
});

import { markMovedLine as markMoved } from "../../src/services/cycle_logic";

test("持ち越しへの追加は ### の前・コードブロックの外（PR #46 レビュー）", () => {
  const a = appendCarriedTask("## 持ち越し\n- [ ] a\n### メモ\nx\n", "b");
  assert.equal(a, "## 持ち越し\n- [ ] a\n- [ ] b\n### メモ\nx\n");
  const b = appendCarriedTask("## 持ち越し\n```\n## 例\n```\n## ひとこと\n", "b");
  assert.equal(b, "## 持ち越し\n```\n## 例\n```\n- [ ] b\n## ひとこと\n");
  assert.deepEqual(parseTasks(b).map((t) => t.text), ["b"]);
});

test("~~~ の中の ~~~js は閉じではない", () => {
  const c = "## 今日のタスク\n~~~\n~~~js\n- [ ] 例\n~~~\n- [ ] 本物\n";
  assert.deepEqual(parseTasks(c).map((t) => t.text), ["本物"]);
});

test("済みの行は明日へにしない", () => {
  assert.equal(markMoved("## 今日のタスク\n- [x] a\n", 1, "a"), null);
  assert.equal(markMoved("## 今日のタスク\n- [ ] a\n", 1, "a"), "## 今日のタスク\n- [>] a\n");
});

import { hasOpenTask } from "../../src/services/cycle_logic";

test("同じタスクがもうあるか（明日へ送ったものは除く）（#41）", () => {
  const c = "## 今日のタスク\n- [ ] a\n- [>] b\n## 持ち越し\n- [x] c\n";
  assert.equal(hasOpenTask(c, "a"), true);
  assert.equal(hasOpenTask(c, "b"), false);
  assert.equal(hasOpenTask(c, "c"), false);
  assert.equal(hasOpenTask(c, "d"), false);
});

import { appendCarriedTask, removeCarriedTask, unmarkMovedLine } from "../../src/services/cycle_logic";

test("明日へを取り消す：[>] だけを [ ] に戻す", () => {
  assert.equal(unmarkMovedLine("## 今日のタスク\n- [>] a\n", 1, "a"), "## 今日のタスク\n- [ ] a\n");
  assert.equal(unmarkMovedLine("## 今日のタスク\n- [ ] a\n", 1, "a"), null);
  assert.equal(unmarkMovedLine("## 今日のタスク\n- [x] a\n", 1, "a"), null);
});

test("明日へを取り消す：翌日の持ち越しから外す", () => {
  const next = appendCarriedTask("## 今日のタスク\n- [ ] b\n\n## 持ち越し\n\n## ひとこと\n", "a");
  const r = removeCarriedTask(next, "a");
  assert.equal(r.result, "removed");
  assert.equal(r.content.includes("- [ ] a"), false);
  assert.equal(r.content.includes("- [ ] b"), true);
  // 今日のタスクにある同じ文は触らない
  assert.equal(removeCarriedTask("## 今日のタスク\n- [ ] a\n", "a").result, "absent");
  // 翌日で済み・明日へにしたものは外さない
  assert.equal(removeCarriedTask("## 持ち越し\n- [x] a\n", "a").result, "blocked");
  assert.equal(removeCarriedTask("## 持ち越し\n- [>] a\n", "a").result, "blocked");
  assert.equal(removeCarriedTask("## 持ち越し\n- [ ] a\n- [ ] a\n", "a").result, "blocked");
});

import { extractLinks as links2, linkTarget as target2 } from "../../src/services/cycle_logic";

test("パスつき・.md つきのリンクも目標の名前として読む", () => {
  assert.equal(target2('"[[目標/キャリア|仕事]]"'), "キャリア");
  assert.equal(target2("[[50_Projects/LifePlanner/サイクル/目標/キャリア.md]]"), "キャリア");
  assert.equal(target2("[[キャリア]]"), "キャリア");
  assert.equal(target2("キャリア"), "キャリア");
  assert.deepEqual(links2("走る（[[目標/朝ラン]]）と [[読書.md|本]]"), ["朝ラン", "読書"]);
});
