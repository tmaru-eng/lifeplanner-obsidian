/**
 * 週間共有（`LifePlanner - Weekly Shared.md`）の「## 月間テーマ」を行単位で書く純粋関数。
 * 形は以前の画面と同じ `- YYYY-MM: テーマ`。
 */
export function setMonthTheme(content: string, month: string, theme: string): string {
  const text = theme.replace(/\r?\n/g, " ").trim();
  const line = `- ${month}: ${text}`;
  const lines = content.split("\n");
  const start = lines.findIndex((l) => /^##\s+月間テーマ\s*$/.test(l));
  if (start < 0) return `${content.replace(/\s*$/, "")}\n\n## 月間テーマ\n\n${line}\n`;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  for (let i = start + 1; i < end; i += 1) {
    const m = /^-\s*(\d{4}-\d{2})\s*:/.exec(lines[i]);
    if (m && m[1] === month) {
      lines[i] = line;
      return lines.join("\n");
    }
  }
  // 空の「- 」は置き換え、無ければ節の最後の項目の次へ
  for (let i = start + 1; i < end; i += 1) {
    if (/^-\s*$/.test(lines[i])) {
      lines[i] = line;
      return lines.join("\n");
    }
  }
  let at = start + 1;
  for (let i = end - 1; i > start; i -= 1) {
    if (lines[i].trim()) {
      at = i + 1;
      break;
    }
  }
  if (at === start + 1) {
    lines.splice(at, 0, "", line);
  } else {
    lines.splice(at, 0, line);
  }
  return lines.join("\n");
}
