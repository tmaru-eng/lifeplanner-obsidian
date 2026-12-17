// 目標の親子ツリーを組み立てる純粋関数（目標タブの「階層」表示用）。
import { GOAL_KINDS } from "./cycle_logic";

export type TreeGoal = {
  name: string;
  kind: string;
  parent: string;
  due: string;
  /** 手で決めた並び順（frontmatter の order）。無ければ null か undefined */
  order?: number | null;
};

export type GoalTreeNode<T extends TreeGoal> = {
  goal: T;
  children: GoalTreeNode<T>[];
  /** 親をたどると自分に戻る（循環）ためにルートへ出したもの */
  cycle: boolean;
  /** 絞り込みに合わないが、子を見せるために残した祖先 */
  dim: boolean;
};

/** 人生目標=1 … 小目標=7。種類が無い・不明なものは 8。 */
export function kindLevel(kind: string): number {
  const index = (GOAL_KINDS as readonly string[]).indexOf(kind);
  return index >= 0 ? index + 1 : GOAL_KINDS.length + 1;
}

function orderKey(goal: TreeGoal): number {
  return typeof goal.order === "number" && Number.isFinite(goal.order) ? goal.order : Number.POSITIVE_INFINITY;
}

/** 種類の階層順 → 手で決めた順（order。無いものは後ろ） → 期限が近い順（期限なしは後ろ） → 名前順。 */
export function compareGoals(a: TreeGoal, b: TreeGoal): number {
  const ao = orderKey(a);
  const bo = orderKey(b);
  return (
    kindLevel(a.kind) - kindLevel(b.kind) ||
    (ao === bo ? 0 : ao < bo ? -1 : 1) ||
    String(a.due || "9999").localeCompare(String(b.due || "9999")) ||
    a.name.localeCompare(b.name, "ja")
  );
}

export function buildGoalTree<T extends TreeGoal>(goals: T[]): GoalTreeNode<T>[] {
  const byName = new Map(goals.map((g) => [g.name, g]));
  const childrenOf = new Map<string, T[]>();
  for (const g of goals) {
    if (g.parent && g.parent !== g.name && byName.has(g.parent)) {
      const list = childrenOf.get(g.parent) ?? [];
      list.push(g);
      childrenOf.set(g.parent, list);
    }
  }
  const visited = new Set<string>();
  const build = (goal: T, cycle: boolean): GoalTreeNode<T> => {
    visited.add(goal.name);
    const children = (childrenOf.get(goal.name) ?? [])
      .filter((c) => !visited.has(c.name))
      .sort(compareGoals)
      .map((c) => build(c, false));
    return { goal, children, cycle, dim: false };
  };
  const isRoot = (g: T) => !g.parent || g.parent === g.name || !byName.has(g.parent);
  // 自分を親にしているものはルートに出し、循環の印を付ける
  const roots = goals
    .filter(isRoot)
    .sort(compareGoals)
    .map((g) => build(g, g.parent === g.name));
  // ルートから届かないもの＝循環の上か、その子。循環の上の1つをルートにして、その下をぶら下げる
  for (const g of [...goals].sort(compareGoals)) {
    if (visited.has(g.name)) {
      continue;
    }
    const seen = new Set<string>();
    let cur: T | undefined = g;
    while (cur && !seen.has(cur.name)) {
      seen.add(cur.name);
      cur = cur.parent ? byName.get(cur.parent) : undefined;
    }
    const start = cur && !visited.has(cur.name) ? cur : g;
    roots.push(build(start, true));
  }
  return roots;
}

/** 合うものと、その祖先だけを残す（祖先は dim）。 */
export function filterGoalTree<T extends TreeGoal>(
  nodes: GoalTreeNode<T>[],
  match: (goal: T) => boolean
): GoalTreeNode<T>[] {
  const out: GoalTreeNode<T>[] = [];
  for (const node of nodes) {
    const children = filterGoalTree(node.children, match);
    const ok = match(node.goal);
    if (ok || children.length > 0) {
      out.push({ ...node, children, dim: !ok });
    }
  }
  return out;
}

/** 子として作れる種類（親より下）。既定は1つ下。 */
export function childKinds(parentKind: string): string[] {
  const level = kindLevel(parentKind);
  return (GOAL_KINDS as readonly string[]).slice(Math.min(level, GOAL_KINDS.length - 1));
}

/** goal の子孫（自分を含む）の名前。親の付け替えで循環を作らないために使う。 */
export function descendantNames<T extends TreeGoal>(goals: T[], name: string): Set<string> {
  const out = new Set<string>([name]);
  let added = true;
  while (added) {
    added = false;
    for (const g of goals) {
      if (g.parent && out.has(g.parent) && !out.has(g.name)) {
        out.add(g.name);
        added = true;
      }
    }
  }
  return out;
}

/** 木の上での親（親が見つからない・自分自身なら ""＝いちばん上）。 */
export function treeParent<T extends TreeGoal>(goals: T[], goal: T): string {
  if (!goal.parent || goal.parent === goal.name) {
    return "";
  }
  return goals.some((g) => g.name === goal.parent) ? goal.parent : "";
}

/** 同じ親の下にある同じ種類の目標（自分を含む）を、木に出る順で。 */
export function siblingGoals<T extends TreeGoal>(goals: T[], goal: T): T[] {
  const parent = treeParent(goals, goal);
  return goals.filter((g) => g.kind === goal.kind && treeParent(goals, g) === parent).sort(compareGoals);
}

export type OrderChange = { name: string; order: number };

/** 並べた名前の順に order を 10, 20, 30… と振り、変わるものだけ返す。 */
function renumber<T extends TreeGoal>(list: T[]): OrderChange[] {
  return list
    .map((g, i) => ({ goal: g, order: (i + 1) * 10 }))
    .filter(({ goal, order }) => goal.order !== order)
    .map(({ goal, order }) => ({ name: goal.name, order }));
}

/**
 * moving を target（同じ種類）の前か後ろへ置くときの order の書き換え。
 * target の親が moving の親と違えば、moving は target と同じ親へ移る前提で数える。
 */
export function placeBesidePlan<T extends TreeGoal>(
  goals: T[],
  moving: T,
  target: T,
  half: "before" | "after"
): OrderChange[] {
  const parent = treeParent(goals, target);
  const list = goals
    .filter((g) => g.name !== moving.name && g.kind === target.kind && treeParent(goals, g) === parent)
    .sort(compareGoals);
  const at = list.findIndex((g) => g.name === target.name);
  if (at < 0) {
    return [];
  }
  list.splice(half === "before" ? at : at + 1, 0, moving);
  return renumber(list);
}

/** 同じ親・同じ種類の中で1つ上（-1）か下（+1）へ。端なら null。 */
export function moveStepPlan<T extends TreeGoal>(goals: T[], goal: T, step: -1 | 1): OrderChange[] | null {
  const list = siblingGoals(goals, goal);
  const at = list.findIndex((g) => g.name === goal.name);
  const to = at + step;
  if (at < 0 || to < 0 || to >= list.length) {
    return null;
  }
  [list[at], list[to]] = [list[to], list[at]];
  return renumber(list);
}
