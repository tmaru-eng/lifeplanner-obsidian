/**
 * Inbox（`LifePlanner - Inbox.md`）を行単位で読み書きする純粋関数。
 * 形は以前の画面と同じ `- [ ] 内容 [ts:ミリ秒]`。ほかの行（メモ・見出し）は触らない。
 */

export interface InboxLine {
  /** md の行そのもの（消すときの目印） */
  raw: string;
  text: string;
  ts: number | null;
}

function meta(raw: string): { text: string; ts: number | null; dest: string | null } {
  let text = raw.trim();
  let ts: number | null = null;
  let dest: string | null = null;
  for (;;) {
    const m = /\s\[(ts|dest):([^\]]+)\]\s*$/.exec(text);
    if (!m) break;
    if (m[1] === "ts") ts = Number(m[2]) || null;
    else dest = m[2];
    text = text.slice(0, m.index).trim();
  }
  return { text, ts, dest };
}

/** まだ振り分けていない項目（`- [ ] …`、dest なし、中身あり） */
export function readInbox(content: string): InboxLine[] {
  const out: InboxLine[] = [];
  for (const raw of content.split("\n")) {
    const m = /^- \[ \] (.+)$/.exec(raw);
    if (!m) continue;
    const { text, ts, dest } = meta(m[1]);
    if (!text || (dest && dest !== "none")) continue;
    out.push({ raw, text, ts });
  }
  return out;
}

export function addInboxLine(content: string, text: string, now = Date.now()): string {
  const line = `- [ ] ${text.replace(/\r?\n/g, " ").trim()} [ts:${now}]`;
  if (!content.trim()) return `---\ntags:\n  - lifeplanner\n---\n\n# Inbox\n\n${line}\n`;
  const lines = content.split("\n");
  // 空の「- [ ] 」だけの行は置き換える
  const empty = lines.findIndex((l) => /^- \[ \]\s*$/.test(l));
  if (empty >= 0) {
    lines[empty] = line;
    return lines.join("\n");
  }
  let last = -1;
  lines.forEach((l, i) => {
    if (/^- \[.\] /.test(l)) last = i;
  });
  if (last < 0) return `${content.replace(/\s*$/, "")}\n\n${line}\n`;
  lines.splice(last + 1, 0, line);
  return lines.join("\n");
}

/** その行を消す（同じ行の最初の1つ）。見つからなければ null（ほかで変わった） */
export function removeInboxLine(content: string, raw: string): string | null {
  const lines = content.split("\n");
  const i = lines.indexOf(raw);
  if (i < 0) return null;
  lines.splice(i, 1);
  return lines.join("\n");
}

/** その行の文だけ直す（ts などの印は残す）。見つからなければ null */
export function renameInboxLine(content: string, raw: string, text: string): string | null {
  const next = text.replace(/\r?\n/g, " ").trim();
  if (!next) return null;
  const lines = content.split("\n");
  const i = lines.indexOf(raw);
  if (i < 0) return null;
  const m = /^- \[ \] (.+)$/.exec(raw);
  if (!m) return null;
  const tail = /(\s\[(?:ts|dest):[^\]]+\])+\s*$/.exec(m[1]);
  lines[i] = `- [ ] ${next}${tail ? tail[0].trimEnd() : ""}`;
  return lines.join("\n");
}
