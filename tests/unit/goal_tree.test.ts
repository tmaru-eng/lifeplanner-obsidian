import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildGoalTree,
  childKinds,
  descendantNames,
  filterGoalTree,
  moveStepPlan,
  placeBesidePlan,
  siblingGoals,
} from "../../src/services/goal_tree";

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

const o = (name: string, kind: string, parent: string, order: number | null, due = "") => ({ name, kind, parent, due, order });

test("order がある目標は種類の中で order 順、無いものは後ろで期限・名前順", () => {
  const tree = buildGoalTree([
    o("人生", "人生目標", "", null),
    o("年A", "年間目標", "人生", null, "2026-01-01"),
    o("年B", "年間目標", "人生", 20),
    o("年C", "年間目標", "人生", 10),
    o("中", "中期目標", "人生", null),
  ]);
  assert.deepEqual(names(tree), [["人生", [["中", []], ["年C", []], ["年B", []], ["年A", []]]]]);
});

test("同じ種類の目標の前・後ろへ置くと order を振り直す", () => {
  const goals = [o("A", "人生目標", "", null), o("B", "人生目標", "", null), o("C", "人生目標", "", null)];
  assert.deepEqual(placeBesidePlan(goals, goals[2], goals[0], "before"), [
    { name: "C", order: 10 },
    { name: "A", order: 20 },
    { name: "B", order: 30 },
  ]);
  assert.deepEqual(placeBesidePlan(goals, goals[0], goals[1], "after"), [
    { name: "B", order: 10 },
    { name: "A", order: 20 },
    { name: "C", order: 30 },
  ]);
});

test("別の親の兄弟の横へ置くときは、その親の中で数える。変わらないものは書かない", () => {
  const goals = [
    o("P1", "人生目標", "", null),
    o("P2", "人生目標", "", null),
    o("x", "長期目標", "P1", 10),
    o("y", "長期目標", "P2", 10),
    o("z", "長期目標", "P2", 20),
  ];
  assert.deepEqual(placeBesidePlan(goals, goals[2], goals[4], "after"), [{ name: "x", order: 30 }]);
});

test("上へ・下へは同じ親・同じ種類の中で入れ替え、端では null", () => {
  const goals = [o("A", "人生目標", "", null), o("B", "人生目標", "", null), o("年", "年間目標", "", null)];
  assert.deepEqual(siblingGoals(goals, goals[0]).map((g) => g.name), ["A", "B"]);
  assert.equal(moveStepPlan(goals, goals[0], -1), null);
  assert.equal(moveStepPlan(goals, goals[2], 1), null);
  assert.deepEqual(moveStepPlan(goals, goals[1], -1), [
    { name: "B", order: 10 },
    { name: "A", order: 20 },
  ]);
});
