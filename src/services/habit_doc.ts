/**
 * 習慣（ルーティン行動）の表を読み書きする純粋関数。
 * 週の md（`LifePlanner - Weekly - YYYY-MM-DD.md`）の `## ルーティン行動` の表：
 * `| 行動 | 月 | 火 | … | 日 |`、各マスは `[ ]` か `[x]`。以前の画面と同じ形。
 */

export const HABIT_DAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;
export type HabitDay = (typeof HABIT_DAYS)[number];

export interface Habit {
  title: string;
  checks: Partial<Record<HabitDay, boolean>>;
}

/** JS の getDay()（0=日）から曜日の字へ */
export function habitDayOf(date: Date): HabitDay {
  return (["日", "月", "火", "水", "木", "金", "土"] as const)[date.getDay()];
}

function splitRow(line: string): string[] {
  return line
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())
    .filter((_, i, arr) => i !== 0 && i !== arr.length - 1);
}

/** 表の行の範囲 [見出し行, 区切り行, 最後の行の次] */
function tableRange(lines: string[]): { header: number; end: number } | null {
  const start = lines.findIndex((l) => /^##\s+ルーティン行動\s*$/.test(l));
  if (start < 0) return null;
  let header = -1;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    if (lines[i].trim().startsWith("|")) {
      header = i;
      break;
    }
  }
  if (header < 0) return null;
  // 習慣の表か確かめる（1列目が「行動」で、曜日の列がある）
  const head = splitRow(lines[header]);
  if (head[0] !== "行動" || !head.some((c) => (HABIT_DAYS as readonly string[]).includes(c))) return null;
  let end = header + 1;
  while (end < lines.length && lines[end].trim().startsWith("|")) end += 1;
  return { header, end };
}

export function readHabits(content: string): Habit[] {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return [];
  const head = splitRow(lines[range.header]);
  const out: Habit[] = [];
  for (let i = range.header + 2; i < range.end; i += 1) {
    const cells = splitRow(lines[i]);
    const title = (cells[0] ?? "").replace(/\\\|/g, "|").trim();
    if (!title) continue;
    const checks: Habit["checks"] = {};
    head.forEach((name, col) => {
      if ((HABIT_DAYS as readonly string[]).includes(name)) {
        checks[name as HabitDay] = /\[[xX]\]/.test(cells[col] ?? "");
      }
    });
    out.push({ title, checks });
  }
  return out;
}

/** 1つのマスだけ書き換える。日曜の列が無ければ足す。習慣が無ければ null。 */
export function setHabitCheck(content: string, title: string, day: HabitDay, done: boolean): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return null;
  let head = splitRow(lines[range.header]);
  if (!head.includes(day)) {
    // 足りない曜日の列を最後に足す（以前の月〜土の表に日曜を足す）
    const join = (cells: string[]) => `| ${cells.join(" | ")} |`;
    lines[range.header] = join([...head, day]);
    lines[range.header + 1] = join([...splitRow(lines[range.header + 1]), "---"]);
    for (let i = range.header + 2; i < range.end; i += 1) {
      lines[i] = join([...splitRow(lines[i]), "[ ]"]);
    }
    head = [...head, day];
  }
  const col = head.indexOf(day);
  for (let i = range.header + 2; i < range.end; i += 1) {
    const cells = splitRow(lines[i]);
    if ((cells[0] ?? "").replace(/\\\|/g, "|").trim() !== title) continue;
    while (cells.length < head.length) cells.push("[ ]");
    cells[col] = done ? "[x]" : "[ ]";
    lines[i] = `| ${cells.join(" | ")} |`;
    return lines.join("\n");
  }
  // 表に無い習慣（共通の習慣から出したもの）は行を足す。空の行（|  | [ ] …）があれば置き換える
  const cells = head.map((_, c) => (c === 0 ? title.replace(/\|/g, "\\|") : c === col && done ? "[x]" : "[ ]"));
  const row = `| ${cells.join(" | ")} |`;
  const emptyAt = lines.findIndex((l, i) => i >= range.header + 2 && i < range.end && splitRow(l)[0] === "");
  if (emptyAt >= 0) lines[emptyAt] = row;
  else lines.splice(range.end, 0, row);
  return lines.join("\n");
}

