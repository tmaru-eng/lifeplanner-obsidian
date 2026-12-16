/**
 * md の表を行単位で読み書きする純粋関数（約束・心に残った言葉など）。
 * 表は「見出し行に mustHave の列名がすべてあり、次の行が区切り」のもの。heading があればその節の中だけを探す。
 * セルの `|` は `\|`、改行は `<br>`（以前の画面と同じ）。行は raw（行そのもの）で探すので、ほかで行がずれても壊さない。
 */

export interface TableSpec {
  heading?: string;
  mustHave: string[];
  /** 作るときの見出し行 */
  columns: string[];
}

export interface TableRow {
  raw: string;
  cells: string[];
}

/** セルに分ける（エスケープしたまま）。両端の `|` は無くてもよい */
function split(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (/(?<!\\)\|$/.test(t)) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.trim());
}
export const unescapeCell = (v: string) => v.replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, "\n");
export const escapeCell = (v: string) => v.replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|").trim();
const join = (cells: string[]) => `| ${cells.join(" | ")} |`;

function sectionBounds(lines: string[], heading?: string): { start: number; end: number } | null {
  if (!heading) return { start: -1, end: lines.length };
  const start = lines.findIndex((l) => /^##\s+/.test(l) && l.replace(/^##\s+/, "").trim() === heading);
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

function tableRange(lines: string[], spec: TableSpec): { header: number; end: number } | null {
  const sec = sectionBounds(lines, spec.heading);
  if (!sec) return null;
  for (let i = sec.start + 1; i < sec.end; i += 1) {
    const l = lines[i];
    if (!l.trim().startsWith("|") || (lines[i - 1] ?? "").trim().startsWith("|")) continue;
    if (!spec.mustHave.every((name) => l.includes(name))) continue;
    if (!/^\|\s*:?-{3,}/.test((lines[i + 1] ?? "").trim())) continue;
    let end = i + 2;
    while (end < sec.end && lines[end].trim().startsWith("|")) end += 1;
    return { header: i, end };
  }
  return null;
}

export function readTableRows(content: string, spec: TableSpec): TableRow[] {
  const lines = content.split("\n");
  const range = tableRange(lines, spec);
  if (!range) return [];
  const out: TableRow[] = [];
  for (let i = range.header + 2; i < range.end; i += 1) {
    const cells = split(lines[i]).map(unescapeCell);
    if (cells.every((c) => !c.trim())) continue;
    out.push({ raw: lines[i], cells });
  }
  return out;
}

export function updateTableRow(content: string, spec: TableSpec, raw: string, cells: string[]): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines, spec);
  if (!range) return null;
  for (let i = range.header + 2; i < range.end; i += 1) {
    if (lines[i] !== raw) continue;
    // 渡した列だけ書き換え、後ろの列（出典・備考など）はそのまま残す
    const rest = split(lines[i]).slice(cells.length);
    lines[i] = join([...cells.map(escapeCell), ...rest]);
    return lines.join("\n");
  }
  return null;
}

export function removeTableRow(content: string, spec: TableSpec, raw: string): string | null {
  const lines = content.split("\n");
  const range = tableRange(lines, spec);
  if (!range) return null;
  for (let i = range.header + 2; i < range.end; i += 1) {
    if (lines[i] !== raw) continue;
    lines.splice(i, 1);
    return lines.join("\n");
  }
  return null;
}

export function addTableRow(content: string, spec: TableSpec, cells: string[]): string {
  const row = join(cells.map(escapeCell));
  const table = `${join(spec.columns)}\n${join(spec.columns.map(() => "---"))}\n${row}`;
  const lines = content.split("\n");
  const range = tableRange(lines, spec);
  if (range) {
    for (let i = range.header + 2; i < range.end; i += 1) {
      if (split(lines[i]).every((c) => !c)) {
        lines[i] = row;
        return lines.join("\n");
      }
    }
    lines.splice(range.end, 0, row);
    return lines.join("\n");
  }
  const base = content.replace(/\s*$/, "");
  if (spec.heading) {
    const sec = sectionBounds(lines, spec.heading);
    if (sec) {
      // 節はあるが表が無い：節の最後に表を置く
      let at = sec.end;
      while (at > sec.start + 1 && !lines[at - 1].trim()) at -= 1;
      lines.splice(at, 0, "", ...table.split("\n"));
      return lines.join("\n");
    }
    return `${base}${base ? "\n\n" : ""}## ${spec.heading}\n\n${table}\n`;
  }
  return `${base}${base ? "\n\n" : ""}${table}\n`;
}
