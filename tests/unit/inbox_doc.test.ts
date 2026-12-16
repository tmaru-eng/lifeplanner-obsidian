import { test } from "node:test";
import assert from "node:assert/strict";
import { addInboxLine, readInbox, removeInboxLine } from "../../src/services/inbox_doc";

const DOC = `---
tags:
  - lifeplanner
---

# Inbox

メモ：ここは手書き
- [ ] M5Stack [ts:1769309072453]
- [ ] ゲーム作りたい [ts:1770004195787]
- [ ] 済み [ts:1] [dest:goal]
- [x] 終わった
`;

test("未振り分けだけ読む", () => {
  assert.deepEqual(readInbox(DOC).map((x) => x.text), ["M5Stack", "ゲーム作りたい"]);
});

test("1行だけ消し、メモや処理済みは残る", () => {
  const raw = readInbox(DOC)[1].raw;
  const out = removeInboxLine(DOC, raw)!;
  assert.ok(!out.includes("ゲーム作りたい"));
  assert.ok(out.includes("メモ：ここは手書き"));
  assert.ok(out.includes("- [ ] 済み [ts:1] [dest:goal]"));
  assert.equal(removeInboxLine(out, raw), null);
});

test("最後の項目の次に足す", () => {
  const out = addInboxLine(DOC, "ずんだもん", 5);
  assert.ok(out.includes("- [x] 終わった\n- [ ] ずんだもん [ts:5]"));
  assert.ok(addInboxLine("", "a", 1).includes("# Inbox\n\n- [ ] a [ts:1]"));
  assert.equal(addInboxLine("# Inbox\n\n- [ ] \n", "b", 2), "# Inbox\n\n- [ ] b [ts:2]\n");
});

import { renameInboxLine } from "../../src/services/inbox_doc";

test("Inbox の文だけ直す", () => {
  const c = "# Inbox\n\n- [ ] 牛乳 [ts:1]\n- [ ] 本\n";
  assert.equal(renameInboxLine(c, "- [ ] 牛乳 [ts:1]", "豆乳"), "# Inbox\n\n- [ ] 豆乳 [ts:1]\n- [ ] 本\n");
  assert.equal(renameInboxLine(c, "- [ ] 本", "本を買う"), "# Inbox\n\n- [ ] 牛乳 [ts:1]\n- [ ] 本を買う\n");
  assert.equal(renameInboxLine(c, "- [ ] ない", "x"), null);
  assert.equal(renameInboxLine(c, "- [ ] 本", "  "), null);
});
