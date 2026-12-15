/**
 * 演習（価値観の洗い出しなど）の md を読み書きする純粋関数。
 * ファイルは `LifePlanner - Exercises.md`。`## 演習名` ごとに、
 * 質問型は `- 質問: 答え`、リスト型は `- 項目` で書く（以前の画面と同じ形）。
 */

export type ExerciseDef =
  | { kind: "questions"; title: string; lead: string; questions: string[] }
  | { kind: "list"; title: string; lead: string };

export const EXERCISES: ExerciseDef[] = [
  {
    kind: "questions",
    title: "価値観分析",
    lead: "答えから「大切にしていること」が見えてきます。全部でなくて大丈夫",
    questions: [
      "あなたはなぜ今の会社(学校)に入りましたか？",
      "あなたはなぜ今の趣味を始めたのですか？",
      "あなたはなぜこの場所に住んでるのですか？",
      "これまでに会った人で、ぜひもう一度会いたいと思う人は？",
      "あなたが一番好きな言葉は？",
      "あなたがこれまでに読んだ一番好きな本は？",
      "これまでの仕事で一番充実していたことは？いつ？どんな仕事？なぜ？",
      "家族との思い出で一番楽しかったことは？いつ？どんな内容？なぜ？",
      "人と接する上で何が一番大切ですか？",
      "失うと気力がなくなるものはなんですか？",
      "今後の人生において最も身につけたい才能や能力は何ですか？",
      "あなたがこれまで最もわくわくしたことはどのようなことでしたか？",
      "あなたが心のそこから「リラックス」できる時間はどのような時ですか？",
      "あなたの理想とする人は、何をもっとも大事にしているのでしょうか？",
      "人生の中で学ぶことの多かった失敗、挫折体験は何ですか？",
      "仕事とプライベートで共通して言える指針は何ですか？",
      "あなたの人生の中で、充実感の高かった成功体験はなんでしたか？",
      "毎日の生活で気をつけていることは何ですか？",
      "私生活で最も価値があると考える行動は何ですか？",
      "今、十分な時間があれば誰と何をしたいですか？",
      "これからの人生で一番実現したいことは何ですか？",
      "あなたの理想とする人生はどのようなことをして成し遂げた人ですか？",
      "あなたの人生の中で大きな影響を受けた人はどんな点が最も優れていましたか？",
    ],
  },
  { kind: "list", title: "余命1年リスト", lead: "「余命1年」だったら何をしたい？" },
  { kind: "list", title: "あと100年人生リスト", lead: "健康体であと100年生きられるとしたら何をしたい？" },
  { kind: "list", title: "死ぬまでにやりたいこと", lead: "何をしたい？" },
  {
    kind: "questions",
    title: "立場を変えて考える",
    lead: "大切な人の目から自分を見る",
    questions: [
      "誰の立場で考えますか？",
      "その人はあなたに対して何を望んでますか？何をいやだと思ってますか？",
      "望まれていることを実現するにはどうしたら良いですか？",
    ],
  },
  { kind: "questions", title: "憧れの人物", lead: "惹かれる理由に価値観が出ます", questions: ["誰の？どんなところ？"] },
  {
    kind: "questions",
    title: "20年後の自分へインタビュー",
    lead: "うまくいった20年後の自分に聞く",
    questions: [
      "誰と一緒でしたか？",
      "どのような車に乗り、どんな身なりでしたか？",
      "今現在どんな仕事をしているようでしたか？",
      "どんな所に住んでいそうでしたか？",
      "あなたが今一番大切なものは何ですか？",
      "あなたがそのような成功を収めたのはどうしてでしょうか？",
      "そのように運にも恵まれるには、あなたが何をしてきたからですか？",
      "今思えば何が転機でしたか？そこでどんな判断をしたのですか？",
      "今、何をしているときが一番楽しいですか？",
      "あなたを一番支えてくれた人は誰でしたか？",
    ],
  },
];

