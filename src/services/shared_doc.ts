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

/**
 * 「## 役割と重点タスク」の `### 役割` を並べ直す。残る役割の中身はそのまま。
 * 外す役割の下に中身があるときは消さずに null（md で直してもらう）。
 */
export function setRoles(content: string, roles: string[]): string | null {
  const wanted = [...new Set(roles.map((r) => r.replace(/\r?\n/g, " ").trim()).filter(Boolean))];
  const lines = content.split("\n");
  const start = lines.findIndex((l) => /^##\s+役割と重点タスク\s*$/.test(l));
  const block = (role: string, body: string[]) => [`### ${role}`, ...body];
  if (start < 0) {
    const out = wanted.flatMap((r) => block(r, []));
    return `${content.replace(/\s*$/, "")}\n\n## 役割と重点タスク\n\n${out.join("\n")}\n`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const head: string[] = [];
  const bodies = new Map<string, string[]>();
  let current: string | null = null;
  for (let i = start + 1; i < end; i += 1) {
    const m = /^###\s+(.+)$/.exec(lines[i]);
    if (m) {
      current = m[1].trim();
      if (!bodies.has(current)) bodies.set(current, []);
      continue;
    }
    if (current === null) head.push(lines[i]);
    else bodies.get(current)?.push(lines[i]);
  }
  for (const [role, body] of bodies) {
    if (!wanted.includes(role) && body.some((l) => l.trim() && !/^-\s*$/.test(l.trim()))) return null;
  }
  const trimEnd = (xs: string[]) => {
    const out = [...xs];
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out;
  };
  const section = [
    ...(trimEnd(head).length ? trimEnd(head) : [""]),
    ...wanted.flatMap((r) => [...block(r, trimEnd(bodies.get(r) ?? [])), ""]),
  ];
  if (wanted.length === 0) section.push("");
  return [...lines.slice(0, start + 1), ...section, ...lines.slice(end)].join("\n");
}
