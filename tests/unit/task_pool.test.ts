import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GOAL_TASK_HEADING as H,
  addPoolTask,
  readPoolTasks,
  removePoolTask,
  renamePoolTask,
  selectBoardTasks,
  setPoolTaskStatus,
  splitDailyTask,
} from "../../src/services/task_pool";

const DOC = `# 目標

## 終わったと言える状態

- [ ] ここは別

## 1〜2日で終わる単位のタスク

- 案A
- [ ] 案B
- [/] 案C
- [x] 案D
- [>] 案E
- 

## メモ

- メモ
`;

test("かんばん：絞り込んだ目標の最後の1件を消すと、残ったタスクが全部見える", () => {
  const a = { goal: { name: "A", kind: "大目標", week: "" } };
  const b = { goal: { name: "B", kind: "小目標", week: "2026-W51" } };
  const free = { goal: null };
  const before = selectBoardTasks([a, b, free], "A", "2026-W51");
  assert.equal(before.filter, "A");
  assert.deepEqual(before.shown, [a]);
  const after = selectBoardTasks([b, free], before.filter, "2026-W51");
  assert.equal(after.filter, "");
  assert.deepEqual([...after.goalNames], ["B"]);
  assert.deepEqual(after.shown, [b, free]);
  assert.deepEqual(selectBoardTasks([b, free], after.filter, "2026-W51").shown, [b, free]);
});

test("かんばん：今週・目標なしは0件でも絞り込みを保つ", () => {
  const task = { goal: { name: "B", kind: "小目標", week: "2026-W51" } };
  for (const saved of ["__week__", "__none__"]) {
    const result = selectBoardTasks([task], saved, "2026-W52");
    assert.equal(result.filter, saved);
    assert.deepEqual(result.shown, []);
  }
  assert.deepEqual(selectBoardTasks([task], "__week__", "2026-W51").shown, [task]);
  assert.deepEqual(selectBoardTasks([task, { goal: null }], "__none__", "2026-W51").shown, [{ goal: null }]);
});

test("印で状態を読む・節の外は読まない", () => {
  const t = readPoolTasks(DOC, H);
  assert.deepEqual(
    t.map((x) => [x.text, x.status]),
    [
      ["案A", "pool"],
      ["案B", "todo"],
      ["案C", "doing"],
      ["案D", "done"],
      ["案E", "todo"],
    ]
  );
});

test("状態・名前を変える・消す（raw で探す）", () => {
  const [a] = readPoolTasks(DOC, H);
  const s = setPoolTaskStatus(DOC, H, a.raw, "doing")!;
  assert.ok(s.includes("\n- [/] 案A\n"));
  assert.ok(s.includes("- [ ] ここは別"));
  const back = setPoolTaskStatus(s, H, "- [/] 案A", "pool")!;
  assert.equal(back, DOC);
  const r = renamePoolTask(DOC, H, "- [ ] 案B", "新B")!;
  assert.ok(r.includes("\n- [ ] 新B\n"));
  assert.equal(renamePoolTask(DOC, H, "- [ ] 案B", "  "), null);
  const d = removePoolTask(DOC, H, "- [x] 案D")!;
  assert.ok(!d.includes("案D"));
  assert.equal(setPoolTaskStatus(DOC, H, "- 無い", "done"), null);
});

test("足す：空の「- 」を置き換え、節が無ければ作る", () => {
  const a = addPoolTask(DOC, H, "案F");
  assert.ok(a.includes("- [>] 案E\n- 案F\n\n## メモ"));
  const b = addPoolTask("# x\n", "タスク", "目標なし", "todo");
  assert.equal(b, "# x\n\n## タスク\n\n- [ ] 目標なし\n");
  const c = addPoolTask(b, "タスク", "次");
  assert.ok(c.endsWith("- [ ] 目標なし\n- 次\n"));
});

test("日次のタスクを本文と目標に分ける", () => {
  assert.deepEqual(splitDailyTask("案A（[[小目標X]]）"), { text: "案A", goal: "小目標X" });
  assert.deepEqual(splitDailyTask("案A"), { text: "案A", goal: "" });
});

test("同じ行が2つ：行番号で取り違えない・行番号が無ければ書かない／コードブロックは読まない", () => {
  const doc = "## 1〜2日で終わる単位のタスク\n\n- 同じ\n- 同じ\n\n```\n- 例\n```\n";
  const t = readPoolTasks(doc, H);
  assert.deepEqual(t.map((x) => x.text), ["同じ", "同じ"]);
  const s = setPoolTaskStatus(doc, H, t[1], "done")!;
  assert.ok(s.includes("- 同じ\n- [x] 同じ\n"));
  assert.equal(setPoolTaskStatus(doc, H, "- 同じ", "done"), null);
  assert.equal(removePoolTask(doc, H, "- 例"), null);
});

test("長いフェンスの中の ``` では閉じない・行がずれたら書かない", () => {
  const doc = "## 1〜2日で終わる単位のタスク\n\n````\n```\n- 例\n````\n- 本物\n";
  assert.deepEqual(readPoolTasks(doc, H).map((x) => x.text), ["本物"]);
  const [t] = readPoolTasks(doc, H);
  assert.equal(setPoolTaskStatus(doc.replace("- 本物", "x\n- 本物"), H, t, "done"), null);
});