/** `## 見出し` ごとの本文。見出しの前は "" に入れる。 */
export function readExerciseSections(content: string): Map<string, string> {
  const map = new Map<string, string>();
  const body = content.replace(/^---\n[\s\S]*?\n---\n?/, "");
  let current = "";
  let lines: string[] = [];
  const flush = () => map.set(current, (map.get(current) ? map.get(current) + "\n" : "") + lines.join("\n"));
  let fence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = fence ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      flush();
      current = m[1];
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return map;
}

/** 質問型の答え。知らない行は extra に残す。 */
export function parseAnswers(body: string, questions: string[]): { answers: Map<string, string>; extra: string[] } {
  const answers = new Map<string, string>();
  const extra: string[] = [];
  const known = new Set(questions);
  for (const raw of outsideFences(body)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const m = /^-\s*(.*)$/.exec(line);
    if (m) {
      const text = m[1];
      const q = questions.find((item) => text.startsWith(item + ":") || text.startsWith(item + "："));
      if (q && !answers.has(q)) {
        answers.set(q, unescapeLine(text.slice(q.length + 1).trim()));
        continue;
      }
      if (text.trim() === "") continue;
      if (known.has(text.trim())) continue;
    }
    extra.push(line);
  }
  return { answers, extra };
}

/** コードブロックの中の行を除く。 */
function outsideFences(body: string): string[] {
  let fence = false;
  return body.split("\n").filter((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      return false;
    }
    return !fence;
  });
}

export function parseListItems(body: string): string[] {
  return outsideFences(body)
    .map((line) => /^[-*]\s*(.*)$/.exec(line)?.[1]?.trim() ?? null)
    .filter((item): item is string => item !== null && item.length > 0)
    .map(unescapeLine);
}

export function serializeAnswers(questions: string[], answers: Map<string, string>, extra: string[] = []): string {
  const lines = questions.map((q) => `- ${q}: ${escapeLine(answers.get(q) ?? "")}`.trimEnd());
  return [...lines, ...extra].join("\n");
}

export function serializeList(items: string[]): string {
  const kept = items.map((item) => item.trim()).filter((item) => item.length > 0);
  return kept.length ? kept.map((item) => `- ${escapeLine(item)}`).join("\n") : "-";
}

/** その演習の節の本文だけを差し替える。節が無ければ末尾に足す。 */
export function replaceExerciseSection(content: string, title: string, body: string): string {
  const lines = content.split("\n");
  const start = lines.findIndex((line) => /^##\s+(.+?)\s*$/.exec(line)?.[1] === title);
  const block = ["", body, ""];
  if (start < 0) {
    const base = content.replace(/\s*$/, "");
    return `${base}${base ? "\n\n" : ""}## ${title}\n\n${body}\n`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return [...lines.slice(0, start + 1), ...block, ...lines.slice(end)].join("\n").replace(/\n{3,}/g, "\n\n");
}

/** 答えの数（質問型は答えた質問、リスト型は項目）。 */
export function filledCount(def: ExerciseDef, body: string): number {
  if (def.kind === "list") return parseListItems(body).length;
  const { answers } = parseAnswers(body, def.questions);
  return [...answers.values()].filter((v) => v.trim()).length;
}

// 1行に収める（改行は <br>）
function escapeLine(text: string): string {
  return text.replace(/\r?\n/g, "<br>").trim();
}
function unescapeLine(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n");
}

/** 節の行範囲 [見出し行, 次の見出しの行) 。コードブロック内の見出しは数えない。 */
function sectionRange(lines: string[], title: string): [number, number] | null {
  let fence = false;
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence) continue;
    if (start < 0) {
      if (/^##\s+(.+?)\s*$/.exec(lines[i])?.[1] === title) start = i;
    } else if (/^#{1,2}\s/.test(lines[i])) {
      return [start, i];
    }
  }
  return start < 0 ? null : [start, lines.length];
}

/** 節が無ければ末尾に足した内容と範囲を返す。 */
function ensureSection(content: string, title: string): { lines: string[]; range: [number, number] } {
  let lines = content.split("\n");
  let range = sectionRange(lines, title);
  if (!range) {
    const base = content.replace(/\s*$/, "");
    lines = `${base}${base ? "\n\n" : ""}## ${title}\n`.split("\n");
    range = sectionRange(lines, title)!;
  }
  return { lines, range };
}

/** 節の中で最後の中身のある行の次（無ければ見出しの次）。 */
function insertAt(lines: string[], range: [number, number]): number {
  // 最後の項目（字下げした続きも含む、コードブロックの外）の次。項目が無ければ最後の中身のある行の次
  const plain = new Set(plainLines(lines, range));
  for (let i = range[1] - 1; i > range[0]; i -= 1) {
    if (plain.has(i) && (/^[-*]\s/.test(lines[i]) || /^-\s*$/.test(lines[i]))) {
      let j = i + 1;
      while (j < range[1] && /^\s+\S/.test(lines[j])) j += 1;
      return j;
    }
  }
  for (let i = range[1] - 1; i > range[0]; i -= 1) {
    if (lines[i].trim()) return i + 1;
  }
  return range[0] + 1;
}

const isEmptyDash = (line: string) => /^-\s*$/.test(line);

/** 節の中でコードブロックの外にある行の番号。 */
function plainLines(lines: string[], range: [number, number]): number[] {
  const out: number[] = [];
  let fence = false;
  for (let i = range[0] + 1; i < range[1]; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      fence = !fence;
      continue;
    }
    if (!fence) out.push(i);
  }
  return out;
}

