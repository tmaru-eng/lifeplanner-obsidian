import test from "node:test";
import assert from "node:assert/strict";
import { checkOpenGoalLines, removeOpenGoalLines, renameGoalInDaily, parseTasks, isGoalDayTask } from "../../src/services/cycle_logic";

const daily = (today: string, carried = "") => `---\ndate: 2026-12-24\n---\n# 2026-12-24\n\n## 今日のタスク\n\n${today}\n\n## 持ち越し\n\n${carried}\n`;

test("完了にした小目標の済んでいない行を全部外し、済み・別のタスクは残す", () => {
  const c = daily("- [ ] 走る（[[走る]]）\n- [x] 走る（[[走る]]）\n- [ ] 靴を買う（[[走る]]）", "- [ ] 走る（[[走る]]）");
  const next = removeOpenGoalLines(c, "走る") ?? "";
  assert.deepEqual(parseTasks(next).map((t) => [t.text, t.done]), [["走る（[[走る]]）", true], ["靴を買う（[[走る]]）", false]]);
  assert.equal(removeOpenGoalLines(next, "走る"), null);
});

test("今日の小目標の行だけを済みにし、明日へ回した行は残す", () => {
  const c = daily("- [ ] 走る（[[走る]]）\n- [ ] 靴を買う（[[走る]]）\n- [>] 走る（[[走る]]）");
  const next = checkOpenGoalLines(c, "走る") ?? "";
  assert.deepEqual(parseTasks(next).map((t) => [t.done, t.moved]), [[true, false], [false, false], [false, true]]);
  assert.equal(checkOpenGoalLines(next, "走る"), null);
});

test("改名：リンクと小目標そのものの行の文を直す（パスつき・別名・印も）", () => {
  const c = daily("- [x] 走る（[[走る]]）\n- [ ] 靴を買う（[[目標/走る|走]]）\n- [ ] 走る前に寝る（[[走る前に寝る]]）\n- [ ] 走る");
  const next = renameGoalInDaily(c, "走る", "5km $& 走る");
  assert.deepEqual(parseTasks(next).map((t) => t.text), [
    "5km $& 走る（[[5km $& 走る]]）",
    "靴を買う（[[目標/5km $& 走る|走]]）",
    "走る前に寝る（[[走る前に寝る]]）",
    "走る",
  ]);
  assert.ok(isGoalDayTask(parseTasks(next)[0], "5km $& 走る"));
});

test("改名：Obsidian が先にリンクだけ直していても文を直す。関係なければ同じ文字列", () => {
  assert.match(renameGoalInDaily(daily("- [ ] 走る（[[歩く]]）"), "走る", "歩く"), /- \[ \] 歩く（\[\[歩く\]\]）/);
  const c = daily("- [ ] 読む（[[読む]]）");
  assert.equal(renameGoalInDaily(c, "走る", "歩く"), c);
});
