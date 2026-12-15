import { App, TFile, TFolder, normalizePath } from "obsidian";
import {
  CycleTask,
  addDays,
  appendTodayTask,
  dailyTemplate,
  extractCandidates,
  markMovedLine,
  parseDateKey,
  removeTaskLine,
  toDateKey,
  goalTemplate,
  kindLevel,
  linkTarget,
  parseTasks,
  readSection,
  safeFileName,
  toggleTaskLine,
} from "./cycle_logic";

export type GoalRecord = {
  file: TFile;
  name: string;
  kind: string;
  status: string;
  parent: string;
  due: string;
  week: string;
  priority: number | null;
};

export type DailyRecord = {
  dateKey: string;
  file: TFile | null;
  content: string;
  tasks: CycleTask[];
  mode: string;
  note: string;
};

export const CYCLE_FOLDERS = {
  goals: "目標",
  daily: "日次",
  reviews: "振り返り",
  feedback: "フィードバック",
} as const;

/** iCloud の衝突コピー（「名前 2.md」など）。 */
export function isConflictCopy(basename: string): boolean {
  return / \d+$/.test(basename);
}

/** 同じファイルへの書き込みを順番に流す（プロセスで共有）。 */
const writeQueue = new Map<string, Promise<unknown>>();

function queued<T>(path: string, job: () => Promise<T>): Promise<T> {
  const prev = writeQueue.get(path) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(job);
  writeQueue.set(path, next);
  return next;
}

export class CycleService {
  constructor(private app: App, private cycleDir: string) {}

  get root(): string {
    return normalizePath(this.cycleDir || "50_Projects/LifePlanner/サイクル");
  }

  path(folder: keyof typeof CYCLE_FOLDERS, name: string): string {
    return normalizePath(`${this.root}/${CYCLE_FOLDERS[folder]}/${name}.md`);
  }

  isCyclePath(path: string): boolean {
    return path === this.root || path.startsWith(`${this.root}/`);
  }

  private filesIn(folder: keyof typeof CYCLE_FOLDERS): TFile[] {
    const dir = this.app.vault.getAbstractFileByPath(
      normalizePath(`${this.root}/${CYCLE_FOLDERS[folder]}`)
    );
    if (!(dir instanceof TFolder)) {
      return [];
    }
    return dir.children.filter(
      (child): child is TFile => child instanceof TFile && child.extension === "md"
    );
  }

  conflictCopies(): TFile[] {
    return (["goals", "daily", "reviews", "feedback"] as const).flatMap((folder) =>
      this.filesIn(folder).filter((file) => isConflictCopy(file.basename))
    );
  }

  listGoals(): GoalRecord[] {
    return this.filesIn("goals")
      .filter((file) => !isConflictCopy(file.basename))
      .map((file) => {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const priority = Number(fm.priority);
        return {
          file,
          name: file.basename,
          kind: String(fm.kind ?? ""),
          status: String(fm.status ?? "候補"),
          parent: linkTarget(fm.parent),
          due: fm.due ? String(fm.due) : "",
          week: fm.week ? String(fm.week) : "",
          priority: Number.isFinite(priority) && fm.priority !== null && fm.priority !== "" ? priority : null,
        };
      })
      .sort(
        (a, b) =>
          kindLevel(a.kind) - kindLevel(b.kind) ||
          (a.priority ?? 9) - (b.priority ?? 9) ||
          a.name.localeCompare(b.name, "ja")
      );
  }

