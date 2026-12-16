import { test } from "node:test";
import assert from "node:assert/strict";
import { setMonthTheme } from "../../src/services/shared_doc";
import { addHabitRow, readHabits, removeHabitRow, renameHabitRow } from "../../src/services/habit_doc";

const SHARED = `# 週間共有

## ルーティン行動

| 行動 | 月 | 火 | 水 | 木 | 金 | 土 |
| --- | --- | --- | --- | --- | --- | --- |
| 散歩をしよう | [ ] | [x] | [ ] | [ ] | [ ] | [ ] |

## 役割と重点タスク

### 夫

## 月間テーマ

- 2026-01: 年始
- 2025-12: 
`;

test("月のテーマを書き換え・足す", () => {
  const a = setMonthTheme(SHARED, "2026-01", "がんばる");
  assert.ok(a.includes("- 2026-01: がんばる\n- 2025-12: "));
  const b = setMonthTheme(SHARED, "2026-12", "整える");
  assert.ok(b.includes("- 2025-12: \n- 2026-12: 整える"));
  assert.ok(setMonthTheme("# x\n", "2026-12", "t").endsWith("## 月間テーマ\n\n- 2026-12: t\n"));
  assert.ok(setMonthTheme("## 月間テーマ\n\n- \n", "2026-12", "t").includes("- 2026-12: t"));
});

test("習慣を足す・名前を変える・消す（チェックは残る）", () => {
  const a = addHabitRow(SHARED, "読書")!;
  assert.deepEqual(readHabits(a).map((h) => h.title), ["散歩をしよう", "読書"]);
  assert.equal(addHabitRow(a, "読書"), a);
  const b = renameHabitRow(a, "散歩をしよう", "散歩")!;
  assert.equal(readHabits(b)[0].title, "散歩");
  assert.equal(readHabits(b)[0].checks["火"], true);
  const c = removeHabitRow(b, "読書")!;
  assert.deepEqual(readHabits(c).map((h) => h.title), ["散歩"]);
  assert.ok(c.includes("## 月間テーマ"));
  assert.equal(renameHabitRow(c, "無い", "x"), null);
});

test("同じ名前には変えない・チェック済みの行は置き換えない", () => {
  const a = addHabitRow(SHARED, "読書")!;
  assert.equal(renameHabitRow(a, "読書", "散歩をしよう"), null);
  const odd = SHARED.replace("| 散歩をしよう | [ ] | [x] |", "|  | [ ] | [x] |");
  const b = addHabitRow(odd, "筋トレ")!;
  assert.ok(b.includes("|  | [ ] | [x] |"));
  assert.ok(b.includes("| 筋トレ |"));
});

import { setRoles } from "../../src/services/shared_doc";

test("役割を並べ直す（中身は残す、中身のある役割は消さない）", () => {
  const base = SHARED.replace("### 夫\n", "### 夫\n\n- 週末の家事\n");
  const a = setRoles(base, ["夫", "会社員"]);
  assert.ok(a);
  assert.ok(a.includes("### 夫\n\n- 週末の家事\n\n### 会社員\n\n## 月間テーマ"));
  assert.equal(setRoles(base, ["会社員"]), null);
  const b = setRoles(SHARED, ["トレーダー"]);
  assert.ok(b && b.includes("## 役割と重点タスク\n\n### トレーダー\n\n## 月間テーマ") && !b.includes("### 夫"));
  assert.ok(setRoles("# x\n", ["夫"])?.endsWith("## 役割と重点タスク\n\n### 夫\n"));
});