/** 質問の答えの行（最初の1行）だけを書き換える。無ければ節の末尾に足す。ほかの行は触らない。 */
export function setAnswerLine(
  content: string,
  title: string,
  question: string,
  answer: string,
  expected?: string
): string | null {
  const { lines, range } = ensureSection(content, title);
  const plain = plainLines(lines, range);
  const line = `- ${question}: ${escapeLine(answer)}`.trimEnd();
  for (const i of plain) {
    const m = /^-\s*(.*)$/.exec(lines[i]);
    if (m && (m[1].startsWith(question + ":") || m[1].startsWith(question + "："))) {
      // 読んだときから答えが変わっていたら（ほかの端末・AI が書いた）書かない
      if (expected !== undefined && unescapeLine(m[1].slice(question.length + 1).trim()) !== expected.trim()) {
        return null;
      }
      lines[i] = line;
      return lines.join("\n");
    }
  }
  if (expected !== undefined && expected.trim() !== "") return null;
  // 空の「-」だけの行があればそれに置き換える
  const empty = plain.find((i) => isEmptyDash(lines[i])) ?? -1;
  if (empty >= 0) {
    lines[empty] = line;
  } else {
    lines.splice(insertAt(lines, range), 0, line);
  }
  return lines.join("\n");
}

/**
 * リストの1項目を書き換える。before=null で足す、after=null で消す。
 * 字下げのない「- 」の行だけを対象にし、ほかの行（メモ・字下げした行）は触らない。
 * before が見つからなければ（ほかで書き換えられた）null を返す。
 */
export function editListItem(
  content: string,
  title: string,
  before: string | null,
  after: string | null,
  nth = 0
): string | null {
  const { lines, range } = ensureSection(content, title);
  const plain = plainLines(lines, range);
  if (before === null) {
    if (after === null || !after.trim()) return lines.join("\n");
    const line = `- ${escapeLine(after)}`;
    const empty = plain.find((i) => isEmptyDash(lines[i])) ?? -1;
    if (empty >= 0) lines[empty] = line;
    else lines.splice(insertAt(lines, range), 0, line);
    return lines.join("\n");
  }
  const want = escapeLine(before);
  let seen = 0;
  for (const i of plain) {
    const m = /^[-*]\s+(.*)$/.exec(lines[i]);
    if (m && m[1].trim() === want && seen++ === nth) {
      if (after === null || !after.trim()) lines.splice(i, 1);
      else lines[i] = `- ${escapeLine(after)}`;
      return lines.join("\n");
    }
  }
  return null;
}
