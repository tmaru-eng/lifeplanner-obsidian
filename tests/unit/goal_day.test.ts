import { test } from "node:test";
import assert from "node:assert/strict";
import { appendTodayTask, dailyTemplate, goalDayState, goalDayText, isGoalDayTask, parseTasks, removeOpenGoalLine } from "../../src/services/cycle_logic";

const day = (body: string) => `---\ndate: 2026-12-17\n---\n## 今日のタスク\n${body}\n## 持ち越し\n\n## ひとこと\n`;

test("小目標の行の文は 名前（[[名前]]）", () => {
  assert.equal(goalDayText("英語の本を読む"), "英語の本を読む（[[英語の本を読む]]）");
  const content = appendTodayTask(dailyTemplate("2026-12-17"), goalDayText("英語の本を読む"));
  const [task] = parseTasks(content);
  assert.ok(isGoalDayTask(task, "英語の本を読む"));
});

test("タスク案の行（文が小目標名と違う）は小目標の行にしない", () => {
  const [task] = parseTasks(day("- [ ] 1章を読む（[[英語の本を読む]]）"));
  assert.equal(isGoalDayTask(task, "英語の本を読む"), false);
  assert.equal(goalDayState(parseTasks(day("- [ ] 1章を読む（[[英語の本を読む]]）")), "英語の本を読む"), "none");
});

test("パスつき・別名なしのリンクも小目標の行として扱う", () => {
  const [task] = parseTasks(day("- [ ] 読む（[[目標/読む]]）"));
  assert.ok(isGoalDayTask(task, "読む"));
});

test("状態は 済み＞予定＞明日へ＞なし", () => {
  const n = "読む";
  assert.equal(goalDayState(parseTasks(day("- [ ] 読む（[[読む]]）")), n), "open");
  assert.equal(goalDayState(parseTasks(day("- [x] 読む（[[読む]]）")), n), "done");
  assert.equal(goalDayState(parseTasks(day("- [>] 読む（[[読む]]）")), n), "moved");
  assert.equal(goalDayState(parseTasks(day("- [>] 読む（[[読む]]）\n- [ ] 読む（[[読む]]）")), n), "open");
  assert.equal(goalDayState(parseTasks(day("- [ ] 書く（[[書く]]）")), n), "none");
});

test("外すのは済んでいない行だけ（済み・明日へは残す）", () => {
  const n = "読む";
  assert.equal(removeOpenGoalLine(day("- [ ] 書く\n- [ ] 読む（[[読む]]）"), n), day("- [ ] 書く"));
  assert.equal(removeOpenGoalLine(day("- [x] 読む（[[読む]]）"), n), null);
  assert.equal(removeOpenGoalLine(day("- [>] 読む（[[読む]]）"), n), null);
  assert.equal(removeOpenGoalLine(day("- [ ] 1章（[[読む]]）"), n), null);
});
