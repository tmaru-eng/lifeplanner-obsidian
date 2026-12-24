import { safeSectionBody } from "./goal_doc";
import { GOAL_TASK_HEADING, readPoolTasks } from "./task_pool";
// サイクルタブの純粋関数（Obsidian に依存しない。tests/cycle_logic.test.ts で検証）

export type CycleTask = {
  line: number;
  done: boolean;
  /** 夜のリスケで翌日へ移した行（`- [>]`）。数えるが完了ではない。 */
  moved: boolean;
  text: string;
  section: "today" | "carried" | "other";
  links: string[];
};

export const GOAL_KINDS = [
  "人生目標",
  "長期目標",
  "中期目標",
  "年間目標",
  "四半期目標",
  "月間目標",
  "小目標",
] as const;

// 目標はふつう全部「進行中」。今週なにをやるかは小目標（week）で決める。「候補」は 2026-12-16 にやめた
export const GOAL_STATUSES = ["進行中", "保留", "完了", "見送り"] as const;

export function kindLevel(kind: string | undefined): number {
  const index = GOAL_KINDS.indexOf((kind ?? "") as (typeof GOAL_KINDS)[number]);
  return index < 0 ? GOAL_KINDS.length : index;
}

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) {
    return null;
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

/** ISO 8601 の週（例: 2026-W51）。`date +%G-W%V` と同じ。 */
export function isoWeek(date: Date): string {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** その日を含む週の月曜。 */
export function weekMonday(date: Date): Date {
  const day = date.getDay() || 7;
  return addDays(date, 1 - day);
}

export function weekDays(date: Date): Date[] {
  const monday = weekMonday(date);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** ISO 週の文字列から、その週の月曜。 */
export function mondayOfIsoWeek(week: string): Date | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(week.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const num = Number(match[2]);
  const jan4 = new Date(year, 0, 4);
  return addDays(weekMonday(jan4), (num - 1) * 7);
}

export function shiftIsoWeek(week: string, delta: number): string {
  const monday = mondayOfIsoWeek(week);
  return monday ? isoWeek(addDays(monday, delta * 7)) : week;
}

/** 週の木曜（ISO 週の帰属を決める日）。 */
export function weekThursday(date: Date): Date {
  return addDays(weekMonday(date), 3);
}

/**
 * 振り返りを書く月と何週目か。週の木曜が属する月に入れ、その月の何番目の木曜かで数える。
 * 月をまたぐ週も1つの月にだけ属する（例：2026-W53 は 2026-12 の5週目）。
 */
export function reviewSlot(date: Date): { month: string; week: number } {
  const thursday = weekThursday(date);
  return { month: monthKey(thursday), week: Math.floor((thursday.getDate() - 1) / 7) + 1 };
}

export function weekOfMonth(date: Date): number {
  return reviewSlot(date).week;
}

export function monthKey(date: Date): string {
  return toDateKey(date).slice(0, 7);
}

export function shiftMonth(key: string, delta: number): string {
  const [y, m] = key.split("-").map(Number);
  const date = new Date(y, m - 1 + delta, 1);
  return monthKey(date);
}

/** 数える行：字下げなし、状態は空白・x・X・>。 */
const BOX = /^()- \[( |x|X|>)\] (.*)$/;
const LINK = /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;

/** リンク先をファイル名だけにする（`[[目標/キャリア]]` `[[キャリア.md]]` も `キャリア` として扱う）。目標は1つのフォルダに置くので名前で決まる */
export function linkName(raw: string): string {
  const last = raw.trim().split("/").pop() ?? "";
  return last.replace(/\.md$/i, "").trim();
}

export function extractLinks(text: string): string[] {
  const links: string[] = [];
  for (const match of text.matchAll(LINK)) {
    links.push(linkName(match[1]));
  }
  return links;
}

/** 数える節の見出し（完全一致。`## 今日の感想` などは数えない） */
const SECTION_HEADING: Record<string, CycleTask["section"]> = { 今日のタスク: "today", 持ち越し: "carried" };

function sectionOf(raw: string): CycleTask["section"] | null {
  const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(raw);
  if (!heading) return null;
  // `## 今日のタスク` `## 持ち越し` の直下だけ。ほかの見出し（### も）で数える範囲を抜ける
  return heading[1] === "##" ? SECTION_HEADING[heading[2]] ?? "other" : "other";
}

/** 各行がコードブロック（囲いの行も含む）の中か。閉じは同じ記号で同じ長さ以上、後ろは空白だけ。 */
export function fencedLines(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((raw) => {
    if (fence === null) {
      const open = /^\s{0,3}(`{3,}|~{3,})/.exec(raw);
      if (open) fence = open[1];
      return open !== null;
    }
    const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(raw);
    if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
    return true;
  });
}

export function parseTasks(content: string): CycleTask[] {
  const tasks: CycleTask[] = [];
  let section: CycleTask["section"] = "other";
  const lines = content.split("\n");
  const fenced = fencedLines(lines);
  lines.forEach((raw, line) => {
    // コードブロックの中は数えない
    if (fenced[line]) return;
    const next = sectionOf(raw);
    if (next !== null) {
      section = next;
      return;
    }
    const match = BOX.exec(raw);
    if (!match || section === "other") {
      return;
    }
    const text = match[3].trim();
    const state = match[2];
    tasks.push({
      line,
      done: state === "x" || state === "X",
      moved: state === ">",
      text,
      section,
      links: extractLinks(text),
    });
  });
  return tasks;
}

/** 指定行のチェックを切り替える。行の中身が想定と違えば null（他から書き換えられた）。 */
export function toggleTaskLine(
  content: string,
  line: number,
  expectedText: string,
  done: boolean
): string | null {
  const lines = content.split("\n");
  const index = findTaskLine(lines, line, expectedText);
  if (index < 0) {
    return null;
  }
  lines[index] = `- [${done ? "x" : " "}] ${expectedText}`;
  return lines.join("\n");
}

/**
 * 書き換える行を探す。数える節の中のタスクだけが対象。
 * 行がずれていたら同じ文の行を探し、ちょうど1つのときだけ使う（2つ以上なら書かない）。
 */
function findTaskLine(lines: string[], line: number, expectedText: string): number {
  const tasks = parseTasks(lines.join("\n"));
  const at = tasks.find((t) => t.line === line);
  if (at && at.text === expectedText) {
    return line;
  }
  const same = tasks.filter((t) => t.text === expectedText);
  return same.length === 1 ? same[0].line : -1;
}

/** 書き換える行が今も見つかるか（-1 なら見つからない・同じ文が2つ以上） */
export function taskLineIndex(content: string, line: number, expectedText: string): number {
  return findTaskLine(content.split("\n"), line, expectedText);
}

/** タスク行を消す。見つからなければ null。 */
export function removeTaskLine(content: string, line: number, expectedText: string): string | null {
  const lines = content.split("\n");
  const index = findTaskLine(lines, line, expectedText);
  if (index < 0) {
    return null;
  }
  lines.splice(index, 1);
  return lines.join("\n");
}

/** タスク行を「翌日へ移した」（`- [>]`）にする。 */
export function markMovedLine(content: string, line: number, expectedText: string): string | null {
  const lines = content.split("\n");
  const index = findTaskLine(lines, line, expectedText);
  // 済み・移動済みに変わっていたら書かない（完了の記録を消さない）
  if (index < 0 || !/^- \[ \] /.test(lines[index])) {
    return null;
  }
  lines[index] = `- [>] ${expectedText}`;
  return lines.join("\n");
}

/** 「明日へ」（`- [>]`）を取り消して `- [ ]` に戻す。`[>]` でなければ null。 */
export function unmarkMovedLine(content: string, line: number, expectedText: string): string | null {
  const lines = content.split("\n");
  const index = findTaskLine(lines, line, expectedText);
  if (index < 0 || !/^- \[>\] /.test(lines[index])) {
    return null;
  }
  lines[index] = `- [ ] ${expectedText}`;
  return lines.join("\n");
}

/**
 * 「明日へ」を取り消すとき、翌日の `## 持ち越し` に足した行を外す。
 * - removed：まだ済んでいない行を1つ外した
 * - absent：持ち越しに無い（手で消した・足していない）。何もしない
 * - blocked：翌日の側で済み・明日へにしてある、または同じ文が2つ以上。触らない
 */
export function removeCarriedTask(
  content: string,
  text: string
): { content: string; result: "removed" | "absent" | "blocked" } {
  const same = parseTasks(content).filter((t) => t.section === "carried" && t.text === text.trim());
  if (same.length === 0) return { content, result: "absent" };
  if (same.length > 1 || same[0].done || same[0].moved) return { content, result: "blocked" };
  const lines = content.split("\n");
  lines.splice(same[0].line, 1);
  return { content: lines.join("\n"), result: "removed" };
}

/** 小目標の本文「1〜2日で終わる単位のタスク」の箇条書きを候補として取り出す。 */
export function extractCandidates(content: string): string[] {
  // 完了（[x]）にしたものは出さない。印の意味は task_pool.ts
  return readPoolTasks(content, GOAL_TASK_HEADING)
    .filter((t) => t.status !== "done")
    .map((t) => t.text);
}

/** 週の集計。同じ本文のタスクは1件と数え、どれかが完了なら完了。明日へ送った行は数えない。 */
export function uniqueStats(tasks: CycleTask[]): DayStats {
  const byText = new Map<string, boolean>();
  // 明日へ送ったもの（[>]）は送り先の日で数える
  tasks.filter((task) => !task.moved).forEach((task) => {
    byText.set(task.text, (byText.get(task.text) ?? false) || task.done);
  });
  const planned = byText.size;
  const done = Array.from(byText.values()).filter(Boolean).length;
  return { planned, done, rate: planned > 0 ? Math.round((done / planned) * 100) : null };
}

/** 文からリンクの飾りを外す（`（[[小目標]]）` は消し、`[[名前|別名]]` は別名にする） */
export function plainTaskText(text: string): string {
  return text
    .replace(/[（(]\s*\[\[[^\]]+\]\]\s*[）)]/g, "")
    .replace(/\[\[([^\]|#]+)(?:[#|]([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => alias || linkName(target))
    .trim();
}

/** 小目標そのものを日に割り振るときの行の文（`小目標名（[[小目標名]]）`） */
export function goalDayText(name: string): string {
  return `${name}（[[${name}]]）`;
}

/** 小目標そのものの行か（文が小目標名だけで、その小目標へのリンクがある） */
export function isGoalDayTask(task: CycleTask, name: string): boolean {
  return task.section !== "other" && task.links.includes(name) && plainTaskText(task.text) === name;
}

export type GoalDayState = "none" | "open" | "done" | "moved";

/** その日の小目標の行の状態（済み＞予定＞明日へ回した＞なし） */
export function goalDayState(tasks: CycleTask[], name: string): GoalDayState {
  const mine = tasks.filter((t) => isGoalDayTask(t, name));
  if (mine.some((t) => t.done)) return "done";
  if (mine.some((t) => !t.moved)) return "open";
  if (mine.length > 0) return "moved";
  return "none";
}

/** 小目標の行のうち、まだ済んでいない（明日へでもない）ものを1つ消す。無ければ null（済みは消さない） */
export function removeOpenGoalLine(content: string, name: string): string | null {
  const target = parseTasks(content).find((t) => isGoalDayTask(t, name) && !t.done && !t.moved);
  if (!target) return null;
  const lines = content.split("\n");
  lines.splice(target.line, 1);
  return lines.join("\n");
}

/** 小目標の済んでいない行を全部消す（完了・見送りにした小目標の、先の日の割り振り）。無ければ null */
export function removeOpenGoalLines(content: string, name: string): string | null {
  let out: string | null = null;
  for (let next = removeOpenGoalLine(content, name); next !== null; next = removeOpenGoalLine(next, name)) out = next;
  return out;
}

/** 小目標の済んでいない行を済みにする。無ければ null */
export function checkOpenGoalLines(content: string, name: string): string | null {
  const targets = parseTasks(content).filter((t) => isGoalDayTask(t, name) && !t.done && !t.moved);
  if (targets.length === 0) return null;
  const lines = content.split("\n");
  targets.forEach((t) => {
    lines[t.line] = `- [x] ${t.text}`;
  });
  return lines.join("\n");
}

/**
 * 目標の改名に日次を合わせる：リンク（`[[目標/旧名]]` も）と、小目標そのものの行の文を新しい名前にする。
 * Obsidian が先にリンクだけ直していることもあるので、文は新旧どちらのリンクでも直す。変わらなければ同じ文字列を返す。
 */
export function renameGoalInDaily(content: string, oldName: string, name: string): string {
  const own = new Map(
    parseTasks(content)
      .filter((t) => plainTaskText(t.text) === oldName && (t.links.includes(oldName) || t.links.includes(name)))
      .map((t) => [t.line, t.text] as const)
  );
  const escaped = oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const link = new RegExp(`\\[\\[((?:[^\\]|#]*/)?)${escaped}(?=(?:\\.md)?[\\]|#])`, "g");
  return content
    .split("\n")
    .map((raw, i) =>
      own.has(i)
        ? raw.replace(/^(- \[.\] ).*$/, (_m, mark: string) => `${mark}${goalDayText(name)}`)
        : raw.replace(link, (_m, dir: string) => `[[${dir}${name}`)
    )
    .join("\n");
}

/** 同じ文のまだ済んでいないタスク（明日へ送ったもの・済みは除く）が今日のタスク・持ち越しにあるか */
export function hasOpenTask(content: string, text: string): boolean {
  return parseTasks(content).some((t) => !t.moved && !t.done && t.text === text.trim());
}

/** `## 今日のタスク` の末尾にタスクを足す。見出しが無ければ作る。 */
export function appendTodayTask(content: string, text: string): string {
  return appendSectionTask(content, "今日のタスク", text);
}

/**
 * `## 持ち越し` にタスクを足す（「明日へ」の行き先）。
 * 同じ文が今日のタスク・持ち越しにもうあれば足さない（やり直しても増えない）。
 */
export function appendCarriedTask(content: string, text: string): string {
  if (parseTasks(content).some((t) => t.text === text.trim())) return content;
  return appendSectionTask(content, "持ち越し", text);
}

function appendSectionTask(content: string, title: string, text: string): string {
  const entry = `- [ ] ${text.trim()}`;
  const lines = content.split("\n");
  const fenced = fencedLines(lines);
  const start = lines.findIndex((raw, i) => !fenced[i] && new RegExp(`^##\\s+${title}\\s*$`).test(raw));
  if (start < 0) {
    const body = content.replace(/\s*$/, "");
    return `${body}\n\n## ${title}\n\n${entry}\n`;
  }
  // 節の直下の終わり：次の見出し（### も。コードブロックの中は除く）
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (!fenced[i] && /^#{1,6}\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  let insertAt = start + 1;
  for (let i = start + 1; i < end; i += 1) {
    if (lines[i].trim() !== "") {
      insertAt = i + 1;
    }
  }
  if (insertAt === start + 1) {
    lines.splice(insertAt, 0, "", entry);
  } else {
    lines.splice(insertAt, 0, entry);
  }
  return lines.join("\n");
}

export function readSection(content: string, title: string): string {
  const lines = content.split("\n");
  const start = lines.findIndex((raw) => new RegExp(`^##\\s+${title}`).test(raw));
  if (start < 0) {
    return "";
  }
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      break;
    }
    out.push(lines[i]);
  }
  return out.join("\n").trim();
}

/**
 * `## title` の中身を body で置き換える（無ければ末尾に節を足す）。次の `##` 以降は触らない。
 * 範囲は readSection と同じ。本文の「# 」「## 」は節を壊すので「### 」にして書く（#102）。
 */
export function writeSection(content: string, title: string, body: string): string {
  const text = safeSectionBody(body.replace(/\r\n/g, "\n")).trim();
  const lines = content.split("\n");
  const start = lines.findIndex((raw) => new RegExp(`^##\\s+${title}\\s*$`).test(raw));
  if (start < 0) {
    return `${content.replace(/\s*$/, "")}\n\n## ${title}\n\n${text ? `${text}\n` : ""}`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const middle = text ? ["", ...text.split("\n"), ""] : [""];
  return [...lines.slice(0, start + 1), ...middle, ...lines.slice(end)].join("\n");
}

export function dailyTemplate(dateKey: string): string {
  return [
    "---",
    "tags:",
    "  - lifecycle/daily",
    `date: ${dateKey}`,
    "planned: 0",
    "done: 0",
    "carried: 0",
    "mode: 通常",
    "---",
    `# ${dateKey}`,
    "",
    "## 今日のタスク",
    "",
    "## 持ち越し",
    "",
    "## ひとこと",
    "",
  ].join("\n");
}

export function goalTemplate(): string {
  return ["", "## 終わったと言える状態", "", "- ", "", "## 1〜2日で終わる単位のタスク", "", "- ", ""].join(
    "\n"
  );
}

export type DayStats = { planned: number; done: number; rate: number | null };

/** 日の集計。明日へ送ったもの（[>]）は翌日の予定なので数えない（2026-12-17 本人の希望） */
export function dayStats(tasks: CycleTask[]): DayStats {
  tasks = tasks.filter((task) => !task.moved);
  const planned = tasks.length;
  const done = tasks.filter((task) => task.done).length;
  return { planned, done, rate: planned > 0 ? Math.round((done / planned) * 100) : null };
}

export type RateTone = "good" | "mid" | "low" | "none";

export function rateTone(rate: number | null): RateTone {
  if (rate === null) {
    return "none";
  }
  if (rate >= 80) {
    return "good";
  }
  if (rate >= 40) {
    return "mid";
  }
  return "low";
}

/** `"[[親]]"` / `[[親]]` / `親` を名前にする。 */
export function linkTarget(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const match = /\[\[([^\]|#]+)/.exec(value);
  return match ? linkName(match[1]) : value.trim();
}

/** ファイル名に使えない文字を除く。先頭の「.」も外す（Obsidian は「.」で始まるファイルを一覧に出さない。#106）。 */
export function safeFileName(name: string): string {
  return name.normalize("NFC").replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim();
}

/**
 * iCloud の衝突コピー（「名前 2.md」など）。
 * siblings（同じフォルダの名前）を渡すと、元の「名前」があるときだけ衝突コピーと見なす。
 * 目標は「体重 65」のように数字で終わる名前を付けるので、必ず渡す（#82）。
 */
export function isConflictCopy(basename: string, siblings?: Set<string>): boolean {
  const match = /^(.*\S) \d+$/.exec(basename);
  return match !== null && (siblings === undefined || siblings.has(match[1]));
}

/** 目標のファイル名の上限。iPhone・Mac は255バイトまでなので、「.md」や衝突コピーの番号の分を空けておく（#85） */
const MAX_NAME_BYTES = 200;
const nameBytes = (name: string) => new TextEncoder().encode(name).length;

export function isNameTooLong(name: string): boolean {
  return nameBytes(name) > MAX_NAME_BYTES;
}

/** 長い文を、目標のファイル名に使える長さに切る（切ったときは末尾に「…」） */
export function clipFileName(text: string): string {
  const name = safeFileName(text);
  if (!isNameTooLong(name)) return name;
  let out = "";
  for (const ch of name) {
    if (nameBytes(`${out}${ch}…`) > MAX_NAME_BYTES) break;
    out += ch;
  }
  return `${out.trim()}…`;
}

export function daysUntil(due: string | undefined, today: Date): number | null {
  if (!due) {
    return null;
  }
  const date = parseDateKey(String(due));
  if (!date) {
    return null;
  }
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((date.getTime() - base.getTime()) / 86400000);
}
