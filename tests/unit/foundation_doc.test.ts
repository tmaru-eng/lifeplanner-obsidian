import { test } from "node:test";
import assert from "node:assert/strict";
import { hasUnparsedContent, parseFoundation, serializeFoundation } from "../../src/services/foundation_doc";

const values = `---
tags:
  - lifeplanner
---

# 価値観

| 価値観 | 説明文 |
| --- | --- |
| 元気 | 欲しいもの |
| 好奇心 | 「なぜ？」と問う \\| 確かめる<br>2行目 |
`;

test("価値観の表を行に読む（\\| と <br> を戻す）", () => {
  assert.deepEqual(parseFoundation(values, "Values"), [
    ["元気", "欲しいもの"],
    ["好奇心", "「なぜ？」と問う | 確かめる\n2行目"],
  ]);
});

test("書き戻しても frontmatter と見出しを残し、往復で同じ行になる", () => {
  const rows = parseFoundation(values, "Values");
  const out = serializeFoundation(values, "Values", [...rows, ["", ""]]);
  assert.ok(out.startsWith("---\ntags:\n  - lifeplanner\n---\n\n# 価値観\n"));
  assert.deepEqual(parseFoundation(out, "Values"), rows);
  assert.ok(out.includes("\\| 確かめる<br>2行目"));
});

test("Have/Do/Be は種別が空の行も残す", () => {
  const src = "# Have / Do / Be\n\n| 種別  | 内容 |\n| --- | --- |\n|     | お金持ち |\n| Be  | 人格者 |\n";
  assert.deepEqual(parseFoundation(src, "Have Do Be"), [
    ["", "お金持ち"],
    ["Be", "人格者"],
  ]);
});

test("ミッションは箇条書きを1列で読み書きする", () => {
  const src = "---\ntags:\n  - lifeplanner\n---\n\n# ミッション\n\n- 自分で考える\n- 学ぶ\n";
  const rows = parseFoundation(src, "Mission");
  assert.deepEqual(rows, [["自分で考える"], ["学ぶ"]]);
  assert.equal(serializeFoundation(src, "Mission", [["学ぶ"], ["自分で考える"]]).split("# ミッション\n")[1], "\n- 学ぶ\n- 自分で考える\n");
});

test("ファイルが空なら frontmatter と見出しを作る", () => {
  assert.equal(serializeFoundation("", "Values", [["誠実さ", ""]]), "---\ntags:\n  - lifeplanner\n---\n\n# 価値観\n\n| 価値観 | 説明文 |\n| --- | --- |\n| 誠実さ |  |\n");
});

test("箇条書き・表以外の書き込みがあれば検出する", () => {
  assert.equal(hasUnparsedContent(values, "Values"), false);
  assert.equal(hasUnparsedContent("# ミッション\n\n- a\n\nメモの段落\n", "Mission"), true);
});
