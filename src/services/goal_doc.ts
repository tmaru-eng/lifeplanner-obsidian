// 目標の md の本文を「## 見出し」ごとに読み書きする純粋関数（目標の編集画面用）。
// 書き込むときは、変えた見出しの中身だけを差し替える。ほかの行（frontmatter・別の見出し・空白）には触らない。

export type GoalSection = { title: string; body: string };

/** ## 見出しの行番号（frontmatter とコードブロックの中は除く）。 */
function headingLines(lines: string[]): number[] {
  const out: number[] = [];
  let i = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    i = end > 0 ? end + 1 : 0;
  }
  let fence: string | null = null;
  for (; i < lines.length; i += 1) {
    const m = /^\s*(```+|~~~+)/.exec(lines[i]);
    if (m) {
      if (fence === null) {
        fence = m[1][0];
      } else if (m[1][0] === fence) {
        fence = null;
      }
      continue;
    }
    if (fence === null && /^##\s+/.test(lines[i])) {
      out.push(i);
    }
  }
  return out;
}

/** 表示用に ## ごとの中身を読む（空の箇条書き「- 」だけなら空）。 */
export function readGoalSections(content: string): GoalSection[] {
  const lines = content.split("\n");
  const heads = headingLines(lines);
  return heads.map((at, k) => {
    const end = k + 1 < heads.length ? heads[k + 1] : lines.length;
    const body = lines.slice(at + 1, end).join("\n").trim();
    return { title: lines[at].replace(/^##\s+/, "").trim(), body: /^[-*]\s*$/.test(body) ? "" : body };
  });
}

/**
 * 本文に打った「# 」「## 」は見出しを壊すので「### 」にする（コードブロックの中は除く）。
 * level は守る見出しの深さ。3 なら「### 」までを「#### 」にする（小見出しで分ける振り返り用）。
 */
export function safeSectionBody(body: string, level: 2 | 3 = 2): string {
  const heading = new RegExp(`^#{1,${level}}(\\s)`);
  let fence: string | null = null;
  const out = body
    .split("\n")
    .map((line) => {
      const m = /^\s*(```+|~~~+)/.exec(line);
      if (m) {
        fence = fence === null ? m[1][0] : m[1][0] === fence ? null : fence;
        return line;
      }
      return fence === null ? line.replace(heading, `${"#".repeat(level + 1)}$1`) : line;
    });
  // 閉じていないコードブロックは閉じる（後ろの見出しがコードの中扱いになって消えるのを防ぐ）
  return fence === null ? out.join("\n") : [...out, fence === "`" ? "```" : "~~~"].join("\n");
}

/** 書き込むときと同じ形にそろえた本文（読み戻したときの値と比べるため）。 */
export function normalizeSectionBody(body: string): string {
  const t = safeSectionBody(body).trim();
  return /^[-*]\s*$/.test(t) ? "" : t;
}

/** n 番目（0から）の見出しの中身を読む。無ければ null。 */
export function readGoalSectionAt(content: string, index: number): GoalSection | null {
  return readGoalSections(content)[index] ?? null;
}

/**
 * n 番目（0から）の見出しの中身だけを body に差し替える。同じ名前の見出しがあっても位置で区別する。
 * 見出しの名前が変わっていたら（外で並べ替えられた等）null を返して書かない。
 */
export function replaceGoalSectionAt(content: string, index: number, title: string, body: string): string | null {
  const lines = content.split("\n");
  const heads = headingLines(lines);
  const at = heads[index];
  if (at === undefined || lines[at].replace(/^##\s+/, "").trim() !== title) {
    return null;
  }
  const text = safeSectionBody(body).replace(/\s+$/, "") || "- ";
  const isLast = index + 1 >= heads.length;
  const end = isLast ? lines.length : heads[index + 1];
  const next = [...lines.slice(0, at + 1), "", ...text.split("\n"), "", ...lines.slice(end)];
  let out = next.join("\n");
  if (isLast) {
    out = out.replace(/\n+$/, "\n");
  }
  return out;
}

/** 「# 名前」の行を新しい名前にする（無ければそのまま）。 */
export function renameHeading(content: string, name: string): string {
  return content.replace(/^(---\n[\s\S]*?\n---\n\s*)?#\s+[^\n]*/, (_m, fm: string | undefined) => `${fm ?? ""}# ${name}`);
}

const CANDIDATE_HEADING = "1〜2日で終わる単位のタスク";

/** 小目標の「1〜2日で終わる単位のタスク」に1行足す（節が無ければ末尾に作る）。ほかの行は触らない。 */
export function appendCandidate(content: string, text: string): string {
  const line = `- ${text.replace(/\r?\n/g, " ").trim()}`;
  const lines = content.split("\n");
  let fence = false;
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence) continue;
    if (start < 0 && /^##\s+(.+?)\s*$/.exec(lines[i])?.[1] === CANDIDATE_HEADING) {
      start = i;
    } else if (start >= 0 && /^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (start < 0) {
    const base = content.replace(/\s*$/, "");
    return `${base}\n\n## ${CANDIDATE_HEADING}\n\n${line}\n`;
  }
  let at = start + 1;
  for (let i = end - 1; i > start; i -= 1) {
    if (lines[i].trim()) {
      at = i + 1;
      break;
    }
  }
  // 空の「- 」だけの行は置き換える
  if (/^-\s*$/.test(lines[at - 1] ?? "")) {
    lines[at - 1] = line;
  } else {
    lines.splice(at, 0, line);
  }
  return lines.join("\n");
}
