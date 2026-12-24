import test from "node:test";
import assert from "node:assert/strict";
import { clipFileName, isConflictCopy } from "../../src/services/cycle_logic";

test("目標は、元の名前があるときだけ衝突コピーと見なす", () => {
  assert.equal(isConflictCopy("体重 65", new Set(["体重 65", "走る"])), false);
  assert.equal(isConflictCopy("走る 2", new Set(["走る 2", "走る"])), true);
  assert.equal(isConflictCopy("走る", new Set(["走る"])), false);
});

test("日次などは、元が無くても数字の付いたものは衝突コピー", () => {
  assert.equal(isConflictCopy("2026-12-24 2"), true);
  assert.equal(isConflictCopy("2026-12-24"), false);
});

test("長い名前は200バイトに収め、短い名前はそのまま", () => {
  assert.equal(clipFileName("走る"), "走る");
  const long = clipFileName("あ".repeat(120));
  assert.ok(new TextEncoder().encode(long).length <= 200);
  assert.match(long, /^あ+…$/);
  assert.doesNotMatch(clipFileName("😀".repeat(80)), /\uFFFD/);
});
