import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGoalTree, childKinds, descendantNames, filterGoalTree } from "../../src/services/goal_tree";

const g = (name: string, kind: string, parent = "", due = "") => ({ name, kind, parent, due });
const names = (nodes: { goal: { name: string }; children: unknown[] }[]): unknown =>
  nodes.map((n) => [n.goal.name, names(n.children as never)]);

test("親子をたどり、種類・期限・名前の順に並べる", () => {
  const tree = buildGoalTree([
    g("年B", "年間目標", "人生", "2026-12-31"),
    g("人生", "人生目標"),
    g("中A", "中期目標", "人生"),
    g("年A", "年間目標", "人生", "2026-06-30"),
    g("迷子", "月間目標", "いない親"),
  ]);
  assert.deepEqual(names(tree), [
    ["人生", [["中A", []], ["年A", []], ["年B", []]]],
    ["迷子", []],
  ]);
});

test("循環しても消さずにルートへ出す", () => {
  const tree = buildGoalTree([g("A", "年間目標", "B"), g("B", "年間目標", "A"), g("自分", "人生目標", "自分")]);
  const all = JSON.stringify(names(tree));
  for (const n of ["A", "B", "自分"]) {
    assert.ok(all.includes(`"${n}"`), n);
  }
  assert.ok(tree.some((n) => n.cycle));
});

test("絞り込みは合うものと祖先だけ残し、祖先は dim", () => {
  const tree = buildGoalTree([g("人生", "人生目標"), g("年", "年間目標", "人生"), g("別", "人生目標")]);
  const out = filterGoalTree(tree, (x) => x.kind === "年間目標");
  assert.equal(out.length, 1);
  assert.equal(out[0].dim, true);
  assert.equal(out[0].children[0].dim, false);
});

test("子の種類は親より下、既定は1つ下", () => {
  assert.equal(childKinds("人生目標")[0], "長期目標");
  assert.equal(childKinds("月間目標").join(), "小目標");
  assert.equal(childKinds("").join(), "小目標");
});

test("循環の子は循環の上にぶら下げ、子だけが切り離されない", () => {
  const tree = buildGoalTree([g("A", "年間目標", "B"), g("B", "年間目標", "A"), g("C", "月間目標", "A"), g("自分", "人生目標", "自分")]);
  const cycleRoot = tree.find((n) => n.cycle && n.goal.name !== "自分")!;
  assert.ok(["A", "B"].includes(cycleRoot.goal.name));
  assert.equal(tree.filter((n) => n.goal.name === "C").length, 0);
  assert.equal(tree.find((n) => n.goal.name === "自分")!.cycle, true);
});

test("子孫を集める", () => {
  const goals = [g("人生", "人生目標"), g("年", "年間目標", "人生"), g("月", "月間目標", "年"), g("別", "人生目標")];
  assert.deepEqual([...descendantNames(goals, "人生")].sort(), ["人生", "年", "月"].sort());
});
