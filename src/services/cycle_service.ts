import { renameHeading } from "./goal_doc";
import { findWeekEntry, upsertWeekReview, type ReviewPart } from "./review_doc";
import { App, TFile, TFolder, normalizePath } from "obsidian";
import {
  CycleTask,
  addDays,
  appendTodayTask,
  dailyTemplate,
  extractCandidates,
  markMovedLine,
  removeCarriedTask,
  unmarkMovedLine,
  parseDateKey,
  removeTaskLine,
  toDateKey,
  goalTemplate,
  kindLevel,
  linkTarget,
  parseTasks,
  readSection,
  appendCarriedTask,
  hasOpenTask,
  taskLineIndex,
  writeSection,
  safeFileName,
  isConflictCopy,
  isNameTooLong,
  toggleTaskLine,
  goalDayText,
  removeOpenGoalLine,
  removeOpenGoalLines,
  checkOpenGoalLines,
  renameGoalInDaily,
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
  /** 目標の木で手で決めた並び順（同じ親・同じ種類の中）。無ければ null */
  order: number | null;
  /** 役割（設定で使うときだけ） */
  role: string;
};

export type DailyRecord = {
  dateKey: string;
  file: TFile | null;
  content: string;
  tasks: CycleTask[];
  mode: string;
  note: string;
  /** 夜のスクリプトで締めた日（settled: true）。済んでいない行は翌日の持ち越しへ写してある */
  settled: boolean;
};

