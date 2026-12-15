/** 振り返り・フィードバックの月ファイルを、週の節と小見出しに分ける純粋関数。 */

export interface ReviewPart {
  title: string;
  body: string;
}

export interface ReviewEntry {
  heading: string;
  week: string | null;
  intro: string;
  parts: ReviewPart[];
}

export function parseReviewDoc(content: string): ReviewEntry[] {
  const text = content.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const entries: ReviewEntry[] = [];
  let entry: ReviewEntry | null = null;
  let part: ReviewPart | null = null;
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h2 = !fence ? /^##\s+(.+?)\s*$/.exec(line) : null;
    const h3 = !fence ? /^###\s+(.+?)\s*$/.exec(line) : null;
    if (h2) {
      entry = { heading: h2[1], week: /(\d{4}-W\d{2})/.exec(h2[1])?.[1] ?? null, intro: "", parts: [] };
      entries.push(entry);
      part = null;
    } else if (h3 && entry) {
      part = { title: h3[1], body: "" };
      entry.parts.push(part);
    } else if (part) {
      part.body += `${line}\n`;
    } else if (entry) {
      entry.intro += `${line}\n`;
    }
  }
  for (const e of entries) {
    e.intro = e.intro.trim();
    e.parts.forEach((p) => (p.body = p.body.trim()));
  }
  return entries;
}

/** 小見出しの種類（色分け用）。 */
export function partTone(title: string): "mental" | "work" | "keep" | "problem" | "try" | "other" {
  const t = title.toLowerCase();
  if (t.includes("mental") || t.includes("メンタル") || t.includes("気持ち")) return "mental";
  if (t.includes("keep")) return "keep";
  if (t.includes("problem")) return "problem";
  if (t.includes("try")) return "try";
  if (t.includes("取り組み") || t.includes("目標")) return "work";
  return "other";
}
