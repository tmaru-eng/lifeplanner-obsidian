/**
 * 約束（`LifePlanner - Promise.md`）の表を行単位で読み書きする純粋関数。
 * 表：`| 処理 | 誰と | 何を？ |`。処理は `x` で済み（以前の画面と同じ）。セルの `|` は `\|`、改行は `<br>`。
 */

export interface PromiseRow {
  raw: string;
  done: boolean;
  who: string;
  what: string;
}

const HEADER = "| 処理 | 誰と | 何を？ |\n| --- | --- | --- |";

function cells(line: string): string[] {
  return line
    .trim()
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((c) => c.trim());
}

const unesc = (v: string) => v.replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, "\n");
const esc = (v: string) => v.replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|").trim();

/** 約束の表：見出し行に「誰と」「何を」があり、次の行が区切り */
function tableRange(lines: string[]): { header: number; end: number } | null {
  const header = lines.findIndex(
    (l, i) =>
      l.trim().startsWith("|") &&
      !(lines[i - 1] ?? "").trim().startsWith("|") &&
      l.includes("誰と") &&
      l.includes("何を") &&
      /^\|\s*:?-{3,}/.test((lines[i + 1] ?? "").trim())
  );
  if (header < 0) return null;
  let end = header + 2;
  while (end < lines.length && lines[end].trim().startsWith("|")) end += 1;
  return { header, end };
}

export function readPromises(content: string): PromiseRow[] {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return [];
  const out: PromiseRow[] = [];
  for (let i = range.header + 2; i < range.end; i += 1) {
    const [mark = "", who = "", what = ""] = cells(lines[i]);
    if (!who && !what) continue;
    out.push({ raw: lines[i], done: /x/i.test(mark), who: unesc(who), what: unesc(what) });
  }
  return out;
}

/** 済み／未にする。行が見つからなければ null（ほかで変わった） */
export function setPromiseDone(content: string, raw: string, done: boolean): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return null;
  for (let i = range.header + 2; i < range.end; i += 1) {
    if (lines[i] !== raw) continue;
    const c = cells(lines[i]);
    while (c.length < 3) c.push("");
    c[0] = done ? "x" : "";
    lines[i] = `| ${c.join(" | ")} |`;
    return lines.join("\n");
  }
  return null;
}

export function addPromiseRow(content: string, who: string, what: string): string {
  const row = `|  | ${esc(who)} | ${esc(what)} |`;
  if (!content.trim()) return `---\ntags:\n  - lifeplanner\n---\n\n# 約束\n\n${HEADER}\n${row}\n`;
  const lines = content.split("\n");
  const range = tableRange(lines);
  if (!range) return `${content.replace(/\s*$/, "")}\n\n${HEADER}\n${row}\n`;
  // 中身の無い行（|  |  |  |）は置き換える
  for (let i = range.header + 2; i < range.end; i += 1) {
    if (cells(lines[i]).every((c) => !c)) {
      lines[i] = row;
      return lines.join("\n");
    }
  }
  lines.splice(range.end, 0, row);
  return lines.join("\n");
}