export const CYCLE_FOLDERS = {
  goals: "目標",
  daily: "日次",
  reviews: "振り返り",
  feedback: "フィードバック",
} as const;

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

  /** 同期の衝突コピー。storageDir を渡すと、保存フォルダの `LifePlanner - …` とシートも見る（#94） */
  conflictCopies(storageDir = ""): TFile[] {
    const goalNames = this.goalNames();
    const inCycle = (["goals", "daily", "reviews", "feedback"] as const).flatMap((folder) =>
      this.filesIn(folder).filter((file) => isConflictCopy(file.basename, folder === "goals" ? goalNames : undefined))
    );
    // 数字で終わる名前を間違えないよう、元の名前があるときだけ衝突コピーと見なす
    const copiesIn = (path: string, own: (file: TFile) => boolean): TFile[] => {
      const dir = path ? this.app.vault.getAbstractFileByPath(path) : this.app.vault.getRoot();
      if (!(dir instanceof TFolder)) return [];
      const files = dir.children.filter((f): f is TFile => f instanceof TFile && f.extension === "md" && own(f));
      const names = new Set(files.map((f) => f.basename));
      return files.filter((f) => isConflictCopy(f.basename, names));
    };
    const storage = storageDir.trim().replace(/^\/+|\/+$/g, "");
    const others = [
      ...copiesIn(this.root, () => true),
      ...copiesIn(storage, (f) => f.basename.startsWith("LifePlanner - ")),
      ...copiesIn(storage ? `${storage}/Templates` : "Templates", () => true),
    ];
    return Array.from(new Set([...inCycle, ...others]));
  }

  private goalNames(): Set<string> {
    return new Set(this.filesIn("goals").map((file) => file.basename));
  }

  /** 新しい目標の名前を確かめる（使えなければ理由を投げる）。current は改名前の名前 */
  private checkGoalName(name: string, current = ""): void {
    if (!name) {
      throw new Error("名前が空です");
    }
    if (isNameTooLong(name)) {
      throw new Error("名前が長すぎます（全角でおよそ65字まで）");
    }
    const others = this.goalNames();
    others.delete(current);
    // 「名前」と「名前 2」が並ぶと、後ろの方が同期の衝突コピーと区別できず一覧から外れる
    const clash = isConflictCopy(name, others)
      ? name.replace(/ \d+$/, "")
      : Array.from(others).find((other) => isConflictCopy(other, new Set([name])));
    if (clash) {
      throw new Error(`「${clash}」があるので、この名前は同期の衝突コピーと区別できません。別の名前にしてください`);
    }
  }

  listGoals(): GoalRecord[] {
    const names = this.goalNames();
    return this.filesIn("goals")
      .filter((file) => !isConflictCopy(file.basename, names))
      .map((file) => {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const priority = Number(fm.priority);
        const order = Number(fm.order);
        return {
          file,
          name: file.basename,
          kind: String(fm.kind ?? ""),
          // 以前の「候補」と、状態の無いものは進行中として扱う
          status: !fm.status || String(fm.status) === "候補" ? "進行中" : String(fm.status),
          parent: linkTarget(fm.parent),
          due: fm.due ? String(fm.due) : "",
          week: fm.week ? String(fm.week) : "",
          priority: Number.isFinite(priority) && fm.priority !== null && fm.priority !== "" ? priority : null,
          order: Number.isFinite(order) && fm.order !== null && fm.order !== "" && fm.order !== undefined ? order : null,
          role: fm.role ? String(fm.role) : "",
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

  /** 正規の日次（YYYY-MM-DD.md）だけ。 */
  private dailyFiles(): TFile[] {
    return this.filesIn("daily").filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.basename));
  }

  /**
   * 目標の状態を変える。小目標を完了・見送りにしたら、明日以降の済んでいない割り振りを外す（残すと達成率と夜の持ち越しに入り続ける）。
   * 今日の行は、完了なら済みにし、見送りなら外す（残すと夜に翌日へ持ち越され続ける。#98）。
   * 過去の日と、小目標につないだ別のタスクは触らない。外した日数を返す。
   */
  async setGoalStatus(goal: { file: TFile; name: string; kind: string }, status: string): Promise<number> {
    await this.setGoalFields(goal.file, { status });
    if (goal.kind !== "小目標" || (status !== "完了" && status !== "見送り")) return 0;
    const todayKey = toDateKey(new Date());
    let removed = 0;
    for (const daily of this.dailyFiles()) {
      if (daily.basename > todayKey || (daily.basename === todayKey && status === "見送り")) {
        if (await this.edit(daily, (c) => removeOpenGoalLines(c, goal.name))) removed += 1;
      } else if (daily.basename === todayKey) {
        await this.edit(daily, (c) => checkOpenGoalLines(c, goal.name));
      }
    }
    return removed;
  }

  /** 目標の md 全体を書き換える（frontmatter の書き込みと同じ列に並べる）。 */
  async processGoal(file: TFile, fn: (content: string) => string): Promise<void> {
    await queued(file.path, () => this.app.vault.process(file, fn));
  }

  /** 目標の名前（ファイル名と「# 名前」）を変える。リンク（子の parent）は Obsidian が直す。 */
  async renameGoal(file: TFile, newName: string): Promise<TFile> {
    const name = safeFileName(newName);
    if (name === file.basename) {
      return file;
    }
    this.checkGoalName(name, file.basename);
    const path = this.path("goals", name);
    if (this.app.vault.getAbstractFileByPath(path)) {
      throw new Error(`同じ名前の目標があります：${name}`);
    }
    const oldName = file.basename;
    const oldPath = file.path;
    await queued(oldPath, () => this.app.fileManager.renameFile(file, path));
    await queued(file.path, () => this.app.vault.process(file, (c) => renameHeading(c, name)));
    await this.repairRename(oldName, name);
    return file;
  }

  /** 改名のあと、子の parent と日次タスクのリンクを新しい名前に直す。何度呼んでもよい。 */
  async repairRename(oldName: string, name: string): Promise<void> {
    // 子の parent と日次タスクのリンクは名前でたどるので、Obsidian のリンク更新が切れていても必ず直す
    // 途中で失敗しても残りは続け、直せなかったものを知らせる
    const failed: string[] = [];
    for (const child of this.listGoals().filter((g) => g.parent === oldName)) {
      // 書く直前に確かめ、まだ古い名前を指しているときだけ直す
      await queued(child.file.path, () =>
        this.app.fileManager.processFrontMatter(child.file, (fm: Record<string, unknown>) => {
          if (linkTarget(fm.parent) === oldName) {
            fm.parent = `[[${name}]]`;
          }
        })
      ).catch(() => failed.push(child.name));
    }
    // 正規の日次（YYYY-MM-DD.md）だけ。iCloud の衝突コピー（「… 2.md」など）は証拠として触らない（#36）
    for (const daily of this.dailyFiles()) {
      const text = await this.app.vault.cachedRead(daily);
      if (renameGoalInDaily(text, oldName, name) === text) continue;
      await queued(daily.path, () => this.app.vault.process(daily, (c) => renameGoalInDaily(c, oldName, name))).catch(() =>
        failed.push(daily.basename)
      );
    }
    if (failed.length > 0) {
      throw new Error(`名前は変えましたが、次の参照を直せませんでした（手で [[${oldName}]] を [[${name}]] に）：${failed.join("、")}`);
    }
  }

  /** 書き込みが食い違ったとき、相手側の中身を _system/衝突/ に残す。 */
  async saveConflict(label: string, text: string): Promise<TFile> {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const path = normalizePath(`${this.root}/_system/衝突/${safeFileName(label)}-${stamp}.md`);
    await this.ensureFolder(path);
    return this.app.vault.create(path, text);
  }

  /** 小目標の本文にあるタスク案。 */
  async candidates(goal: GoalRecord): Promise<string[]> {
    return extractCandidates(await this.app.vault.cachedRead(goal.file));
  }

  /** その月の振り返りに、この ISO 週の節があるか。 */
  hasSectionFor(content: string, week: string): boolean {
    return content.includes(`（${week}）`) || content.includes(`(${week})`);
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
    this.checkGoalName(name);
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
      return { dateKey, file: null, content: "", tasks: [], mode: "通常", note: "", settled: false };
    }
    const content = await this.app.vault.cachedRead(file);
    const mode = /^mode:\s*(.+)$/m.exec(content.split("\n---")[0] ?? "")?.[1]?.trim() ?? "通常";
    const settled = /^settled:\s*true\s*$/m.test(content.startsWith("---\n") ? content.split("\n---")[0] : "");
    return {
      dateKey,
      file,
      content,
      tasks: parseTasks(content),
      mode,
      note: readSection(content, "ひとこと"),
      settled,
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
    // 先に翌日の持ち越しへ書き（同じ文があれば足さない）、書けてから元を [>] にする。
    // 途中で止まっても、タスクがどこにも無い状態にはならない
    if (taskLineIndex((await this.readDaily(dateKey)).content, task.line, task.text) < 0) {
      return false;
    }
    await this.addCarried(toDateKey(addDays(day, 1)), task.text);
    return this.edit(file, (content) => markMovedLine(content, task.line, task.text));
  }

  /**
   * 「明日へ」を取り消す。翌日の持ち越しが済み・明日へになっていたら "blocked"（何も変えない）。
   * 先に元の行を [ ] に戻し、そのあと翌日の持ち越しから外す（途中で止まってもタスクは消えない）。
   */
  async undoMoveToNextDay(file: TFile, dateKey: string, task: CycleTask): Promise<"ok" | "blocked" | "failed"> {
    const day = parseDateKey(dateKey);
    if (!day) return "failed";
    const nextKey = toDateKey(addDays(day, 1));
    const next = await this.readDaily(nextKey);
    if (next.file && removeCarriedTask(next.content, task.text).result === "blocked") return "blocked";
    if (!(await this.edit(file, (content) => unmarkMovedLine(content, task.line, task.text)))) return "failed";
    const nextFile = this.app.vault.getAbstractFileByPath(this.path("daily", nextKey));
    if (nextFile instanceof TFile) {
      await queued(nextFile.path, () =>
        this.app.vault.process(nextFile, (content) => removeCarriedTask(content, task.text).content)
      );
    }
    return "ok";
  }

  private async addCarried(dateKey: string, text: string): Promise<void> {
    const path = this.path("daily", dateKey);
    await queued(path, async () => {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await this.app.vault.process(existing, (content) => appendCarriedTask(content, text));
        return;
      }
      await this.ensureFolder(path);
      await this.app.vault.create(path, appendCarriedTask(dailyTemplate(dateKey), text));
    });
  }

  /** 小目標そのものをその日の「今日のタスク」に割り振る。もうあれば false */
  async assignGoalToDay(dateKey: string, name: string): Promise<boolean> {
    return this.addTask(dateKey, goalDayText(name));
  }

  /** その日の小目標の行（済んでいないもの）を外す。無ければ・ファイルが無ければ false */
  async unassignGoalFromDay(dateKey: string, name: string): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(this.path("daily", dateKey));
    if (!(file instanceof TFile)) return false;
    return this.edit(file, (content) => removeOpenGoalLine(content, name));
  }

  /** 今日のタスクに足す。同じ文（明日へ以外）がもうあれば足さずに false（#41） */
  async addTask(dateKey: string, text: string): Promise<boolean> {
    const path = this.path("daily", dateKey);
    return queued(path, async () => {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        let added = false;
        await this.app.vault.process(existing, (content) => {
          if (hasOpenTask(content, text)) return content;
          added = true;
          return appendTodayTask(content, text);
        });
        return added;
      }
      await this.ensureFolder(path);
      await this.app.vault.create(path, appendTodayTask(dailyTemplate(dateKey), text));
      return true;
    });
  }

  /**
   * 日次の「## ひとこと」を書き換える。ファイルが無ければこのとき作る。
   * expected（開いたときの文）と今の文が違えば書かずに false（#34）。
   */
  async setNote(dateKey: string, text: string, expected: string): Promise<boolean> {
    const path = this.path("daily", dateKey);
    return queued(path, async () => {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        let ok = true;
        await this.app.vault.process(existing, (content) => {
          if (readSection(content, "ひとこと") !== expected.trim()) {
            ok = false;
            return content;
          }
          return writeSection(content, "ひとこと", text);
        });
        return ok;
      }
      if (expected.trim()) return false;
      if (!text.trim()) return true;
      await this.ensureFolder(path);
      await this.app.vault.create(path, writeSection(dailyTemplate(dateKey), "ひとこと", text));
      return true;
    });
  }

  /**
   * 週の振り返りを月のファイルに書く（無ければ作る）。base は画面を開いたときの中身。
   * 同じ小見出しが外（Claude Code など）で書き換わっていたら、外の中身を _system/衝突/ に残してから書く。
   */
  async writeWeekReview(month: string, slotWeek: number, week: string, parts: ReviewPart[], base: Map<string, string>): Promise<number> {
    const path = this.path("reviews", month);
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      await this.ensureFolder(path);
      await this.app.vault.create(path, upsertWeekReview("", month, slotWeek, week, parts));
      return 0;
    }
    const target = file;
    return queued(target.path, async () => {
      const before = await this.app.vault.read(target);
      const now = findWeekEntry(before, week);
      const conflicts = parts
        .map((p) => ({ p, cur: now?.parts.find((x) => x.title.toLowerCase() === p.title.toLowerCase())?.body ?? "" }))
        .filter(({ p, cur }) => cur !== (base.get(p.title) ?? "") && cur !== p.body.trim());
      if (conflicts.length > 0) {
        await this.saveConflict(
          `振り返り-${week}`,
          `# ${week} の振り返り（外で書き換わっていた中身）\n\n${conflicts.map(({ p, cur }) => `### ${p.title}\n${cur}`).join("\n\n")}\n`
        );
      }
      await this.app.vault.process(target, (current) => upsertWeekReview(current, month, slotWeek, week, parts));
      return conflicts.length;
    });
  }

  async readMonthDoc(folder: "reviews" | "feedback", month: string): Promise<{ file: TFile | null; content: string }> {
    const file = this.app.vault.getAbstractFileByPath(this.path(folder, month));
    if (!(file instanceof TFile)) {
      return { file: null, content: "" };
    }
    return { file, content: await this.app.vault.cachedRead(file) };
  }

  /** ファイルを書き込む直前に、親フォルダを上から順にそろえる。 */
  async ensureFolder(path: string): Promise<void> {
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
