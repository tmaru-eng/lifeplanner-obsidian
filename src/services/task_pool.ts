/**
 * タスクのプール（かんばん）。目標の md の「## 1〜2日で終わる単位のタスク」と、
 * 目標なしの `<cycleDir>/タスク.md` の「## タスク」の箇条書きを、行の印で状態として読む。
 *   - 案        → プール（まだ決めていない）
 *   - [ ] 案    → やる（予定に入れた）
 *   - [/] 案    → 進行中
 *   - [x] 案    → 完了
 * 行は raw（行そのもの）で探すので、ほかで行がずれても別の行を書き換えない。ほかの行・節は触らない。
 */

export type TaskStatus = "pool" | "todo" | "doing" | "done";

export const GOAL_TASK_HEADING = "1〜2日で終わる単位のタスク";
export const FREE_TASK_HEADING = "タスク";

/** 表示候補とカードの絞り込みに同じ目標一覧を使う。最後の1件を消したら「すべて」に戻す。 */
export function selectBoardTasks<T extends { goal: { name: string; kind: string; week: string } | null }>(
  all: T[],
  saved: string,
  week: string
) {
  const goalNames = new Set(all.map((t) => t.goal?.name).filter((n): n is string => !!n));
  const filter = saved === "__week__" || saved === "__none__" || goalNames.has(saved) ? saved : "";
  const shown = all.filter((t) => {
    if (filter === "") return true;
    if (filter === "__week__") return t.goal?.kind === "小目標" && t.goal.week === week;
    if (filter === "__none__") return t.goal === null;
    return t.goal?.name === filter;
  });
  return { filter, shown, goalNames };
}

export interface PoolTask {
  raw: string;
  /** 読んだときの行番号（同じ行が2つあっても取り違えないため） */
  line: number;
  text: string;
  status: TaskStatus;
}

const LINE = /^(\s*)([-*])\s+(?:\[([ xX/>])\]\s+)?(.*)$/;

function markOf(status: TaskStatus): string {
  return status === "pool" ? "" : status === "todo" ? "[ ] " : status === "doing" ? "[/] " : "[x] ";
}

function statusOf(mark: string | undefined): TaskStatus {
  if (mark === undefined) return "pool";
  if (mark === "/") return "doing";
  if (mark === "x" || mark === "X") return "done";
  return "todo"; // " " と ">"
}

/** コードブロックの開閉（``` と ~~~ を区別し、閉じは同じ記号で同じ長さ以上） */
function fenceStep(line: string, open: string | null): string | null {
  const m = /^\s*(`{3,}|~{3,})/.exec(line);
  if (!m) return open;
  if (open === null) return m[1];
  return m[1][0] === open[0] && m[1].length >= open.length && /^\s*(`{3,}|~{3,})\s*$/.test(line) ? null : open;
}

function sectionRange(lines: string[], heading: string): { start: number; end: number } | null {
  let fence: string | null = null;
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const was = fence;
    fence = fenceStep(lines[i], fence);
    if (was !== null || fence !== null) continue;
    if (start < 0) {
      if (/^##\s+(.+?)\s*$/.exec(lines[i])?.[1] === heading) start = i;
    } else if (/^#{1,2}\s/.test(lines[i])) {
      return { start, end: i };
    }
  }
  return start < 0 ? null : { start, end: lines.length };
}

/** 節の中で、コードブロックの外にある行番号 */
function bodyLines(lines: string[], range: { start: number; end: number }): number[] {
  const out: number[] = [];
  let fence: string | null = null;
  for (let i = range.start + 1; i < range.end; i += 1) {
    const was = fence;
    fence = fenceStep(lines[i], fence);
    if (was === null && fence === null) out.push(i);
  }
  return out;
}

export function readPoolTasks(content: string, heading: string): PoolTask[] {
  const lines = content.split("\n");
  const range = sectionRange(lines, heading);
  if (!range) return [];
  const out: PoolTask[] = [];
  for (const i of bodyLines(lines, range)) {
    const m = LINE.exec(lines[i]);
    if (!m) continue;
    const text = m[4].trim();
    if (!text) continue;
    out.push({ raw: lines[i], line: i, text, status: statusOf(m[3]) });
  }
  return out;
}

/** 対象の行：行番号があれば、その行が読んだときと同じときだけ（ずれていたら書かない）。行番号が無ければ、同じ行が1つだけのときだけ。 */
export type TaskRef = { raw: string; line?: number };

function editLine(content: string, heading: string, ref: TaskRef | string, fn: (line: string, m: RegExpExecArray) => string | null): string | null {
  const { raw, line } = typeof ref === "string" ? { raw: ref, line: undefined } : ref;
  const lines = content.split("\n");
  const range = sectionRange(lines, heading);
  if (!range) return null;
  const body = bodyLines(lines, range);
  let i = -1;
  if (line !== undefined) {
    if (!body.includes(line) || lines[line] !== raw) return null;
    i = line;
  } else {
    const hits = body.filter((k) => lines[k] === raw);
    if (hits.length !== 1) return null;
    i = hits[0];
  }
  const m = LINE.exec(lines[i]);
  if (!m) return null;
  const next = fn(lines[i], m);
  if (next === null) lines.splice(i, 1);
  else lines[i] = next;
  return lines.join("\n");
}

export function setPoolTaskStatus(content: string, heading: string, ref: TaskRef | string, status: TaskStatus): string | null {
  return editLine(content, heading, ref, (_l, m) => `${m[1]}${m[2]} ${markOf(status)}${m[4].trim()}`);
}

export function renamePoolTask(content: string, heading: string, ref: TaskRef | string, text: string): string | null {
  const t = text.replace(/\r?\n/g, " ").trim();
  if (!t) return null;
  return editLine(content, heading, ref, (_l, m) => `${m[1]}${m[2]} ${markOf(statusOf(m[3]))}${t}`);
}

export function removePoolTask(content: string, heading: string, ref: TaskRef | string): string | null {
  return editLine(content, heading, ref, () => null);
}

/** 節の最後に1行足す（節が無ければ末尾に作る。空の「- 」だけの行は置き換える）。 */
export function addPoolTask(content: string, heading: string, text: string, status: TaskStatus = "pool"): string {
  const line = `- ${markOf(status)}${text.replace(/\r?\n/g, " ").trim()}`;
  const lines = content.split("\n");
  const range = sectionRange(lines, heading);
  if (!range) {
    const base = content.replace(/\s*$/, "");
    return `${base}${base ? "\n\n" : ""}## ${heading}\n\n${line}\n`;
  }
  let at = range.start + 1;
  for (let i = range.end - 1; i > range.start; i -= 1) {
    if (lines[i].trim()) {
      at = i + 1;
      break;
    }
  }
  if (/^\s*[-*]\s*$/.test(lines[at - 1] ?? "")) {
    lines[at - 1] = line;
  } else if (at === range.start + 1) {
    lines.splice(at, 0, "", line);
  } else {
    lines.splice(at, 0, line);
  }
  return lines.join("\n");
}

/** 日次の「案（[[目標]]）」を、本文と目標に分ける */
export function splitDailyTask(text: string): { text: string; goal: string } {
  const m = /^(.*?)\s*[（(]\s*\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]\s*[）)]\s*$/.exec(text.trim());
  return m ? { text: m[1].trim(), goal: m[2].trim() } : { text: text.trim(), goal: "" };
}
