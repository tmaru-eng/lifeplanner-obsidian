import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyTemplate, readSection, safeFileName, writeSection } from "../../src/services/cycle_logic";
import { parseFoundation, serializeFoundation } from "../../src/services/foundation_doc";
import { safeSectionBody } from "../../src/services/goal_doc";
import { findWeekEntry, upsertWeekReview } from "../../src/services/review_doc";
import type { MarkdownRepository } from "../../src/services/markdown_repository";
import { TemplateSectionService } from "../../src/services/template_section_service";

test("ひとことに見出しの行を書いても、直したあとに残らない（#102）", () => {
  const first = writeSection(dailyTemplate("2026-12-24"), "ひとこと", "一行目\n# 見出し\n## 小見出し\n三行目");
  assert.equal(readSection(first, "ひとこと"), "一行目\n### 見出し\n### 小見出し\n三行目");
  const second = writeSection(first, "ひとこと", "直した");
  assert.equal(second.split("## ひとこと")[1], "\n\n直した\n");
});

test("以前に残った「# 」の行も、ひとことの中身として読み書きする（#102）", () => {
  const old = `${dailyTemplate("2026-12-24")}\n一行目\n\n# 残り\n`;
  assert.equal(readSection(old, "ひとこと"), "一行目\n\n# 残り");
  assert.ok(!writeSection(old, "ひとこと", "直した").includes("残り"));
});

test("振り返りの本文の見出しは、節と小見出しを分けない（#102）", () => {
  const out = upsertWeekReview("", "2026-12", 4, "2026-W52", [
    { title: "mental", body: "元気\n## メモ\n### 続き" },
    { title: "keep", body: "- 早起き" },
  ]);
  const entry = findWeekEntry(out, "2026-W52");
  assert.deepEqual(
    entry?.parts.map((p) => [p.title, p.body]),
    [
      ["mental", "元気\n#### メモ\n#### 続き"],
      ["keep", "- 早起き"],
    ]
  );
});

test("safeSectionBody はコードブロックの中とハッシュタグを変えない", () => {
  assert.equal(safeSectionBody("#タグ\n```\n# コード\n```", 3), "#タグ\n```\n# コード\n```");
});

test("土台の表に足した列を残し、行の並べ替えにもついてくる（#99）", () => {
  const src = "# 価値観\n\n| 価値観 | 説明文 | 順位 |\n| --- | --- | --- |\n| 好奇心 | 学ぶ | 1 |\n| 元気 | 動く | 2 |\n";
  const rows = parseFoundation(src, "Values").reverse();
  assert.equal(
    serializeFoundation(src, "Values", [...rows, ["誠実さ", ""]]),
    "# 価値観\n\n| 価値観 | 説明文 | 順位 |\n| --- | --- | --- |\n| 元気 | 動く | 2 |\n| 好奇心 | 学ぶ | 1 |\n| 誠実さ |  |  |\n"
  );
});

test("名前の先頭の「.」を外す（#106）", () => {
  assert.equal(safeFileName(".5kg 減らす"), "5kg 減らす");
  assert.equal(safeFileName(" ...メモ"), "メモ");
  assert.equal(safeFileName("..."), "");
  assert.equal(safeFileName("Ver.2 を出す"), "Ver.2 を出す");
});

function sheet(initial: string) {
  const files = new Map<string, string>([["L/Templates/t.md", initial]]);
  const repository = {
    read: async (path: string) => files.get(path) ?? "",
    write: async (path: string, content: string) => void files.set(path, content),
  };
  const service = new TemplateSectionService(repository as unknown as MarkdownRepository, "t", "シート", "L", []);
  return { files, service };
}

test("シート：外で変わっていたら、外の中身を残してから書く（#100）", async () => {
  const { files, service } = sheet("# シート\n\n- 一\n");
  await service.load();
  files.set("L/Templates/t.md", "# シート\n\n- 一\n- 外で足した\n");
  const [first, second] = await Promise.all([service.save("- 一\n- 二"), service.save("- 一\n- 二つ")]);
  assert.ok(first?.startsWith("L/_system/衝突/シート-t-"));
  assert.equal(second, null);
  assert.ok(files.get(first ?? "")?.includes("外で足した"));
  assert.equal(files.get("L/Templates/t.md"), "# シート\n\n- 一\n- 二つ\n");
});

test("シート：外で変わっていなければ衝突を作らない。見出しの無い md も読む（#100）", async () => {
  const { files, service } = sheet("---\ntags:\n  - a\n---\n- 一\n");
  assert.equal(await service.load(), "- 一");
  assert.equal(await service.save("- 二"), null);
  assert.equal(await service.save("- 三"), null);
  assert.equal(files.size, 1);
});
