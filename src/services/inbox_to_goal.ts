import type { App } from "obsidian";
import { CycleService } from "./cycle_service";
import { isoWeek } from "./cycle_logic";

/** 以前の Inbox の段（人生・長期…週間）を、目標タブの種類へ */
export function levelToKind(level: string): string {
  return level === "週間" ? "小目標" : `${level}目標`;
}

/**
 * Inbox から目標を作る。以前は旧 Goals.md に足していたが、目標タブ（1件1ファイル）に作る（2026-12-16）。
 */
export async function createGoalFromInbox(app: App, cycleDir: string, name: string, level: string): Promise<void> {
  const kind = levelToKind(level);
  const service = new CycleService(app, cycleDir);
  const file = await service.createGoal({
    name,
    kind,
    parent: "",
    week: kind === "小目標" ? isoWeek(new Date()) : "",
    priority: null,
    origin: `inbox-${Date.now()}`,
  });
  // 名前は記号を外して作るので、元の文をメモに残す
  if (file.basename !== name) {
    await service.processGoal(file, (c) => `${c.replace(/\s*$/, "")}\n\n元のメモ（Inbox）：${name}\n`);
  }
}