  async setGoalFields(file: TFile, fields: Record<string, string | number | null>): Promise<void> {
    await queued(file.path, () =>
      this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        Object.entries(fields).forEach(([key, value]) => {
          fm[key] = value;
        });
      })
    );
  }

  /** 小目標の本文にあるタスク案。 */
  async candidates(goal: GoalRecord): Promise<string[]> {
    return extractCandidates(await this.app.vault.cachedRead(goal.file));
  }

  /** その月の振り返りに、この ISO 週の節があるか。 */
  hasSectionFor(content: string, week: string): boolean {
    return content.includes(`（${week}）`) || content.includes(`(${week})`);
  }

  /** 直近の振り返りの try（最後の節）。 */
  lastTry(content: string): string {
    const parts = content.split(/^##\s+/m);
    const last = parts[parts.length - 1] ?? "";
    const match = /###\s*try\s*\n([\s\S]*?)(?=\n###|$)/i.exec(last);
    return (match?.[1] ?? "")
      .split("\n")
      .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
      .filter(Boolean)
      .join(" / ");
  }

  async createGoal(input: {
    name: string;
    kind: string;
    parent: string;
    week: string;
    priority: number | null;
    /** 既定は 進行中（今週タブから小目標を足すとき） */
    status?: string;
    /** 既定は plugin */
    origin?: string;
  }): Promise<TFile> {
    const name = safeFileName(input.name);
    if (!name) {
      throw new Error("名前が空です");
    }
    if (isConflictCopy(name)) {
      // 「名前 2」は iCloud の衝突コピーと見分けがつかず、一覧から外れてしまう
      throw new Error("名前の最後を「 2」のような数字にしないでください（同期の衝突ファイルと区別できないため）");
    }
    const path = this.path("goals", name);
    if (this.app.vault.getAbstractFileByPath(path)) {
      throw new Error(`同じ名前の目標があります：${name}`);
    }
    await this.ensureFolder(path);
    const fm = [
      "---",
      "tags:",
      "  - lifecycle/goal",
      `kind: ${input.kind}`,
      `status: ${input.status ?? "進行中"}`,
      input.parent ? `parent: "[[${input.parent}]]"` : "parent:",
      "due:",
      `week: ${input.week}`,
      `priority: ${input.priority ?? ""}`,
      `origin: ${input.origin ?? "plugin"}`,
      "---",
      `# ${name}`,
    ].join("\n");
    return this.app.vault.create(path, `${fm}\n${goalTemplate()}`);
  }

  async readDaily(dateKey: string): Promise<DailyRecord> {
    const file = this.app.vault.getAbstractFileByPath(this.path("daily", dateKey));
    if (!(file instanceof TFile)) {
      return { dateKey, file: null, content: "", tasks: [], mode: "通常", note: "" };
    }
    const content = await this.app.vault.cachedRead(file);
    const mode = /^mode:\s*(.+)$/m.exec(content.split("\n---")[0] ?? "")?.[1]?.trim() ?? "通常";
    return {
      dateKey,
      file,
      content,
      tasks: parseTasks(content),
      mode,
      note: readSection(content, "ひとこと"),
    };
  }

  async ensureDaily(dateKey: string): Promise<TFile> {
    const path = this.path("daily", dateKey);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      return existing;
    }
    await this.ensureFolder(path);
    return this.app.vault.create(path, dailyTemplate(dateKey));
  }

  /** チェックを切り替える。行が見つからなければ false。 */
  private async edit(file: TFile, change: (content: string) => string | null): Promise<boolean> {
    return queued(file.path, async () => {
      let ok = false;
      await this.app.vault.process(file, (content) => {
        const next = change(content);
        if (next === null) {
          return content;
        }
        ok = true;
        return next;
      });
      return ok;
    });
  }

  async toggleTask(file: TFile, task: CycleTask, done: boolean): Promise<boolean> {
    return this.edit(file, (content) => toggleTaskLine(content, task.line, task.text, done));
  }

  async removeTask(file: TFile, task: CycleTask): Promise<boolean> {
    return this.edit(file, (content) => removeTaskLine(content, task.line, task.text));
  }

  /** 明日の「今日のタスク」へ移し、元の行は `[>]` にする。 */
  async moveToNextDay(file: TFile, dateKey: string, task: CycleTask): Promise<boolean> {
    const day = parseDateKey(dateKey);
    if (!day) {
      return false;
    }
    const ok = await this.edit(file, (content) => markMovedLine(content, task.line, task.text));
    if (ok) {
      await this.addTask(toDateKey(addDays(day, 1)), task.text);
    }
    return ok;
  }

  async addTask(dateKey: string, text: string): Promise<void> {
    const path = this.path("daily", dateKey);
    await queued(path, async () => {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await this.app.vault.process(existing, (content) => appendTodayTask(content, text));
        return;
      }
      await this.ensureFolder(path);
      await this.app.vault.create(path, appendTodayTask(dailyTemplate(dateKey), text));
    });
  }

  async readMonthDoc(folder: "reviews" | "feedback", month: string): Promise<{ file: TFile | null; content: string }> {
    const file = this.app.vault.getAbstractFileByPath(this.path(folder, month));
    if (!(file instanceof TFile)) {
      return { file: null, content: "" };
    }
    return { file, content: await this.app.vault.cachedRead(file) };
  }

  private async ensureFolder(path: string): Promise<void> {
    const parts = path.split("/").slice(0, -1);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }
}
