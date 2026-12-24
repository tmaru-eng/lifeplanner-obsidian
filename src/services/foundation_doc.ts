// 土台（ミッション・価値観・Have/Do/Be）の md を、行の配列として読み書きする純粋関数。
// ミッションは箇条書き（1列）、価値観と Have/Do/Be は Markdown の表（2列）。
// 見出しより前（frontmatter と # 見出し）はそのまま残し、本文だけを書き直す。

export type FoundationKind = "Mission" | "Values" | "Have Do Be";

export interface FoundationColumn {
  label: string;
  type: "text" | "select";
  options?: string[];
  placeholder?: string;
}

export const FOUNDATION_COLUMNS: Record<FoundationKind, FoundationColumn[]> = {
  Mission: [{ label: "ミッション", type: "text", placeholder: "大事にしたい行動・考え方" }],
  Values: [
    { label: "価値観", type: "text", placeholder: "例：好奇心" },
    { label: "説明文", type: "text", placeholder: "どういう意味で大事か" },
  ],
  "Have Do Be": [
    // 空は Have（以前の画面は空の種別を Have と表示していた）
    { label: "種別", type: "select", options: ["Have", "Do", "Be"] },
    { label: "内容", type: "text", placeholder: "持ちたいもの・したいこと・ありたい姿" },
  ],
};

export const FOUNDATION_HEADINGS: Record<FoundationKind, string> = {
  Mission: "ミッション",
  Values: "価値観",
  "Have Do Be": "Have / Do / Be",
};

/** 本文の前（frontmatter と最初の # 見出しまで）と、本文に分ける。 */
function splitPreamble(content: string): { preamble: string; body: string } {
  let rest = content;
  let preamble = "";
  const fm = rest.match(/^---\n[\s\S]*?\n---\n?/);
  if (fm) {
    preamble += fm[0];
    rest = rest.slice(fm[0].length);
  }
  const heading = rest.match(/^\s*#\s+[^\n]*\n?/);
  if (heading) {
    preamble += heading[0];
    rest = rest.slice(heading[0].length);
  }
  return { preamble, body: rest };
}

function splitCells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "\\" && inner[i + 1] === "|") {
      cur += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim().replace(/<br\s*\/?>/gi, "\n"));
}

export function parseFoundation(content: string, kind: FoundationKind): string[][] {
  const { body } = splitPreamble(content);
  const lines = body.split("\n");
  if (kind === "Mission") {
    return lines
      .map((line) => line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1].trim()])
      .filter((row) => row[0].length > 0);
  }
  const width = FOUNDATION_COLUMNS[kind].length;
  const tableLines = lines.filter((line) => line.trim().startsWith("|"));
  // 1行目は見出し、2行目は区切り（| --- |）
  return tableLines
    .slice(2)
    .filter((line) => !/^\s*\|[\s:|-]+\|\s*$/.test(line))
    .map((line) => {
      // 画面に出さない列（自分で足した列）も後ろに付けておき、書き戻すときに残す（#99）
      const cells = splitCells(line);
      return Array.from({ length: Math.max(width, cells.length) }, (_, i) => cells[i] ?? "");
    })
    .filter((row) => row.some((cell) => cell.length > 0));
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>").trim();
}

export function serializeFoundation(content: string, kind: FoundationKind, rows: string[][]): string {
  const { preamble, body: before } = splitPreamble(content);
  const head =
    preamble.trim().length > 0 ? preamble.replace(/\s*$/, "\n") : `---\ntags:\n  - lifeplanner\n---\n\n# ${FOUNDATION_HEADINGS[kind]}\n`;
  const kept = rows.filter((row) => row.some((cell) => cell.trim().length > 0));
  let body: string;
  if (kind === "Mission") {
    body = kept.map((row) => `- ${row[0].replace(/\r?\n/g, " ").trim()}`).join("\n");
  } else {
    const cols = FOUNDATION_COLUMNS[kind];
    const oldHead = splitCells(before.split("\n").find((line) => line.trim().startsWith("|")) ?? "");
    const filled = (cells: string[]) => cells.reduce((n, cell, i) => (cell.trim() ? i + 1 : n), 0);
    const width = Math.max(cols.length, filled(oldHead), ...kept.map(filled));
    const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
    const labels = Array.from({ length: width }, (_, i) => cols[i]?.label ?? escapeCell(oldHead[i] ?? ""));
    body = [
      line(labels),
      line(labels.map(() => "---")),
      ...kept.map((row) => line(labels.map((_, i) => escapeCell(row[i] ?? "")))),
    ].join("\n");
  }
  return `${head}\n${body}\n`;
}

/** 画面の編集で消えてしまう書き込み（箇条書き・表以外の行）があるか。あれば md で直接編集させる。 */
export function hasUnparsedContent(content: string, kind: FoundationKind): boolean {
  const { body } = splitPreamble(content);
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .some((line) => (kind === "Mission" ? !/^(?:[-*]|\d+\.)\s+/.test(line) : !line.startsWith("|")));
}
