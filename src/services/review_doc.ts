/** 振り返り・フィードバックの月ファイルを、週の節と小見出しに分ける純粋関数。 */

import { safeSectionBody } from "./goal_doc";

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
export function partTone(title: string): "mental" | "work" | "keep" | "problem" | "try" | "inventory" | "other" {
  const t = title.toLowerCase();
  if (t.includes("棚卸")) return "inventory";
  if (t.includes("mental") || t.includes("メンタル") || t.includes("気持ち")) return "mental";
  if (t.includes("keep")) return "keep";
  if (t.includes("problem")) return "problem";
  if (t.includes("try")) return "try";
  if (t.includes("取り組み") || t.includes("目標")) return "work";
  return "other";
}

/** 画面から書く週の振り返りの小見出し（Claude Code の1on1と同じ名前）。 */
export const WEEK_REVIEW_PARTS: Array<{ title: string; label: string; hint: string }> = [
  { title: "mental", label: "気持ち", hint: "今週の調子・気分" },
  { title: "取り組み事項", label: "やったこと", hint: "- 取り組んだこと・結果" },
  { title: "keep", label: "Keep", hint: "- 続けたいこと" },
  { title: "problem", label: "Problem", hint: "- うまくいかなかったこと" },
  { title: "try", label: "Try", hint: "- 来週ためすこと" },
  { title: "棚卸し", label: "棚卸し", hint: "- 続ける・止める・やめる目標、足す・外すタスク、新しい目標の候補" },
];

/** その ISO 週の節を探す（見出しに（2026-W51）を含む ## ）。 */
export function findWeekEntry(content: string, week: string): ReviewEntry | null {
  return parseReviewDoc(content).find((e) => e.week === week) ?? null;
}

/**
 * 週の節の小見出しを書き換える（無ければ節・小見出しを足す）。ほかの節・ほかの小見出し・前置きは残す。
 * 空の欄は、もともと無い小見出しなら足さない。
 */
export function upsertWeekReview(
  content: string,
  month: string,
  slotWeek: number,
  week: string,
  input: ReviewPart[]
): string {
  // 本文に「## 」「### 」があると、別の節・小見出しに分かれてしまう（#102）
  const parts = input.map((p) => ({ title: p.title, body: safeSectionBody(p.body, 3) }));
  const heading = `## ${slotWeek}週目の振り返り（${week}）`;
  const lines = (content || `# 週次振り返り ${month}\n`).replace(/\s+$/, "").split("\n");
  // 節の範囲（コードブロックの中の見出しは数えない）
  const h2: Array<{ at: number; week: string | null }> = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^##\s+/.test(line)) h2.push({ at: i, week: /(\d{4}-W\d{2})/.exec(line)?.[1] ?? null });
  });
  const hit = h2.findIndex((h) => h.week === week);
  if (hit < 0) {
    const body = parts.filter((p) => p.body.trim()).map((p) => `### ${p.title}\n${p.body.trim()}`);
    const block = ["", heading, "", ...body.flatMap((b) => [b, ""])];
    while (block[block.length - 1] === "") block.pop();
    // 週の順に並べる（前回の try は最後の節から読むため）
    const later = h2.find((h) => h.week !== null && h.week > week);
    if (later) {
      lines.splice(later.at, 0, ...block.slice(1), "");
    } else {
      lines.push(...block);
    }
    return `${lines.join("\n")}\n`;
  }
  const start = h2[hit].at;
  const end = hit + 1 < h2.length ? h2[hit + 1].at : lines.length;
  const section = lines.slice(start + 1, end);
  // 節の中の ### の位置
  const h3: Array<{ at: number; title: string }> = [];
  fence = false;
  section.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence ? /^###\s+(.+?)\s*$/.exec(line) : null;
    if (m) h3.push({ at: i, title: m[1] });
  });
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const out = [...section];
  const tail: string[] = [];
  // 後ろから置き換えると位置がずれない
  const found = parts.map((p) => ({ p, idx: h3.findIndex((h) => same(h.title, p.title)) }));
  found
    .filter((f) => f.idx >= 0)
    .sort((a, b) => b.idx - a.idx)
    .forEach(({ p, idx }) => {
      const from = h3[idx].at + 1;
      const to = idx + 1 < h3.length ? h3[idx + 1].at : out.length;
      const body = p.body.trim();
      out.splice(from, to - from, ...(body ? body.split("\n") : []), "");
    });
  found
    .filter((f) => f.idx < 0 && f.p.body.trim())
    .forEach(({ p }) => tail.push(`### ${p.title}`, ...p.body.trim().split("\n"), ""));
  while (out.length && out[out.length - 1].trim() === "") out.pop();
  const merged = [...out, ...(tail.length ? ["", ...tail] : [])];
  while (merged.length && merged[merged.length - 1].trim() === "") merged.pop();
  const rest = lines.slice(end);
  const result = [...lines.slice(0, start + 1), ...merged, ...(rest.length ? ["", ...rest] : [])];
  return `${result.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
}