/** 習慣の表が無い週の md に表を足す（以前の週間計画と同じ形）。 */
export function ensureHabitTable(content: string, titles: string[]): string {
  if (tableRange(content.split("\n"))) return content;
  const head = `| 行動 | ${HABIT_DAYS.join(" | ")} |\n| --- | ${HABIT_DAYS.map(() => "---").join(" | ")} |`;
  const rows = titles.map((t) => `| ${t.replace(/\|/g, "\\|")} | ${HABIT_DAYS.map(() => "[ ]").join(" | ")} |`).join("\n");
  const block = `## ルーティン行動\n\n${head}\n${rows}\n`;
  if (/^##\s+ルーティン行動\s*$/m.test(content)) {
    return content.replace(/^##\s+ルーティン行動\s*$/m, block.trimEnd());
  }
  return `${content.replace(/\s*$/, "")}\n\n${block}`;
}

function rowTitle(line: string): string {
  return (splitRow(line)[0] ?? "").replace(/\\\|/g, "|").trim();
}

/** 習慣を1つ足す（同じ名前があれば何もしない）。表が無ければ null。 */
export function addHabitRow(content: string, title: string): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return null;
  const name = title.trim();
  if (!name) return content;
  for (let i = range.header + 2; i < range.end; i += 1) if (rowTitle(lines[i]) === name) return content;
  const head = splitRow(lines[range.header]);
  const row = `| ${name.replace(/\|/g, "\\|")} | ${head.slice(1).map(() => "[ ]").join(" | ")} |`;
  // 名前もチェックも無い行だけ置き換える
  const emptyAt = lines.findIndex(
    (l, i) => i >= range.header + 2 && i < range.end && rowTitle(l) === "" && !/\[[xX]\]/.test(l)
  );
  if (emptyAt >= 0) lines[emptyAt] = row;
  else lines.splice(range.end, 0, row);
  return lines.join("\n");
}

/** 名前を変える（チェックは残す）。無ければ null。 */
export function renameHabitRow(content: string, before: string, after: string): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return null;
  const name = after.trim();
  // 同じ名前があると、チェックや削除がどちらの行か分からなくなるので変えない
  if (!name) return null;
  for (let i = range.header + 2; i < range.end; i += 1) if (rowTitle(lines[i]) === name) return null;
  for (let i = range.header + 2; i < range.end; i += 1) {
    if (rowTitle(lines[i]) !== before) continue;
    const cells = splitRow(lines[i]);
    cells[0] = after.trim().replace(/\|/g, "\\|");
    lines[i] = `| ${cells.join(" | ")} |`;
    return lines.join("\n");
  }
  return null;
}

/** 行を消す。無ければ null。 */
export function removeHabitRow(content: string, title: string): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return null;
  for (let i = range.header + 2; i < range.end; i += 1) {
    if (rowTitle(lines[i]) !== title) continue;
    lines.splice(i, 1);
    return lines.join("\n");
  }
  return null;
}

/** 以前の週間計画の画面で書いた振り返り・一言メモ（読むだけ）。中身のある小見出しだけ返す。 */
export interface OldWeekNote {
  section: string;
  label: string;
  items: string[];
}

const OLD_WEEK_SECTIONS = ["今週の振り返り", "日付ごとの一言メモ欄"];

export function readOldWeekNotes(content: string): OldWeekNote[] {
  const out: OldWeekNote[] = [];
  let section: string | null = null;
  let current: OldWeekNote | null = null;
  let fence: string | null = null;
  const flush = () => {
    if (current && current.items.length > 0) out.push(current);
    current = null;
  };
  for (const line of content.split("\n")) {
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (fence === null) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (fence !== null) continue;
    if (fence === null) {
      const h2 = line.match(/^ {0,3}##\s+(.+?)\s*$/);
      if (h2) {
        flush();
        section = OLD_WEEK_SECTIONS.includes(h2[1]) ? h2[1] : null;
        if (section) current = { section, label: "", items: [] };
        continue;
      }
      if (/^ {0,3}#\s/.test(line)) {
        flush();
        section = null;
        continue;
      }
      const h3 = section ? line.match(/^ {0,3}###\s+(.+?)\s*$/) : null;
      if (h3 && section) {
        flush();
        current = { section, label: h3[1], items: [] };
        continue;
      }
    }
    if (!section || !current) continue;
    const text = line.replace(/^\s*[-*]\s*(\[[ xX>]\]\s*)?/, "").trim();
    if (text) current.items.push(text);
  }
  flush();
  return out;
}
