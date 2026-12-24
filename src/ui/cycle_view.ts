import { FuzzySuggestModal, ItemView, MarkdownRenderer, Menu, Modal, Notice, TAbstractFile, TFile, TFolder, WorkspaceLeaf, debounce, normalizePath, setIcon } from "obsidian";
import type LifePlannerPlugin from "../main";
import {
  GOAL_KINDS,
  GOAL_STATUSES,
  addDays,
  dayStats,
  reviewSlot,
  uniqueStats,
  daysUntil,
  isoWeek,
  mondayOfIsoWeek,
  monthKey,
  parseDateKey,
  rateTone,
  shiftIsoWeek,
  shiftMonth,
  toDateKey,
  weekDays,
  goalDayState,
  isGoalDayTask,
  clipFileName,
} from "../services/cycle_logic";
import { CycleService, DailyRecord, GoalRecord } from "../services/cycle_service";
import {
  GoalTreeNode,
  OrderChange,
  buildGoalTree,
  childKinds,
  compareGoals,
  descendantNames,
  filterGoalTree,
  kindLevel,
  moveStepPlan,
  placeBesidePlan,
  treeParent,
} from "../services/goal_tree";
import { enableTapToBlur } from "./interaction";
import { makeDraggable } from "./drag";
import { GoalEditorModal } from "./goal_editor";
import {
  FOUNDATION_COLUMNS,
  FoundationKind,
  hasUnparsedContent,
  parseFoundation,
  serializeFoundation,
} from "../services/foundation_doc";
import { NavTarget, renderNavigation } from "./navigation";
import { LifePlannerType, resolveLifePlannerPath, resolveWeeklyPlanPath } from "../storage/path_resolver";
import { InboxLine, addInboxLine, readInbox, removeInboxLine, renameInboxLine } from "../services/inbox_doc";
import { appendCandidate } from "../services/goal_doc";
import { HABIT_DAYS, Habit, HabitDay, addHabitRow, ensureHabitTable, habitDayOf, readHabits, readOldWeekNotes, removeHabitRow, renameHabitRow, setHabitCheck } from "../services/habit_doc";
import { setMonthTheme, setRoles } from "../services/shared_doc";
import { PromiseRow, addPromiseRow, readPromises, setPromiseDone } from "../services/promise_doc";
import { TableSpec, addTableRow, readTableRows, removeTableRow, updateTableRow } from "../services/table_doc";
import { RowEditModal } from "./row_edit_modal";
import {
  FREE_TASK_HEADING,
  GOAL_TASK_HEADING,
  PoolTask,
  TaskStatus,
  addPoolTask,
  readPoolTasks,
  removePoolTask,
  renamePoolTask,
  selectBoardTasks,
  setPoolTaskStatus,
  splitDailyTask,
} from "../services/task_pool";
import { parseWeeklyShared, serializeWeeklyShared } from "../services/weekly_shared_io";
import { serializeWeeklyPlan } from "../services/weekly_plan_io";
import { formatWeekLabel, getMonthKey } from "./weekly_plan_view";
import { EXERCISES, filledCount, readExerciseSections } from "../services/exercise_doc";
import { WEEK_REVIEW_PARTS, findWeekEntry, parseReviewDoc, partTone } from "../services/review_doc";
import { ExerciseModal } from "./exercise_modal";
import {
  CYCLE_GOALS_VIEW_TYPE,
  CYCLE_REVIEW_VIEW_TYPE,
  CYCLE_TODAY_VIEW_TYPE,
  CYCLE_WEEK_VIEW_TYPE,
  LifePlannerViewType,
} from "./view_types";

export type CycleMode = "today" | "week" | "goals" | "review";

const MODE_VIEW: Record<CycleMode, LifePlannerViewType> = {
  today: CYCLE_TODAY_VIEW_TYPE,
  week: CYCLE_WEEK_VIEW_TYPE,
  goals: CYCLE_GOALS_VIEW_TYPE,
  review: CYCLE_REVIEW_VIEW_TYPE,
};

const MODE_TITLE: Record<CycleMode, string> = {
  today: "今日",
  week: "今週",
  goals: "目標",
  review: "振り返り",
};

type DraftField = HTMLInputElement | HTMLSelectElement | HTMLDetailsElement;

/** 書きかけとして見る値（開閉する欄は open か空） */
function draftValue(el: DraftField): string {
  return el instanceof HTMLDetailsElement ? (el.open ? "open" : "") : el.value;
}

const WEEKDAY = ["日", "月", "火", "水", "木", "金", "土"];
type BoardTask = PoolTask & { goal: GoalRecord | null; path: string; heading: string };

/** 別のタブへ移ったあと、描き終えたら下げる先（今日の Inbox 件数 → 今週の振り分け） */
/** Inbox の振り分け中（タブをまたいで1つずつ。#35） */
let triageBusy = false;
let pendingScroll: string | null = null;

/** 約束の行を見分ける鍵（済み・未で raw は変わるので、誰と｜何を で見る） */
function promiseKey(row: PromiseRow): string {
  return `${row.who}\u0000${row.what}`;
}

export class CycleView extends ItemView {
  private plugin: LifePlannerPlugin;
  private mode: CycleMode;
  private missionOpen = new Set<string>();
  /** 画面で編集中の土台（ミッション・価値観・Have/Do/Be）。 */
  private editingDoc: FoundationKind | null = null;
  private flushFoundation: (() => Promise<void>) | null = null;
  /** 階層表示で開いている目標（名前 → 開閉）。無いものは2段目まで開く。 */
  // 目標の開閉は設定に残す（開き直しても同じ形で出す）
  private get treeOpen(): Map<string, boolean> {
    return new Map(Object.entries(this.plugin.settings.goalTreeOpen ?? {}));
  }

  private saveTreeOpen = debounce(() => void this.plugin.saveSettings(), 800, true);

  setTreeOpen(name: string, open: boolean): void {
    this.plugin.settings.goalTreeOpen = { ...(this.plugin.settings.goalTreeOpen ?? {}), [name]: open };
    this.saveTreeOpen();
  }
  /** 子を追加する入力行を出している親 */
  private addingChildOf: string | null = null;
  /** 子の追加の入力途中（再描画で消さないため） */
  private childDraft = { name: "", kind: "", week: "this" };
  /** 作った直後に見せる目標 */
  private focusGoal: string | null = null;
  /** 目標の木で絞り込んでいる親目標（その目標と下だけを出す）。null は全部 */
  private goalRoot: string | null = null;
  private service: CycleService;
  private bodyEl: HTMLElement | null = null;
  private date = new Date();
  private week = isoWeek(new Date());
  private month = monthKey(new Date());
  /** 振り返りタブで書いている週（null は今週）と、保存前の下書き（週|小見出し → 本文）。 */
  private reviewWeek: string | null = null;
  private reviewDraft = new Map<string, string>();
  /** 下書きを書き始めたときの md の中身（同じ鍵）。保存のとき、外で変わったかをこれと比べる（#77）。 */
  private reviewBase = new Map<string, string>();
  /** 最後に確かめた「今日」。アプリに戻ったとき日付が変わっていたら進める（#76）。 */
  private knownToday = toDateKey(new Date());
  private lastTouch = Date.now();
  private kindFilter = "";
  private rendering = false;
  private pending = false;
  /** 自分の書き込みのあとの描き直しを待っている間（この間の変更は、その描き直しで読む） */
  private renderQueued = false;
  /**
   * ほかの端末・Claude の変更で描き直す。入力中（文字が入っている欄にいる）なら、
   * 描き直すと入力が消えるので、欄を離れるまで待つ（#38）。
   */
  private refresh = debounce(() => {
    const active = this.typingField();
    if (active) {
      if (!this.waitingBlur) {
        this.waitingBlur = true;
        // blur が来ないこと（窓が裏にある・欄ごと消えた）もあるので、1秒ごとにも確かめる
        const check = () => {
          if (document.activeElement === active && active.isConnected) {
            window.setTimeout(check, 1000);
            return;
          }
          if (!this.waitingBlur) return;
          this.waitingBlur = false;
          this.refresh();
        };
        window.setTimeout(check, 1000);
      }
      return;
    }
    void this.render();
  }, 300, true);
  private waitingBlur = false;

  /** 文字を入れている途中の欄（無ければ null） */
  private typingField(): HTMLInputElement | HTMLTextAreaElement | null {
    const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!active || !this.bodyEl?.contains(active)) return null;
    const isText = active.tagName === "TEXTAREA" || (active.tagName === "INPUT" && active.type === "text");
    return isText && active.value.trim() !== "" ? active : null;
  }

  /**
   * 日付が変わっていたら「今日」「今週」「今月」を進める（#76）。自分で選んだ別の日・週・月はそのまま。
   * 使っている最中に画面が飛ばないよう、アプリに戻ったときと、しばらく触っていないときだけ呼ぶ。
   */
  private rollToToday(): void {
    const now = new Date();
    const key = toDateKey(now);
    if (!this.bodyEl || key === this.knownToday || this.typingField() || this.editingDoc) return;
    const before = parseDateKey(this.knownToday) ?? now;
    if (toDateKey(this.date) === this.knownToday) this.date = now;
    if (this.week === isoWeek(before)) this.week = isoWeek(now);
    if (this.month === monthKey(before)) this.month = monthKey(now);
    // 週が変わったら1on1の欄は今週へ戻す。書きかけがあれば書いていた週のまま。週の途中なら選んだ週を変えない
    if (isoWeek(before) !== isoWeek(now)) {
      const writing = this.reviewWeek ?? isoWeek(before);
      const hasDraft = Array.from(this.reviewDraft.keys()).some((k) => k.startsWith(`${writing}|`));
      this.reviewWeek = hasDraft ? writing : null;
    }
    this.knownToday = key;
    void this.render();
  }

  /** この画面が読む md か（サイクルのフォルダと、保存フォルダ直下の「LifePlanner - …」。#78） */
  private isWatched(path: string): boolean {
    if (this.service.isCyclePath(path)) return true;
    const dir = this.plugin.settings.storageDir.trim().replace(/^\/+|\/+$/g, "");
    return path.startsWith(dir ? `${dir}/LifePlanner - ` : "LifePlanner - ");
  }
  private refocusAdd = false;
  private addDraft = "";

  constructor(leaf: WorkspaceLeaf, plugin: LifePlannerPlugin, mode: CycleMode) {
    super(leaf);
    this.plugin = plugin;
    this.mode = mode;
    this.service = new CycleService(plugin.app, plugin.settings.cycleDir);
  }

  getViewType(): string {
    return MODE_VIEW[this.mode];
  }

  getDisplayText(): string {
    return `LifePlanner：${MODE_TITLE[this.mode]}`;
  }

  getIcon(): string {
    return "refresh-cw";
  }

  async onOpen(): Promise<void> {
    const container = this.contentEl;
    container.empty();
    const view = container.createEl("div", { cls: "lifeplanner-view lifeplanner-cycle" });
    enableTapToBlur(view);
    renderNavigation(
      view,
      MODE_VIEW[this.mode],
      (target) => {
        void this.plugin.navigateToTarget(target, this.leaf);
      },
      this.plugin.settings.hiddenTabs,
      this.plugin.settings.navLayout,
      {
        templateLabels: this.plugin.getTemplateLabelMap(),
        enabledTemplates: this.plugin.settings.enabledTemplates,
      }
    );
    // どのタブからでも Inbox に入れる
    const navRow = view.querySelector(".lifeplanner-nav-primary");
    if (navRow) {
      const plus = navRow.createEl("button", {
        cls: "lifeplanner-nav-tab-primary lp-nav-add",
        attr: { type: "button", "aria-label": "Inbox に入れる" },
      });
      setIcon(plus, "plus");
      plus.onclick = () => this.openCapture();
    }
    this.bodyEl = view.createEl("div", { cls: "lp-cycle-body" });
    const onChange = (file: TAbstractFile) => {
      // 土台の編集中は描き直さない（ほかでの変更は保存するときに確かめ、編集を終えると読み直す）
      if (this.isWatched(file.path) && !this.renderQueued && !this.editingDoc) {
        this.refresh();
      }
    };
    const touched = () => (this.lastTouch = Date.now());
    this.registerDomEvent(this.contentEl, "pointerdown", touched);
    this.registerDomEvent(this.contentEl, "keydown", touched);
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") this.rollToToday();
    });
    this.registerDomEvent(window, "focus", () => this.rollToToday());
    this.registerInterval(
      window.setInterval(() => {
        if (Date.now() - this.lastTouch > 5 * 60 * 1000) this.rollToToday();
      }, 60 * 1000)
    );
    // 起動中の create イベントの洪水を避けるため、レイアウトの準備ができてから登録する
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.metadataCache.on("changed", (file) => onChange(file)));
      this.registerEvent(this.app.vault.on("create", onChange));
      this.registerEvent(this.app.vault.on("delete", onChange));
      this.registerEvent(this.app.vault.on("rename", onChange));
    });
    await this.render();
  }

  async onClose(): Promise<void> {
    this.bodyEl = null;
  }

  /** 自分の書き込みのあと、すぐ描き直す（イベントでの二重描画を抑える）。 */
  private async afterWrite(): Promise<void> {
    this.refresh.cancel();
    this.renderQueued = true;
    window.setTimeout(() => {
      this.renderQueued = false;
      void this.render();
    }, 150);
  }

  /**
   * ボタンの書き込みが失敗したら知らせ、md の中身に合わせて描き直す（#84）。
   * 入力欄から足すときは redraw を false にする（描き直すと、打った文が消えるため）。
   */
  private safely<A extends unknown[]>(
    job: (...args: A) => Promise<void>,
    redraw = true
  ): (...args: A) => Promise<void> {
    return async (...args) => {
      try {
        await job(...args);
      } catch (error) {
        new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
        if (redraw) await this.afterWrite();
      }
    };
  }

  private async render(): Promise<void> {
    if (!this.bodyEl) {
      return;
    }
    // ドラッグ中に描き直すと動かしている行が消えるので、終わってからにする
    if (document.body.hasClass("lp-is-dragging")) {
      window.setTimeout(() => void this.render(), 300);
      return;
    }
    if (this.rendering) {
      this.pending = true;
      return;
    }
    this.rendering = true;
    try {
      const body = this.bodyEl;
      const scroll = this.contentEl.scrollTop;
      const fragment = createDiv();
      if (this.mode === "today") {
        await this.renderToday(fragment);
      } else if (this.mode === "week") {
        await this.renderWeek(fragment);
      } else if (this.mode === "goals") {
        // ミッションは目標の上に置く（長期で見直すものを1か所に）
        this.renderGoals(fragment);
        await this.renderMissionStrip(fragment);
      } else {
        await this.renderReview(fragment);
      }
      this.renderConflicts(fragment);
      const drafts = this.takeDrafts(body);
      // 衝突の知らせは見落とさないよう、見出しのすぐ下へ（#36）
      const alert = fragment.querySelector(".lp-cycle-alert");
      if (alert && fragment.children.length > 1) fragment.insertBefore(alert, fragment.children[1]);
      body.empty();
      body.appendChild(fragment);
      this.putDrafts(body, drafts);
      this.contentEl.scrollTop = this.scrollToTop ? 0 : scroll;
      this.scrollToTop = false;
      if (pendingScroll) {
        const target = body.querySelector<HTMLElement>(pendingScroll);
        if (target) {
          pendingScroll = null;
          target.scrollIntoView({ block: "start" });
        }
      }
      if (this.refocusAdd) {
        this.refocusAdd = false;
        body.querySelector<HTMLInputElement>(".lp-cycle-add input[type=text]")?.focus();
      }
    } catch (error) {
      this.showReadError(error);
    } finally {
      this.rendering = false;
      if (this.pending) {
        this.pending = false;
        void this.render();
      }
    }
  }

  /** 読み込みに失敗したとき、真っ白にせず理由と読み直すボタンを出す。前の表示があれば残す（#96） */
  private showReadError(error: unknown): void {
    if (!this.bodyEl) return;
    this.bodyEl.querySelector(".lp-read-error")?.remove();
    const box = createDiv({ cls: "lp-cycle-card lp-read-error" });
    box.createDiv({ cls: "lp-cycle-card-title", text: "読み込めませんでした" });
    box.createDiv({ cls: "lp-cycle-muted", text: error instanceof Error ? error.message : String(error) });
    const retry = box.createEl("button", { text: "読み直す" });
    retry.onclick = () => void this.render();
    this.bodyEl.prepend(box);
  }

  /** カードを1つ描く。その md だけ読めないときは、そのカードの所に知らせてほかは出す（#96） */
  private async part(parent: HTMLElement, label: string, job: (box: HTMLElement) => Promise<void>): Promise<void> {
    const box = createDiv();
    try {
      await job(box);
    } catch (error) {
      parent.createDiv({
        cls: "lp-cycle-card lp-cycle-muted lp-read-error",
        text: `「${label}」を読み込めませんでした：${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }
    parent.append(...Array.from(box.childNodes));
  }

  /**
   * 描き直しても書きかけを残す欄にする（#95）。値を入れ終えてから呼ぶ。key は画面の中で1つだけ。
   * 描き直すとき、最初の値から変わっていれば、同じ key の新しい欄へ写す。
   */
  private keepDraft(key: string, el: DraftField): void {
    el.dataset.draft = key;
    el.dataset.initial = draftValue(el);
  }

  /** 書けたあと、書きかけを空に戻す */
  private clearDraft(...els: DraftField[]): void {
    els.forEach((el) => {
      const initial = el.dataset.initial ?? "";
      if (el instanceof HTMLDetailsElement) el.open = initial === "open";
      else el.value = initial;
      el.dataset.sent = "true";
    });
  }

  private takeDrafts(body: HTMLElement): Map<string, { value: string; focus: [number, number] | null }> {
    const out = new Map<string, { value: string; focus: [number, number] | null }>();
    body.querySelectorAll<DraftField>("[data-draft]").forEach((el) => {
      const value = draftValue(el);
      const focused = document.activeElement === el && el instanceof HTMLInputElement && !el.dataset.sent;
      if (value === el.dataset.initial && !focused) return;
      const focus: [number, number] | null = focused ? [el.selectionStart ?? value.length, el.selectionEnd ?? value.length] : null;
      out.set(el.dataset.draft ?? "", { value, focus });
    });
    return out;
  }

  private putDrafts(body: HTMLElement, drafts: Map<string, { value: string; focus: [number, number] | null }>): void {
    if (drafts.size === 0) return;
    body.querySelectorAll<DraftField>("[data-draft]").forEach((el) => {
      const kept = drafts.get(el.dataset.draft ?? "");
      if (!kept) return;
      if (el instanceof HTMLDetailsElement) {
        el.open = kept.value === "open";
        return;
      }
      // 選んでいたものが無くなっていたら、最初の選択のままにする
      if (el instanceof HTMLSelectElement && !Array.from(el.options).some((o) => o.value === kept.value)) return;
      el.value = kept.value;
      if (kept.focus && el instanceof HTMLInputElement) {
        el.focus();
        el.setSelectionRange(...kept.focus);
      }
    });
  }

  private renderConflicts(parent: HTMLElement): void {
    const copies = this.service.conflictCopies(this.plugin.settings.storageDir);
    if (copies.length === 0) {
      return;
    }
    const box = parent.createDiv({ cls: "lp-cycle-alert" });
    box.createSpan({ text: `同期の衝突コピーが ${copies.length} 件あります：` });
    copies.slice(0, 5).forEach((file) => {
      const link = box.createEl("a", { text: file.basename, cls: "lp-cycle-link" });
      link.onclick = () => void this.openFile(file);
    });
  }

  // ---------- 共通の部品 ----------

  private header(parent: HTMLElement, title: string, sub: string, onPrev: () => void, onNext: () => void, onNow: () => void, nowLabel: string): void {
    const head = parent.createDiv({ cls: "lp-cycle-head" });
    const text = head.createDiv({ cls: "lp-cycle-head-text" });
    text.createDiv({ cls: "lp-cycle-title", text: title });
    if (sub) {
      text.createDiv({ cls: "lp-cycle-sub", text: sub });
    }
    const nav = head.createDiv({ cls: "lp-cycle-stepper" });
    const prev = nav.createEl("button", { text: "‹", attr: { "aria-label": "前へ" } });
    prev.onclick = onPrev;
    const now = nav.createEl("button", { text: nowLabel, cls: "lp-cycle-now" });
    now.onclick = onNow;
    const next = nav.createEl("button", { text: "›", attr: { "aria-label": "次へ" } });
    next.onclick = onNext;
  }

  private ring(parent: HTMLElement, rate: number | null, size = 84): void {
    const tone = rateTone(rate);
    const wrap = parent.createDiv({ cls: `lp-cycle-ring is-${tone}` });
    wrap.style.setProperty("--lp-ring-size", `${size}px`);
    wrap.style.setProperty("--lp-ring-value", `${rate ?? 0}`);
    wrap.createDiv({ cls: "lp-cycle-ring-label", text: rate === null ? "—" : `${rate}%` });
  }

  private bar(parent: HTMLElement, done: number, total: number): void {
    const rate = total > 0 ? Math.round((done / total) * 100) : null;
    const wrap = parent.createDiv({ cls: `lp-cycle-bar is-${rateTone(rate)}` });
    const fill = wrap.createDiv({ cls: "lp-cycle-bar-fill" });
    fill.style.width = `${rate ?? 0}%`;
  }

  private goalPill(parent: HTMLElement, name: string): void {
    const pill = parent.createEl("a", { cls: "lp-cycle-pill", text: name });
    pill.onclick = (event) => {
      event.stopPropagation();
      this.openGoal(name);
    };
  }

  /**
   * 目標の名前をタップしたとき：目標タブと同じ編集画面を開く（md の生の画面へ飛ばさない。
   * md は目標タブの ⋯ メニューの「md を開く」から）。目標でないリンクは md を開く。
   */
  private openGoal(name: string): void {
    const all = this.service.listGoals();
    const file = this.app.metadataCache.getFirstLinkpathDest(name, "");
    // 名前で見つからなくても、リンク先のファイルが目標なら編集画面にする
    const goal = all.find((g) => g.name === name) ?? (file ? all.find((g) => g.file.path === file.path) : undefined);
    if (goal) {
      this.editGoal(goal, all);
      return;
    }
    if (file) void this.openFile(file);
  }

  /** 土台の md をそのまま開く。無ければ作らない（開いただけで作らない決まり。#39） */
  private async editDoc(path: string, label: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`${label}の md はまだありません。画面で書くと、そのときに作ります`);
      return;
    }
    await this.openFile(file);
  }

  private async openFile(file: TFile): Promise<void> {
    await this.app.workspace.getLeaf("tab").openFile(file);
  }

  private stripLinks(text: string): string {
    return text
      .replace(/[（(]\s*\[\[[^\]]+\]\]\s*[）)]/g, "")
      .replace(/\[\[([^\]|#]+)(?:[#|]([^\]]*))?\]\]/g, (_m, target, alias) => alias || target)
      .trim();
  }

  private activeSubGoals(goals: GoalRecord[], week: string): GoalRecord[] {
    return goals.filter((g) => g.kind === "小目標" && g.status === "進行中" && g.week === week);
  }

  // ---------- タスク全体（かんばん） ----------

  private freeTaskPath(): string {
    return normalizePath(`${this.service.root}/タスク.md`);
  }

  /** プールのタスクを全部集める（進行中の目標のタスク案 ＋ 目標なしのタスク.md） */
  private async collectPool(): Promise<BoardTask[]> {
    const out: BoardTask[] = [];
    const goals = this.service.listGoals().filter((g) => g.status === "進行中");
    for (const goal of goals) {
      const content = await this.app.vault.cachedRead(goal.file);
      readPoolTasks(content, GOAL_TASK_HEADING).forEach((t) =>
        out.push({ ...t, goal, path: goal.file.path, heading: GOAL_TASK_HEADING })
      );
    }
    const free = this.app.vault.getAbstractFileByPath(this.freeTaskPath());
    if (free instanceof TFile) {
      readPoolTasks(await this.app.vault.cachedRead(free), FREE_TASK_HEADING).forEach((t) =>
        out.push({ ...t, goal: null, path: free.path, heading: FREE_TASK_HEADING })
      );
    }
    return out;
  }

  /** タスクの md を書き換える（無ければ create=true のときだけ作る）。書けなければ false */
  private async editPool(path: string, fn: (c: string) => string | null, create = false): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(path);
    let ok = true;
    if (file instanceof TFile) {
      await this.app.vault.process(file, (c) => {
        const next = fn(c);
        if (next === null) ok = false;
        return next ?? c;
      });
      return ok;
    }
    if (!create) return false;
    const next = fn("# タスク（目標なし）\n");
    if (next === null) return false;
    await this.service.ensureFolder(path);
    await this.app.vault.create(path, next);
    return true;
  }

  /** 今日に入れたタスクがプールにあれば「やる」にする */
  private async markPoolTodo(text: string, goalName: string): Promise<void> {
    const g = goalName ? this.service.listGoals().find((x) => x.name === goalName) : null;
    if (goalName && !g) return;
    const path = g ? g.file.path : this.freeTaskPath();
    const heading = g ? GOAL_TASK_HEADING : FREE_TASK_HEADING;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const hits = readPoolTasks(await this.app.vault.cachedRead(file), heading).filter((t) => t.text === text);
    // 同じ名前が2つ以上あるときはどれか分からないので触らない（#41）
    if (hits.length === 1 && hits[0].status === "pool") {
      const hit = hits[0];
      await this.editPool(path, (c) => setPoolTaskStatus(c, heading, hit, "todo"));
    }
  }

  /** 今日のタスクのチェックを、プールの同じタスクにも反映する */
  private async syncPoolFromDaily(dailyText: string, done: boolean): Promise<void> {
    const { text, goal } = splitDailyTask(dailyText);
    let path = "";
    let heading = GOAL_TASK_HEADING;
    if (goal) {
      const g = this.service.listGoals().find((x) => x.name === goal);
      if (!g) return;
      path = g.file.path;
    } else {
      path = this.freeTaskPath();
      heading = FREE_TASK_HEADING;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const hits = readPoolTasks(await this.app.vault.cachedRead(file), heading).filter((t) => t.text === text);
    if (hits.length !== 1) return; // 同じ名前が2つあるときはどちらか分からないので触らない
    const hit = hits[0];
    if (done && hit.status !== "done") await this.editPool(path, (c) => setPoolTaskStatus(c, heading, hit, "done"));
    if (!done && hit.status === "done") await this.editPool(path, (c) => setPoolTaskStatus(c, heading, hit, "todo"));
  }

  private async renderTaskBoard(parent: HTMLElement): Promise<void> {
    const settings = this.plugin.settings;
    const all = await this.collectPool();
    const week = isoWeek(new Date());
    const { filter, shown, goalNames } = selectBoardTasks(all, settings.taskBoardFilter, week);
    if (filter !== settings.taskBoardFilter) {
      settings.taskBoardFilter = filter;
      await this.plugin.saveSettings().catch(() => new Notice("絞り込みの解除を保存できませんでした"));
    }

    // 足す・絞り込む
    const tools = parent.createDiv({ cls: "lp-cycle-card lp-board-tools" });
    const goals = this.service
      .listGoals()
      .filter((g) => g.status === "進行中")
      .sort((a, b) => goalLevel(a.kind) - goalLevel(b.kind) || a.name.localeCompare(b.name, "ja"));
    const addRow = tools.createDiv({ cls: "lp-board-add" });
    const input = addRow.createEl("input", { type: "text", attr: { placeholder: "やることをプールに足す" } });
    const goalSelect = addRow.createEl("select");
    goalSelect.createEl("option", { value: "", text: "目標なし" });
    goals.forEach((g) => goalSelect.createEl("option", { value: g.name, text: `${g.name}（${g.kind}）` }));
    if (filter && !filter.startsWith("__") && goals.some((g) => g.name === filter)) goalSelect.value = filter;
    this.keepDraft("board-text", input);
    this.keepDraft("board-goal", goalSelect);
    const addBtn = addRow.createEl("button", { text: "追加", cls: "mod-cta" });
    const submit = this.safely(async () => {
      const text = input.value.trim();
      if (!text) return;
      const goal = goals.find((g) => g.name === goalSelect.value);
      const ok = goal
        ? await this.editPool(goal.file.path, (c) => addPoolTask(c, GOAL_TASK_HEADING, text))
        : await this.editPool(this.freeTaskPath(), (c) => addPoolTask(c, FREE_TASK_HEADING, text), true);
      if (ok) this.clearDraft(input, goalSelect);
      else new Notice("足せませんでした");
      await this.afterWrite();
    }, false);
    addBtn.onclick = () => void submit();
    input.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) void submit();
    };
    const filterRow = tools.createDiv({ cls: "lp-board-filter" });
    filterRow.createSpan({ cls: "lp-cycle-muted", text: "表示" });
    const fsel = filterRow.createEl("select");
    fsel.createEl("option", { value: "", text: "すべて" });
    fsel.createEl("option", { value: "__week__", text: "今週の小目標" });
    fsel.createEl("option", { value: "__none__", text: "目標なし" });
    Array.from(goalNames)
      .sort((a, b) => a.localeCompare(b, "ja"))
      .forEach((n) => fsel.createEl("option", { value: n, text: n }));
    fsel.value = filter;
    fsel.onchange = async () => {
      settings.taskBoardFilter = fsel.value;
      await this.plugin.saveSettings();
      void this.render();
    };
    filterRow.createSpan({ cls: "lp-cycle-muted", text: "保留中の目標のタスクは出しません" });

    // 列（スマホでは縦に積む。進行中を先頭に、完了は最初は閉じる）
    const columns: Array<[TaskStatus, string, boolean]> = [
      ["doing", "進行中", true],
      ["todo", "やる", true],
      ["pool", "プール", true],
      ["done", "完了", false],
    ];
    const board = parent.createDiv({ cls: "lp-task-board" });
    columns.forEach(([status, label, defaultOpen]) => {
      const items = shown.filter((t) => t.status === status);
      // 空の「進行中」「やる」は見出しだけにして、プールを上に寄せる（スマホで画面の外に出ないように）
      const emptyAuto = items.length === 0 && status !== "pool";
      const col = board.createEl("details", { cls: `lp-cycle-card lp-board-col is-${status}${emptyAuto ? " is-empty" : ""}` });
      col.open = emptyAuto ? false : (settings.taskBoardOpen[status] ?? defaultOpen);
      // 開いた状態で描いたときも toggle が届くので、変わったときだけ保存する（#103）
      let shownOpen = col.open;
      col.addEventListener("toggle", () => {
        if (emptyAuto || col.open === shownOpen) return;
        shownOpen = col.open;
        settings.taskBoardOpen = { ...settings.taskBoardOpen, [status]: col.open };
        void this.plugin.saveSettings();
      });
      const head = col.createEl("summary", { cls: "lp-cycle-card-head" });
      const chev = head.createSpan({ cls: "lp-board-chev" });
      setIcon(chev, "chevron-right");
      head.createSpan({ cls: "lp-cycle-card-title", text: label });
      head.createSpan({ cls: "lp-cycle-count", text: String(items.length) });
      const list = col.createDiv({ cls: "lp-board-list" });
      if (items.length === 0) {
        list.createDiv({ cls: "lp-cycle-empty", text: status === "pool" ? "上の欄から足せます" : "なし" });
      }
      items.forEach((task) => {
        const card = list.createEl("button", { cls: "lp-board-card" });
        card.createDiv({ cls: "lp-board-card-text", text: task.text });
        card.createDiv({ cls: "lp-board-card-goal", text: task.goal ? task.goal.name : "目標なし" });
        card.onclick = async (event) => {
          // 押したときの今日の日次で、もう入っているかを見る（日付をまたいでも古い判定を使わない）
          const today = (await this.service.readDaily(toDateKey(new Date()))).tasks;
          this.taskBoardMenu(task, event, today.some((t) => !t.moved && this.sameTask(t.text, task)));
        };
      });
    });
  }

  private taskBoardMenu(task: BoardTask, event: MouseEvent, inToday = false): void {
    const menu = new Menu();
    const setStatus = this.safely(async (status: TaskStatus) => {
      const ok = await this.editPool(task.path, (c) => setPoolTaskStatus(c, task.heading, task, status));
      if (!ok) new Notice("行がほかで変わっていました。読み直します");
      else if (status === "done") await this.checkTodayTask(task, true);
      else if (task.status === "done") await this.checkTodayTask(task, false);
      await this.afterWrite();
    });
    if (task.status !== "done" && !inToday) {
      menu.addItem((i) =>
        i
          .setTitle("今日のタスクに入れる")
          .setIcon("calendar-plus")
          .onClick(this.safely(async () => {
            const todayKey = toDateKey(new Date());
            const daily = await this.service.readDaily(todayKey);
            const exists = daily.tasks.some((t) => !t.moved && this.sameTask(t.text, task));
            if (exists) {
              new Notice("今日のタスクにもう入っています");
            } else {
              await this.service.addTask(todayKey, task.goal ? `${task.text}（[[${task.goal.name}]]）` : task.text);
              new Notice("今日のタスクに入れました");
            }
            if (task.status === "pool") await setStatus("todo");
            else await this.afterWrite();
          }))
      );
    }
    const labels: Array<[TaskStatus, string, string]> = [
      ["doing", "進行中にする", "play"],
      ["todo", "やるにする", "circle"],
      ["pool", "プールに戻す", "inbox"],
      ["done", "完了にする", "check"],
    ];
    labels
      .filter(([s]) => s !== task.status)
      .forEach(([s, title, icon]) => menu.addItem((i) => i.setTitle(title).setIcon(icon).onClick(() => void setStatus(s))));
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("名前を直す")
        .setIcon("pencil")
        .onClick(() =>
          new RowEditModal(
            this.app,
            "タスクを直す",
            [{ label: "やること", type: "text" }],
            [task.text],
            async ([text]) => {
              if (!text.trim()) return false;
              const ok = await this.editPool(task.path, (c) => renamePoolTask(c, task.heading, task, text));
              if (!ok) new Notice("行がほかで変わっていて保存できませんでした。入力は残してあります");
              await this.afterWrite();
              return ok;
            },
            async () => {
              const ok = await this.editPool(task.path, (c) => removePoolTask(c, task.heading, task));
              if (!ok) new Notice("行がほかで変わっていました。読み直します");
              await this.afterWrite();
              return ok;
            }
          ).open()
        )
    );
    menu.addItem((i) =>
      i
        .setTitle(task.goal ? "目標の md を開く" : "タスク.md を開く")
        .setIcon("file-text")
        .onClick(() => {
          const f = this.app.vault.getAbstractFileByPath(task.path);
          if (f instanceof TFile) void this.openFile(f);
        })
    );
    menu.showAtMouseEvent(event);
  }

  /** 日次のタスクが、かんばんのこのタスクと同じか（本文と目標の両方で見る） */
  private sameTask(dailyText: string, task: BoardTask): boolean {
    const d = splitDailyTask(dailyText);
    return d.text === task.text && d.goal === (task.goal?.name ?? "");
  }

  /** かんばんで完了にした／完了を外したら、今日のタスクの同じ行のチェックも合わせる */
  private async checkTodayTask(task: BoardTask, done: boolean): Promise<void> {
    const daily = await this.service.readDaily(toDateKey(new Date()));
    if (!daily.file) return;
    // 今日に同じタスクがちょうど1つのときだけ合わせる（#41）
    const same = daily.tasks.filter((t) => !t.moved && this.sameTask(t.text, task));
    if (same.length === 1 && same[0].done !== done) await this.service.toggleTask(daily.file, same[0], done);
  }

  // ---------- 今日 ----------

  private async renderToday(parent: HTMLElement): Promise<void> {
    const dateKey = toDateKey(this.date);
    const todayKey = toDateKey(new Date());
    const daily = await this.service.readDaily(dateKey);
    const stats = dayStats(daily.tasks);
    const week = isoWeek(this.date);
    const care = daily.mode === "メンケア";
    this.header(
      parent,
      `${this.date.getMonth() + 1}月${this.date.getDate()}日（${WEEKDAY[this.date.getDay()]}）`,
      dateKey === todayKey ? `今日 ・ ${week}` : week,
      () => this.moveDay(-1),
      () => this.moveDay(1),
      () => {
        this.date = new Date();
        void this.render();
      },
      "今日"
    );

    // 今日 ／ タスク全体（かんばん）。毎回ここだけ見ればいいように、今日タブで切り替える
    const seg = parent.createDiv({ cls: "lp-cycle-seg lp-today-seg", attr: { role: "tablist" } });
    for (const [value, label] of [
      ["today", "今日"],
      ["board", "タスク全体"],
    ] as const) {
      const active = this.plugin.settings.todayMode === value;
      const b = seg.createEl("button", { text: label, cls: active ? "is-active" : "" });
      b.setAttr("aria-pressed", String(active));
      b.onclick = async () => {
        if (this.plugin.settings.todayMode === value) return;
        this.plugin.settings.todayMode = value;
        await this.plugin.saveSettings();
        this.scrollToTop = true;
        void this.render();
      };
    }
    if (this.plugin.settings.todayMode === "board") {
      await this.renderTaskBoard(parent);
      return;
    }

    // 今月のテーマ（あれば小さく1行。書き換えは今週タブ）
    const theme = ((await this.readSharedDoc()).monthThemes[getMonthKey(this.date)] ?? "").trim();
    if (theme) {
      const line = parent.createEl("button", { cls: "lp-today-theme" });
      line.createSpan({ cls: "lp-theme-label", text: `${this.date.getMonth() + 1}月のテーマ` });
      line.createSpan({ cls: "lp-today-theme-text", text: theme });
      line.onclick = () => void this.plugin.navigateToTarget({ type: "view", viewType: "lifeplanner-cycle-week" }, this.leaf);
    }

    // メンケアの日は数字より先に言葉を出す
    if (care) {
      const banner = parent.createDiv({ cls: "lp-cycle-card lp-cycle-care" });
      banner.createDiv({ cls: "lp-cycle-care-title", text: "今日はゆっくりで大丈夫" });
      banner.createDiv({ cls: "lp-cycle-note", text: daily.note || "できることを1つだけ。持ち越しには手をつけなくてかまいません。" });
    }

    const hero = parent.createDiv({ cls: "lp-cycle-card lp-cycle-hero is-compact" });
    this.ring(hero, stats.rate, care ? 44 : 56);
    const summary = hero.createDiv({ cls: "lp-cycle-hero-text" });
    summary.createDiv({
      cls: "lp-cycle-hero-count",
      text:
        stats.planned > 0
          ? `${stats.done} / ${stats.planned} 件 完了`
          : daily.tasks.some((t) => t.moved)
            ? "残りは明日へ回しました"
            : "まだ0件。1つだけ足してみましょう",
    });

    const goals = this.service.listGoals();
    const subGoals = this.activeSubGoals(goals, week);
    const weekDailies = await Promise.all(
      weekDays(this.date).map((day) => this.service.readDaily(toDateKey(day)))
    );
    const usedThisWeek = new Set(
      weekDailies.flatMap((record) => record.tasks).map((task) => this.stripLinks(task.text))
    );

    const sections: Array<[string, "today" | "carried"]> = [
      ["今日のタスク", "today"],
      ["持ち越し", "carried"],
    ];
    sections.forEach(([title, key]) => {
      const tasks = daily.tasks.filter((task) => task.section === key);
      if (key === "carried" && tasks.length === 0) {
        return;
      }
      // 完了したものは下へ
      tasks.sort((a, b) => Number(a.done || a.moved) - Number(b.done || b.moved));
      const card = parent.createDiv({ cls: "lp-cycle-card" });
      const h = card.createDiv({ cls: "lp-cycle-card-head" });
      h.createSpan({ cls: "lp-cycle-card-title", text: title });
      const st = dayStats(tasks); // 明日へ回したもの（[>]）は数えない
      h.createSpan({ cls: "lp-cycle-count", text: `${st.done}/${st.planned}` });
      if (key === "carried" && care) {
        card.createDiv({ cls: "lp-cycle-muted", text: "今日は手をつけなくてよい" });
      }
      if (tasks.length === 0) {
        card.createDiv({ cls: "lp-cycle-empty", text: "まだありません。下の欄から足せます。" });
      }
      const list = card.createDiv({ cls: "lp-cycle-tasks" });
      tasks.forEach((task) => this.taskRow(list, daily, task));
      if (key === "today") {
        this.renderAddTask(card, dateKey, subGoals, usedThisWeek, daily.tasks);
      }
    });

    // 今日のタスクの次に、習慣・約束（毎日触るものを上に）。Inbox は件数だけ（振り分けは今週タブ）
    await this.part(parent, "習慣", (box) => this.renderHabitsToday(box, this.date));
    await this.part(parent, "約束", (box) => this.renderPromises(box));
    await this.part(parent, "Inbox", (box) => this.renderInboxCount(box));
    this.renderNote(parent, dateKey, daily.note);
    // 週のストリップ（ほかの日へ移る）は最後に
    this.renderWeekStrip(parent, this.date);

    if (daily.file) {
      const open = parent.createEl("a", { cls: "lp-cycle-link lp-cycle-foot", text: "この日のファイルを開く" });
      open.onclick = () => void this.openFile(daily.file as TFile);
    }
  }

  /** 今日タブ：日次の「## ひとこと」。タップで書く・直す（以前の週間計画の一言メモの代わり） */
  private renderNote(parent: HTMLElement, dateKey: string, note: string): void {
    const card = parent.createEl("button", { cls: "lp-cycle-card lp-note-card" });
    card.createSpan({ cls: "lp-cycle-card-title", text: "ひとこと" });
    card.createSpan({ cls: `lp-note-text${note ? "" : " is-empty"}`, text: note || "気づいたこと・気分を書く" });
    card.onclick = () =>
      new RowEditModal(
        this.app,
        "ひとこと",
        [{ label: "この日のひとこと", type: "textarea", placeholder: "気づいたこと・気分・明日へのメモ" }],
        [note],
        async ([text]) => {
          const ok = await this.service.setNote(dateKey, text, note);
          if (!ok) new Notice("ひとことがほかで変わっていたので保存していません。入力は残してあります（閉じて開き直すと最新が見えます）");
          await this.afterWrite();
          return ok;
        }
      ).open();
  }

  private taskRow(list: HTMLElement, daily: DailyRecord, task: DailyRecord["tasks"][number]): void {
    // 締めた日の済んでいない行は、夜に翌日の持ち越しへ写してある（数えるときは「できなかった」）
    const carriedOver = daily.settled && !task.done && !task.moved;
    const row = list.createDiv({
      cls: `lp-cycle-task${task.done ? " is-done" : ""}${task.moved ? " is-moved" : ""}`,
    });
    const label = row.createEl("label", { cls: "lp-cycle-task-main" });
    if (task.moved) {
      label.createSpan({ cls: "lp-cycle-moved-mark", text: "→" });
    } else {
      const box = label.createEl("input", { type: "checkbox" });
      box.checked = task.done;
      box.onchange = this.safely(async () => {
        if (!daily.file) {
          return;
        }
        const ok = await this.service.toggleTask(daily.file, task, box.checked);
        if (!ok) {
          new Notice("ファイルが別の場所で変わっていたので、表示を読み直します");
        } else if (toDateKey(this.date) === toDateKey(new Date())) {
          // 今日の分だけかんばんに合わせる（過去の日のチェックで今の状態を変えない）
          await this.syncPoolFromDaily(task.text, box.checked);
        }
        await this.afterWrite();
      });
    }
    const text = label.createDiv({ cls: "lp-cycle-task-text" });
    text.createSpan({ text: this.stripLinks(task.text) || task.text });
    if (task.moved) {
      text.createSpan({ cls: "lp-cycle-muted", text: " 明日へ回した" });
    } else if (carriedOver) {
      text.createSpan({ cls: "lp-cycle-muted", text: " 翌日へ持ち越し済み" });
    }
    // 小目標そのものの行（文＝小目標名）は名前を二重に出さず、印だけ付ける
    const goalLine = task.links.find((link) => isGoalDayTask(task, link));
    if (goalLine) {
      text.createSpan({ cls: "lp-cycle-goal-mark", text: "小目標" });
    } else {
      task.links.forEach((link) => this.goalPill(text, link));
    }
    // 明日へ回したのを押し間違えたとき、その場で戻す（締めた日は夜に写してあるので出さない）
    if (task.moved && daily.file && !daily.settled) {
      const actions = row.createDiv({ cls: "lp-cycle-task-actions" });
      const undo = actions.createEl("button", {
        cls: "lp-cycle-icon-btn",
        attr: { "aria-label": "明日へ回したのを戻す", title: "明日へ回したのを戻す" },
      });
      setIcon(undo, "undo");
      undo.onclick = this.safely(async () => {
        const result = await this.service.undoMoveToNextDay(daily.file as TFile, daily.dateKey, task);
        if (result === "blocked") new Notice("翌日の側で済み・明日へにしてあるので、戻しませんでした");
        else if (result === "failed") new Notice("戻せませんでした。表示を読み直します");
        await this.afterWrite();
      });
      return;
    }
    if (task.done || task.moved || !daily.file) {
      return;
    }
    const actions = row.createDiv({ cls: "lp-cycle-task-actions" });
    // 締めた日の行は夜に翌日へ写してあるので、明日へは出さない（二重になるため）
    if (!carriedOver) {
      const later = actions.createEl("button", { cls: "lp-cycle-icon-btn", attr: { "aria-label": "明日へ回す", title: "明日へ回す" } });
      setIcon(later, "chevrons-right");
      later.onclick = this.safely(async () => {
        const ok = await this.service.moveToNextDay(daily.file as TFile, daily.dateKey, task);
        if (!ok) {
          new Notice("移せませんでした。表示を読み直します");
        } else {
          new Notice("明日へ回しました（行の右の戻すボタンで取り消せます）");
        }
        await this.afterWrite();
      });
    }
    // 消すは「…」の中へ（明日へと隣どうしで押し間違えないように。#42）
    const more = actions.createEl("button", { cls: "lp-cycle-icon-btn", attr: { "aria-label": "ほかの操作", title: "ほかの操作" } });
    setIcon(more, "more-horizontal");
    more.onclick = (event) => {
      const menu = new Menu();
      const sub = goalLine ? this.service.listGoals().find((g) => g.name === goalLine && g.kind === "小目標") : undefined;
      if (goalLine) {
        menu.addItem((m) => m.setTitle("小目標を開く").setIcon("target").onClick(() => this.openGoal(goalLine)));
      }
      if (sub && sub.status === "進行中") {
        menu.addItem((m) =>
          m
            .setTitle("小目標を完了にする")
            .setIcon("check-circle")
            .onClick(this.safely(async () => {
              const removed = await this.service.setGoalStatus(sub, "完了");
              new Notice(`「${sub.name}」を完了にしました（今週タブの「この週に完了した小目標」から戻せます）${removedNote(removed)}`);
              await this.afterWrite();
            }))
        );
      }
      menu.addItem((m) =>
        m
          .setTitle("消す")
          .setIcon("trash-2")
          .setWarning(true)
          .onClick(this.safely(async () => {
            if (!window.confirm(`「${this.stripLinks(task.text)}」を消しますか？`)) {
              return;
            }
            const ok = await this.service.removeTask(daily.file as TFile, task);
            if (!ok) new Notice("消せませんでした（ほかで変わったか、同じ文が2つ以上あります）。表示を読み直します");
            await this.afterWrite();
          }))
      );
      menu.showAtMouseEvent(event);
    };
  }

  private renderAddTask(
    parent: HTMLElement,
    dateKey: string,
    subGoals: GoalRecord[],
    used: Set<string>,
    dayTasks: DailyRecord["tasks"]
  ): void {
    const add = parent.createDiv({ cls: "lp-cycle-add" });
    const row = add.createDiv({ cls: "lp-cycle-add-row" });
    const input = row.createEl("input", {
      type: "text",
      attr: { placeholder: "1〜2日で終わるタスクを追加" },
    });
    // 書きかけは描き直しても残す（同期や保存失敗で消さない。PR #48 レビュー）
    input.value = this.addDraft;
    input.addEventListener("input", () => {
      this.addDraft = input.value;
    });
    const select = row.createEl("select");
    select.createEl("option", { value: "", text: "小目標なし" });
    subGoals.forEach((goal) => select.createEl("option", { value: goal.name, text: goal.name }));
    this.keepDraft("today-goal", select);
    const button = row.createEl("button", { text: "追加", cls: "mod-cta" });
    let busy = false;
    const submit = async (value: string, goal: string) => {
      const trimmed = value.trim();
      if (!trimmed || busy) {
        return;
      }
      // 保存中は次を受け付けない（連打で二重にしない。#41）
      busy = true;
      add.addClass("is-busy");
      input.readOnly = true;
      try {
        const added = await this.service.addTask(dateKey, goal ? `${trimmed}（[[${goal}]]）` : trimmed);
        if (!added) new Notice("同じタスクがもうこの日にあります（まだ済んでいないもの）");
        else await this.markPoolTodo(trimmed, goal);
        // 入力欄から足したときだけ欄を空にする（チップから足したときは書きかけを残す）
        if (input.value.trim() === trimmed) {
          input.value = "";
          this.addDraft = "";
          this.clearDraft(select);
        }
        this.refocusAdd = true;
      } catch (error) {
        new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        busy = false;
        input.readOnly = false;
        await this.afterWrite();
      }
    };
    button.onclick = () => void submit(input.value, select.value);
    input.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        void submit(input.value, select.value);
      }
    };

    if (subGoals.length === 0) {
      return;
    }
    // 小目標そのものを1タップでこの日に入れる（タスクを書き起こさなくてよいように。まだ入っていないものだけ）
    const goalChips = add.createDiv({ cls: "lp-cycle-chips lp-goal-chips" });
    const freeGoals = subGoals.filter((goal) => goalDayState(dayTasks, goal.name) === "none");
    if (freeGoals.length > 0) {
      goalChips.createDiv({ cls: "lp-cycle-chips-label", text: "今週の小目標をこの日に入れる" });
      freeGoals.forEach((goal) => {
        const chip = goalChips.createEl("button", { cls: "lp-cycle-chip is-goal", text: `＋ ${goal.name}` });
        chip.onclick = async () => {
          if (busy) return;
          busy = true;
          add.addClass("is-busy");
          try {
            await this.service.assignGoalToDay(dateKey, goal.name);
          } catch (error) {
            new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
          } finally {
            busy = false;
            this.refocusAdd = false;
            await this.afterWrite();
          }
        };
      });
    }

    // 小目標に書いたタスク案から1タップで足す
    const existing = used;
    const chips = add.createDiv({ cls: "lp-cycle-chips" });
    void Promise.all(subGoals.map(async (goal) => ({ goal, items: await this.service.candidates(goal) }))).then(
      (groups) => {
        let count = 0;
        groups.forEach(({ goal, items }) => {
          items
            .filter((item) => !existing.has(item))
            .slice(0, 4)
            .forEach((item) => {
              count += 1;
              const chip = chips.createEl("button", { cls: "lp-cycle-chip", text: `＋ ${item}` });
              chip.setAttr("title", goal.name);
              chip.onclick = () => {
                this.refocusAdd = false;
                void submit(item, goal.name);
              };
            });
        });
        if (count > 0) {
          chips.prepend(createDiv({ cls: "lp-cycle-chips-label", text: "今週の小目標のタスク案" }));
        }
      }
    ).catch(() => chips.createDiv({ cls: "lp-cycle-chips-label", text: "タスク案を読み込めませんでした" }));
  }

  private moveDay(delta: number): void {
    this.date = addDays(this.date, delta);
    void this.render();
  }

  private renderWeekStrip(parent: HTMLElement, base: Date): void {
    const strip = parent.createDiv({ cls: "lp-cycle-strip" });
    const todayKey = toDateKey(new Date());
    const selected = toDateKey(base);
    weekDays(base).forEach((day) => {
      const key = toDateKey(day);
      const cell = strip.createEl("button", {
        cls: `lp-cycle-day${key === selected ? " is-selected" : ""}${key === todayKey ? " is-today" : ""}`,
      });
      cell.createDiv({ cls: "lp-cycle-day-name", text: WEEKDAY[day.getDay()] });
      cell.createDiv({ cls: "lp-cycle-day-num", text: String(day.getDate()) });
      const meter = cell.createDiv({ cls: "lp-cycle-day-meter" });
      void this.service.readDaily(key).then((record) => {
        const stats = dayStats(record.tasks);
        meter.addClass(`is-${rateTone(stats.rate)}`);
        if (record.mode === "メンケア") {
          cell.addClass("is-care");
          cell.createDiv({ cls: "lp-cycle-day-care", text: "ケア" });
        }
        const fill = meter.createDiv({ cls: "lp-cycle-day-fill" });
        fill.style.width = `${stats.rate ?? 0}%`;
        cell.setAttr("title", stats.planned ? `${stats.done}/${stats.planned}` : "なし");
      }).catch(() => cell.setAttr("title", "読み込めませんでした"));
      cell.onclick = () => {
        this.date = day;
        if (this.mode === "today") {
          void this.render();
        }
      };
    });
  }

  // ---------- Inbox（思いつきを入れて、目標・小目標・今日へ振り分ける） ----------

  private inboxPath(): string {
    return resolveLifePlannerPath("Inbox", this.plugin.settings.storageDir);
  }

  private async readInboxFile(): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(this.inboxPath());
    return file instanceof TFile ? this.app.vault.read(file) : "";
  }

  private async editInbox(fn: (content: string) => string | null): Promise<boolean> {
    const path = this.inboxPath();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      const next = fn("");
      if (next === null) return false;
      await this.service.ensureFolder(path);
      await this.app.vault.create(path, next);
      return true;
    }
    let ok = true;
    await this.app.vault.process(file, (content) => {
      const next = fn(content);
      if (next === null) {
        ok = false;
        return content;
      }
      return next;
    });
    return ok;
  }

  /** 振り分けた記録を残す（<サイクル>/_system/Inbox の振り分け.md に追記） */
  private async logInbox(text: string, where: string): Promise<void> {
    const path = normalizePath(`${this.plugin.settings.cycleDir}/_system/Inbox の振り分け.md`);
    const line = `- ${toDateKey(new Date())} ${text.replace(/\r?\n/g, " ")} → ${where}`;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.vault.process(file, (c) => `${c.replace(/\s*$/, "")}\n${line}\n`);
      return;
    }
    await this.service.ensureFolder(path);
    await this.app.vault.create(path, `# Inbox の振り分け\n\n${line}\n`);
  }

  private inboxOpen = false;

  /** 今日タブ：Inbox の件数だけ。タップで今週タブ（振り分け）へ。 */
  private async renderInboxCount(parent: HTMLElement): Promise<void> {
    const n = readInbox(await this.readInboxFile()).length;
    if (n === 0) return;
    const b = parent.createEl("button", { cls: "lp-cycle-card lp-inbox-count" });
    b.createSpan({ cls: "lp-cycle-card-title", text: "Inbox" });
    b.createSpan({ cls: "lp-cycle-muted", text: `${n}件 ・ 今週タブで振り分け` });
    const icon = b.createSpan({ cls: "lp-inbox-more" });
    setIcon(icon, "chevron-right");
    b.onclick = () => {
      // 今週タブを開いたら、振り分けの欄まで下げる
      pendingScroll = ".lp-inbox-card";
      void this.plugin.navigateToTarget({ type: "view", viewType: "lifeplanner-cycle-week" }, this.leaf);
    };
  }

  /** どのタブからでも Inbox に入れる（上のタブの横の「＋」）。 */
  private openCapture(initial = ""): void {
    const view = this;
    class Capture extends Modal {
      private closed = false;
      onOpen() {
        this.modalEl.addClass("lp-capture-modal");
        this.titleEl.setText("Inbox に入れる");
        const input = this.contentEl.createEl("input", {
          type: "text",
          cls: "lp-capture-input",
          attr: { placeholder: "思いついたことを1行で（振り分けは今週タブで）" },
        });
        input.value = initial;
        const row = this.contentEl.createDiv({ cls: "lp-capture-actions" });
        const ok = row.createEl("button", { text: "入れる", cls: "mod-cta" });
        const submit = async () => {
          const text = input.value.trim();
          if (!text || ok.disabled) return;
          ok.disabled = true;
          input.readOnly = true;
          try {
            await view.editInbox((c) => addInboxLine(c, text));
          } catch {
            new Notice("Inbox に保存できませんでした。保存先を確認してください。入力は残してあります");
            // 保存中に Esc などで閉じていたら、入力を入れて開き直す
            if (this.closed) {
              view.openCapture(text);
              return;
            }
            ok.disabled = false;
            input.readOnly = false;
            input.focus();
            return;
          }
          new Notice("Inbox に入れました");
          if (!this.closed) this.close();
          await view.afterWrite();
        };
        ok.onclick = () => void submit();
        input.onkeydown = (event) => {
          if (event.key === "Enter" && !event.isComposing) void submit();
        };
        window.setTimeout(() => input.focus(), 50);
      }
      onClose() {
        this.closed = true;
        this.contentEl.empty();
      }
    }
    new Capture(this.app).open();
  }

  private async renderInbox(parent: HTMLElement, _dateKey: string, subGoals: GoalRecord[]): Promise<void> {
    const items = readInbox(await this.readInboxFile());
    const card = parent.createDiv({ cls: "lp-cycle-card lp-inbox-card" });
    const head = card.createDiv({ cls: "lp-cycle-card-head" });
    head.createSpan({ cls: "lp-cycle-card-title", text: "Inbox" });
    head.createSpan({ cls: "lp-cycle-count", text: `${items.length}件` });
    // 入れるのは上のタブの「＋」に集める。ここは振り分けだけ
    if (items.length === 0) {
      card.createDiv({ cls: "lp-cycle-muted", text: "空です。思いついたことは上の「＋」から入れられます" });
      return;
    }
    card.createDiv({ cls: "lp-cycle-muted", text: "新しい順。タップして振り分け" });
    const list = card.createDiv({ cls: "lp-inbox-list" });
    const LIMIT = 3;
    // 新しく入れたものから見せる（md は古い順のまま）
    const ordered = [...items].reverse();
    const shown = this.inboxOpen ? ordered : ordered.slice(0, LIMIT);
    shown.forEach((item) => {
      const b = list.createEl("button", { cls: "lp-inbox-item" });
      b.createSpan({ cls: "lp-inbox-text", text: item.text });
      const more = b.createSpan({ cls: "lp-inbox-more" });
      setIcon(more, "chevron-right");
      b.onclick = (event) => this.triageMenu(event, item, subGoals);
    });
    if (items.length > LIMIT) {
      const toggle = card.createEl("button", {
        cls: "lp-inbox-toggle",
        text: this.inboxOpen ? "たたむ" : `ほか ${items.length - LIMIT} 件を見る`,
      });
      toggle.onclick = () => {
        this.inboxOpen = !this.inboxOpen;
        void this.render();
      };
    }
  }

  private triageMenu(event: MouseEvent, item: InboxLine, subGoals: GoalRecord[]): void {
    // 振り分け先に書けてから Inbox の行を消す（途中で失敗しても消えない）。記録も残す
    // 行き先に書けたら true（書けなかったら false。入力を残したいときに使う）
    const run = async (label: string, where: string, write: () => Promise<void>): Promise<boolean> => {
      // 二度押し・古い画面からの振り分けで二重にしない（#35）
      if (triageBusy) return false;
      triageBusy = true;
      let written = false;
      try {
        if (!(await this.readInboxFile()).split("\n").includes(item.raw)) {
          new Notice("この項目はもう振り分け済みか、ほかで変わっていました。表示を読み直します");
          return false;
        }
        await write();
        written = true;
        // 行き先に書けたらすぐ Inbox の行を消す（残ると、もう一度振り分けて二重になる）
        let removed = false;
        try {
          removed = await this.editInbox((c) => removeInboxLine(c, item.raw));
        } catch {
          removed = false;
        }
        if (!removed) new Notice(`「${item.text}」は行き先に書けましたが、Inbox からは消せませんでした。もう一度振り分けず、Inbox の md から消してください`, 10000);
        try {
          await this.logInbox(item.text, where);
        } catch {
          // 記録は控え。失敗しても振り分けは済んでいる
        }
        new Notice(`「${item.text}」を${label}`);
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error));
      } finally {
        triageBusy = false;
        await this.afterWrite();
      }
      return written;
    };
    const today = toDateKey(new Date());
    const menu = new Menu();
    menu.addItem((m) =>
      m.setTitle("今日やる").setIcon("check-square").onClick(() =>
        void run("今日のタスクにしました", `日次 ${today}`, async () => {
          await this.service.addTask(today, item.text);
        })
      )
    );
    if (subGoals.length > 0) {
      menu.addItem((m) =>
        m
          .setTitle("今週の小目標のタスク案へ")
          .setIcon("list-plus")
          .onClick(() =>
            this.pickGoal(subGoals, "どの小目標のタスク案にする？", (goal) =>
              void run(`「${goal.name}」のタスク案にしました`, `タスク案 [[${goal.name}]]`, () =>
                this.service.processGoal(goal.file, (c) => appendCandidate(c, item.text))
              )
            )
          )
      );
    }
    const keepOriginal = async (file: TFile) => {
      // 名前は記号を外して作るので、元の文をメモに残す
      if (file.basename !== item.text) {
        await this.service.processGoal(file, (c) => `${c.replace(/\s*$/, "")}\n\n元のメモ（Inbox）：${item.text}\n`);
      }
    };
    menu.addItem((m) =>
      m
        .setTitle("今週の小目標にする")
        .setIcon("flag")
        .onClick(() => {
          const parents = this.service.listGoals().filter((g) => g.kind !== "小目標" && g.status === "進行中");
          this.pickGoal(parents, "親の目標を選ぶ", (goal) =>
            void run(`「${goal.name}」の小目標にしました`, `小目標（親 [[${goal.name}]]）`, async () => {
              const created = await this.service.createGoal({
                name: clipFileName(item.text),
                kind: "小目標",
                parent: goal.name,
                week: isoWeek(new Date()),
                priority: null,
                origin: `inbox-${Date.now()}`,
              });
              await keepOriginal(created);
              this.focusGoal = created.basename;
              this.goalRoot = null;
            })
          );
        })
    );
    menu.addItem((m) =>
      m
        .setTitle("目標にする（親と種類はあとで）")
        .setIcon("target")
        .onClick(() =>
          void run("目標にしました（目標タブで親と種類を直せます）", "目標", async () => {
            const created = await this.service.createGoal({
              name: clipFileName(item.text),
              kind: "月間目標",
              parent: "",
              week: "",
              priority: null,
              origin: `inbox-${Date.now()}`,
            });
            await keepOriginal(created);
          })
        )
    );
    menu.addItem((m) =>
      // 誰との約束かを先に聞く。やめたら何も書かず Inbox に残す
      m.setTitle("約束にする").setIcon("handshake").onClick(() =>
        new RowEditModal(
          this.app,
          "約束にする",
          [
            { label: "誰と", type: "text", placeholder: "例：妻・自分" },
            { label: "何を？", type: "textarea" },
          ],
          ["", item.text],
          async ([who, what]) => {
            if (!what.trim()) return false;
            // 書けなかったら閉じずに入力を残す
            return await run("約束にしました", "約束", () => this.addPromise(what.trim(), who.trim()));
          }
        ).open()
      )
    );
    menu.addSeparator();
    menu.addItem((m) =>
      m
        .setTitle("文を直す")
        .setIcon("pencil")
        .onClick(() =>
          new RowEditModal(this.app, "Inbox の文を直す", [{ label: "内容", type: "textarea" }], [item.text], async ([text]) => {
            if (!text.trim()) return false;
            const ok = await this.editInbox((c) => renameInboxLine(c, item.raw, text));
            if (!ok) new Notice("Inbox の行がほかで変わっていて保存できませんでした。入力は残してあります");
            await this.afterWrite();
            return ok;
          }).open()
        )
    );
    menu.addItem((m) =>
      m
        .setTitle("見送る（記録だけ残す）")
        .setIcon("archive")
        .onClick(() => void run("見送りました（_system/Inbox の振り分け.md に残っています）", "見送り", async () => {}))
    );
    menu.showAtMouseEvent(event);
  }

  private pickGoal(goals: GoalRecord[], placeholder: string, onPick: (goal: GoalRecord) => void): void {
    class Pick extends FuzzySuggestModal<GoalRecord> {
      getItems() {
        return goals;
      }
      getItemText(g: GoalRecord) {
        return `${g.name}（${g.kind || "種類なし"}）`;
      }
      onChooseItem(g: GoalRecord) {
        onPick(g);
      }
    }
    const modal = new Pick(this.app);
    modal.setPlaceholder(placeholder);
    modal.open();
  }

  private promisePath(): string {
    return resolveLifePlannerPath("Promise", this.plugin.settings.storageDir);
  }

  private async editPromises(fn: (content: string) => string | null): Promise<boolean> {
    const path = this.promisePath();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      const next = fn("");
      if (next === null) return false;
      await this.service.ensureFolder(path);
      await this.app.vault.create(path, next);
      return true;
    }
    let ok = true;
    await this.app.vault.process(file, (c) => {
      const next = fn(c);
      if (next === null) {
        ok = false;
        return c;
      }
      return next;
    });
    return ok;
  }

  /** 約束（Promise.md の表：処理｜誰と｜何を？）に1行足す。 */
  private async addPromise(text: string, who = ""): Promise<void> {
    await this.editPromises((c) => addPromiseRow(c, who, text));
  }

  /** 今日タブ：まだ済んでいない約束（0件なら出さない）。TODO のようにチェックで済みにする。 */
  private async renderPromises(parent: HTMLElement): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(this.promisePath());
    const rows = file instanceof TFile ? readPromises(await this.app.vault.cachedRead(file)) : [];
    const open = rows.filter((r) => !r.done);
    // この画面で済みにした約束は、未にもどせるよう残して見せる（#44：最後の1件を済みにしても欄を消さない）
    const justDone = rows.filter((r) => r.done && this.promiseJustDone.has(promiseKey(r)));
    // 済んでいない約束がある日だけ出す。足すのは「＋」→ 振り分けの「約束にする」
    if (open.length === 0 && justDone.length === 0) return;
    const card = parent.createEl("details", { cls: "lp-cycle-card lp-promise-card" });
    card.open = this.promiseOpen;
    card.addEventListener("toggle", () => {
      this.promiseOpen = card.open;
    });
    const head = card.createEl("summary", { cls: "lp-cycle-card-head lp-promise-head" });
    head.createSpan({ cls: "lp-cycle-card-title", text: "約束" });
    head.createSpan({ cls: "lp-cycle-count", text: open.length ? `あと ${open.length} 件` : "なし" });
    const doneCount = rows.length - open.length;
    if (doneCount > 0) {
      const all = head.createEl("a", { cls: "lp-cycle-link", text: this.promiseShowAll ? "済みを隠す" : `済み ${doneCount} 件も見る` });
      all.onclick = (event) => {
        event.preventDefault();
        this.promiseShowAll = !this.promiseShowAll;
        this.promiseOpen = true;
        void this.render();
      };
    }
    const list = card.createDiv({ cls: "lp-promise-list" });
    const toggle = this.safely(async (row: PromiseRow, done: boolean) => {
      const ok = await this.editPromises((c) => setPromiseDone(c, row.raw, done));
      if (!ok) new Notice("約束の行がほかで変わっていました。もう一度開き直してください");
      else if (done) this.promiseJustDone.add(promiseKey(row));
      else this.promiseJustDone.delete(promiseKey(row));
      await this.afterWrite();
    });
    (this.promiseShowAll ? [...open, ...rows.filter((r) => r.done)] : [...open, ...justDone]).forEach((row) => {
      // 丸で済み／未、文をタップで直す（誤って済みにしないよう分ける）
      const line = list.createDiv({ cls: `lp-promise-line${row.done ? " is-done" : ""}` });
      const mark = line.createEl("button", {
        cls: "lp-promise-check",
        attr: { "aria-label": row.done ? "未にもどす" : "済みにする" },
      });
      setIcon(mark, row.done ? "check-circle-2" : "circle");
      mark.onclick = () => void toggle(row, !row.done);
      const b = line.createEl("button", { cls: "lp-promise" });
      const text = b.createSpan({ cls: "lp-promise-text" });
      if (row.who) text.createSpan({ cls: "lp-promise-who", text: row.who });
      text.createSpan({ text: row.what || "（内容なし）" });
      b.onclick = () => this.editPromiseRow(row);
    });
    const add = card.createDiv({ cls: "lp-promise-add" });
    const who = add.createEl("input", { type: "text", attr: { placeholder: "誰と" } });
    const what = add.createEl("input", { type: "text", attr: { placeholder: "何を約束した？" } });
    this.keepDraft("promise-who", who);
    this.keepDraft("promise-what", what);
    const btn = add.createEl("button", { text: "追加" });
    const submit = this.safely(async () => {
      if (!what.value.trim()) return;
      await this.addPromise(what.value, who.value);
      this.clearDraft(who, what);
      this.promiseOpen = true;
      new Notice("約束を足しました");
      await this.afterWrite();
    }, false);
    btn.onclick = () => void submit();
    what.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) void submit();
    };
  }

  /** 自分でたたんだら、描き直してもたたんだままにする（#104） */
  private promiseOpen = true;
  private promiseShowAll = false;
  /** この画面で済みにした約束（誰と｜何を）。開き直すまで欄に残す */
  private promiseJustDone = new Set<string>();

  private static PROMISE_TABLE: TableSpec = { mustHave: ["誰と", "何を"], columns: ["処理", "誰と", "何を？"] };

  private editPromiseRow(row: PromiseRow): void {
    const spec = CycleView.PROMISE_TABLE;
    new RowEditModal(
      this.app,
      "約束を直す",
      [
        { label: "誰と", type: "text" },
        { label: "何を", type: "textarea" },
      ],
      [row.who, row.what],
      async ([who, what]) => {
        const ok = await this.editPromises((c) => updateTableRow(c, spec, row.raw, [row.done ? "x" : "", who, what]));
        if (!ok) new Notice("約束の行がほかで変わっていて保存できませんでした。入力は残してあります");
        await this.afterWrite();
        return ok;
      },
      async () => {
        const ok = await this.editPromises((c) => removeTableRow(c, spec, row.raw));
        if (!ok) new Notice("約束の行がほかで変わっていました。もう一度開き直してください");
        await this.afterWrite();
        return ok;
      }
    ).open();
  }

  // ---------- 習慣（ルーティン行動。週の md の表、以前の週間計画と同じ） ----------

  private async habitState(monday: Date): Promise<{ file: TFile | null; habits: Habit[]; path: string }> {
    const path = resolveWeeklyPlanPath(monday, this.plugin.settings.storageDir);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      const habits = readHabits(await this.app.vault.cachedRead(file));
      if (habits.length > 0) return { file, habits, path };
    }
    // 週の md がまだ無い：共通の習慣（Weekly Shared）を出す
    const shared = this.app.vault.getAbstractFileByPath(
      resolveLifePlannerPath("Weekly Shared", this.plugin.settings.storageDir)
    );
    const titles = shared instanceof TFile ? parseWeeklyShared(await this.app.vault.cachedRead(shared)).routineActions : [];
    return { file: file instanceof TFile ? file : null, habits: titles.map((title) => ({ title, checks: {} })), path };
  }

  /** 1マスだけ書く。週の md が無ければ、以前の週間計画と同じ形で作ってから書く。 */
  private async setHabit(monday: Date, habits: Habit[], title: string, day: HabitDay, done: boolean): Promise<void> {
    const state = await this.habitState(monday);
    let file = state.file;
    if (!file) {
      const shared = this.app.vault.getAbstractFileByPath(
        resolveLifePlannerPath("Weekly Shared", this.plugin.settings.storageDir)
      );
      const sharedDoc = shared instanceof TFile ? parseWeeklyShared(await this.app.vault.cachedRead(shared)) : null;
      const content = serializeWeeklyPlan(
        {
          id: "weekly",
          weekStart: "",
          weekEnd: "",
          weeklyGoals: [],
          weekLabel: formatWeekLabel(monday, "monday"),
          monthTheme: sharedDoc?.monthThemes[getMonthKey(monday)] ?? "",
          routineActions: habits.map((h) => ({ title: h.title, checks: {} })),
          roles: (sharedDoc?.roles ?? []).map((role) => ({ role, goals: [] })),
          actionPlans: [],
          reflectionGood: [],
          reflectionIssues: [],
          dailyMemos: { 月: [], 火: [], 水: [], 木: [], 金: [], 土: [], 日: [] },
          slots: HABIT_DAYS.map((d) => ({ day: d, entries: [] })),
        },
        this.plugin.settings.defaultTags
      );
      await this.service.ensureFolder(state.path);
      file = await this.app.vault.create(state.path, content);
    }
    let ok = true;
    await this.app.vault.process(file, (content) => {
      // 画面に出ている習慣が表に無ければ、先に行を足しておく（共通の習慣から出したもの）
      let base = ensureHabitTable(content, habits.map((h) => h.title));
      for (const h of habits) {
        if (h.title !== title && !readHabits(base).some((x) => x.title === h.title)) {
          base = setHabitCheck(base, h.title, day, false) ?? base;
        }
      }
      const next = setHabitCheck(base, title, day, done);
      if (next === null) {
        ok = false;
        return content;
      }
      return next;
    });
    if (!ok) new Notice(`「${title}」が週の md に見つかりませんでした。週間計画で確かめてください`);
    await this.afterWrite();
  }

  private async renderHabitsToday(parent: HTMLElement, date: Date): Promise<void> {
    const monday = mondayOfIsoWeek(isoWeek(date)) ?? date;
    const { habits } = await this.habitState(monday);
    if (habits.length === 0) return;
    const day = habitDayOf(date);
    const card = parent.createDiv({ cls: "lp-cycle-card lp-habit-card" });
    const head = card.createDiv({ cls: "lp-cycle-card-head" });
    head.createSpan({ cls: "lp-cycle-card-title", text: "習慣" });
    head.createSpan({ cls: "lp-cycle-count", text: `${habits.filter((h) => h.checks[day]).length}/${habits.length}` });
    const grid = card.createDiv({ cls: "lp-habit-grid" });
    habits.forEach((h) => {
      const done = Boolean(h.checks[day]);
      const b = grid.createEl("button", { cls: `lp-habit${done ? " is-done" : ""}` });
      const mark = b.createSpan({ cls: "lp-habit-mark" });
      setIcon(mark, done ? "check-circle-2" : "circle");
      b.createSpan({ cls: "lp-habit-title", text: h.title });
      b.onclick = () => void this.safely(() => this.setHabit(monday, habits, h.title, day, !done))();
    });
  }

  private habitEditing = false;

  private async renderHabitsWeek(parent: HTMLElement, monday: Date): Promise<void> {
    const { habits, file } = await this.habitState(monday);
    const card = parent.createDiv({ cls: "lp-cycle-card lp-habit-card" });
    const head = card.createDiv({ cls: "lp-cycle-card-head" });
    head.createSpan({ cls: "lp-cycle-card-title", text: "習慣" });
    const total = habits.length * 7;
    const done = habits.reduce((n, h) => n + HABIT_DAYS.filter((d) => h.checks[d]).length, 0);
    if (habits.length > 0) head.createSpan({ cls: "lp-cycle-count", text: `${done}/${total}` });
    const edit = head.createEl("a", { cls: "lp-cycle-link lp-habit-edit-link", text: this.habitEditing ? "完了" : "編集" });
    edit.onclick = () => {
      this.habitEditing = !this.habitEditing;
      void this.render();
    };
    if (this.habitEditing || habits.length === 0) {
      this.renderHabitEditor(card, habits, file);
      return;
    }
    const table = card.createDiv({ cls: "lp-habit-table" });
    const hr = table.createDiv({ cls: "lp-habit-row is-head" });
    hr.createDiv({ cls: "lp-habit-name" });
    HABIT_DAYS.forEach((d) => hr.createDiv({ cls: "lp-habit-cell", text: d }));
    const today = toDateKey(new Date());
    habits.forEach((h) => {
      const row = table.createDiv({ cls: "lp-habit-row" });
      row.createDiv({ cls: "lp-habit-name", text: h.title });
      HABIT_DAYS.forEach((d, i) => {
        const on = Boolean(h.checks[d]);
        const isToday = toDateKey(addDays(monday, i)) === today;
        const cell = row.createEl("button", {
          cls: `lp-habit-cell${on ? " is-done" : ""}${isToday ? " is-today" : ""}`,
          attr: { "aria-label": `${h.title} ${d}` },
        });
        if (on) setIcon(cell, "check");
        cell.onclick = () => void this.safely(() => this.setHabit(monday, habits, h.title, d, !on))();
      });
    });
  }

  /** 習慣の追加・名前の変更・削除。週間共有（来週以降の分）と、この週の md の両方に書く。 */
  private renderHabitEditor(card: HTMLElement, habits: Habit[], weekFile: TFile | null): void {
    card.createDiv({ cls: "lp-cycle-muted", text: "変えると、この週と来週以降の習慣に入ります（前の週の記録はそのまま）" });
    const titles = habits.map((h) => h.title);
    const apply = async (fn: (content: string) => string | null, label: string, target?: string, onWritten?: () => void) => {
      // 表が無ければ画面の習慣で作る。表があるときは、変える習慣だけを（無ければ）足してから変える。
      // ほかの習慣は足さない（ほかの端末で外した習慣を戻さないため。#37）
      const step = (c: string): string | null => {
        let base = ensureHabitTable(c, titles);
        // 表が空（まだこの週に写していない）なら画面の習慣を写す。あれば変える習慣だけ足す
        if (readHabits(base).length === 0) base = titles.reduce((acc, t) => addHabitRow(acc, t) ?? acc, base);
        else if (target) base = addHabitRow(base, target) ?? base;
        return fn(base);
      };
      try {
        // 先に両方を読んで確かめ、どちらかで変えられないなら、どちらにも書かない（#37）
        const sharedFile = this.app.vault.getAbstractFileByPath(this.sharedPath());
        const weekNow = weekFile ? await this.app.vault.read(weekFile) : null;
        const sharedNow = sharedFile instanceof TFile ? await this.app.vault.read(sharedFile) : null;
        if ((weekNow !== null && step(weekNow) === null) || (sharedNow !== null && step(sharedNow) === null)) {
          new Notice("変えられませんでした（同じ名前の習慣がある、または ほかで変わっていた）");
          await this.afterWrite();
          return;
        }
        let missed = 0;
        const write = (c: string) => {
          const next = step(c);
          if (next === null) {
            missed += 1;
            return c;
          }
          return next;
        };
        if (weekFile) await this.app.vault.process(weekFile, write);
        await this.editShared(write);
        onWritten?.();
        new Notice(missed > 0 ? "片方だけ変わりました。週間共有とこの週の md を見比べてください" : label);
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error));
      }
      await this.afterWrite();
    };
    const list = card.createDiv({ cls: "lp-habit-edit-list" });
    habits.forEach((h) => {
      const row = list.createDiv({ cls: "lp-habit-edit-row" });
      const input = row.createEl("input", { type: "text", value: h.title });
      input.onchange = () => {
        const next = input.value.trim();
        if (!next || next === h.title) return;
        void apply((c) => renameHabitRow(c, h.title, next), `「${next}」に変えました`, h.title);
      };
      const del = row.createEl("button", { cls: "lp-habit-del", attr: { "aria-label": `${h.title} を消す` } });
      setIcon(del, "trash-2");
      del.onclick = () => {
        if (!window.confirm(`習慣「${h.title}」を外しますか？（この週のチェックも消えます。前の週の記録は残ります）`)) return;
        void apply((c) => removeHabitRow(c, h.title), `「${h.title}」を外しました`, h.title);
      };
    });
    const addRow = card.createDiv({ cls: "lp-cycle-add-row" });
    const input = addRow.createEl("input", { type: "text", attr: { placeholder: "新しい習慣（例：散歩）" } });
    this.keepDraft("habit-new", input);
    const add = addRow.createEl("button", { text: "追加" });
    const submit = () => {
      const text = input.value.trim();
      if (text) void apply((c) => addHabitRow(c, text), `「${text}」を足しました`, undefined, () => this.clearDraft(input));
    };
    add.onclick = submit;
    input.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) submit();
    };
  }

  // ---------- 月のカレンダー（今日タブ。記録が見える） ----------

  private calendarOpen = false;
  private scrollToTop = false;
  private calendarMonth: Date | null = null;

  private async renderMonthCalendar(parent: HTMLElement, inReview = false): Promise<void> {
    const [ry, rm] = this.month.split("-").map(Number);
    const base = inReview
      ? new Date(ry, rm - 1, 1)
      : this.calendarMonth ?? new Date(this.date.getFullYear(), this.date.getMonth(), 1);
    const card = parent.createEl("details", { cls: "lp-cycle-card lp-cal-card" });
    card.open = inReview || this.calendarOpen;
    const summary = card.createEl("summary", { cls: "lp-cal-summary" });
    summary.createSpan({ cls: "lp-cycle-card-title", text: "カレンダー" });
    // 振り返りタブでは上の見出しに月と ‹ › があるので、ここでは繰り返さない
    if (!inReview) summary.createSpan({ cls: "lp-cycle-muted", text: `${base.getFullYear()}年${base.getMonth() + 1}月` });
    card.addEventListener("toggle", () => {
      if (inReview || card.open === this.calendarOpen) return;
      this.calendarOpen = card.open;
      if (card.open) void this.render();
    });
    if (!card.open) return;

    const nav = card.createDiv({ cls: "lp-cal-nav" });
    if (inReview) nav.style.display = "none";
    const prev = nav.createEl("button", { attr: { "aria-label": "前の月" } });
    setIcon(prev, "chevron-left");
    nav.createSpan({ cls: "lp-cal-title", text: `${base.getFullYear()}年${base.getMonth() + 1}月` });
    const next = nav.createEl("button", { attr: { "aria-label": "次の月" } });
    setIcon(next, "chevron-right");
    const move = (n: number) => {
      if (inReview) {
        this.moveMonth(n);
        return;
      }
      this.calendarMonth = new Date(base.getFullYear(), base.getMonth() + n, 1);
      void this.render();
    };
    prev.onclick = () => move(-1);
    next.onclick = () => move(1);

    const first = new Date(base.getFullYear(), base.getMonth(), 1);
    const last = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    const lead = (first.getDay() + 6) % 7; // 月曜はじまり
    const days = Array.from({ length: last.getDate() }, (_, i) => new Date(base.getFullYear(), base.getMonth(), i + 1));
    const records = await Promise.all(days.map((d) => this.service.readDaily(toDateKey(d))));
    // 習慣：その月にかかる週の md を読む
    const habitByDay = new Map<string, { done: number; total: number }>();
    const mondays = new Map<string, Date>();
    days.forEach((d) => {
      const m = mondayOfIsoWeek(isoWeek(d)) ?? d;
      mondays.set(toDateKey(m), m);
    });
    for (const monday of mondays.values()) {
      const path = resolveWeeklyPlanPath(monday, this.plugin.settings.storageDir);
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) continue;
      const habits = readHabits(await this.app.vault.cachedRead(file));
      if (habits.length === 0) continue;
      HABIT_DAYS.forEach((day, i) => {
        habitByDay.set(toDateKey(addDays(monday, i)), {
          done: habits.filter((h) => h.checks[day]).length,
          total: habits.length,
        });
      });
    }

    const grid = card.createDiv({ cls: "lp-cal-grid" });
    ["月", "火", "水", "木", "金", "土", "日"].forEach((d) => grid.createDiv({ cls: "lp-cal-head", text: d }));
    for (let i = 0; i < lead; i += 1) grid.createDiv({ cls: "lp-cal-blank" });
    const todayKey = toDateKey(new Date());
    const selectedKey = toDateKey(this.date);
    days.forEach((d, i) => {
      const key = toDateKey(d);
      const record = records[i];
      const stats = dayStats(record.tasks);
      const habit = habitByDay.get(key);
      const cell = grid.createEl("button", {
        cls: [
          "lp-cal-day",
          key === todayKey ? "is-today" : "",
          key === selectedKey ? "is-selected" : "",
          record.mode === "メンケア" ? "is-care" : "",
        ]
          .filter(Boolean)
          .join(" "),
        attr: {
          "aria-label": `${d.getMonth() + 1}月${d.getDate()}日 タスク ${stats.done}/${stats.planned}${habit ? ` 習慣 ${habit.done}/${habit.total}` : ""}`,
        },
      });
      cell.createDiv({ cls: "lp-cal-num", text: String(d.getDate()) });
      const marks = cell.createDiv({ cls: "lp-cal-marks" });
      if (stats.planned > 0) marks.createSpan({ cls: `lp-cal-dot is-${rateTone(stats.rate)}` });
      if (habit && habit.done > 0) {
        marks.createSpan({ cls: `lp-cal-dot is-habit${habit.done >= habit.total ? " is-full" : ""}` });
      }
      cell.onclick = () => {
        if (inReview) {
          // 振り返りから：その日の「今日」を開く
          void this.openToday(d);
          return;
        }
        this.calendarMonth = new Date(d.getFullYear(), d.getMonth(), 1);
        // その日のタスクが見えるよう、描き直したら上へ戻す
        this.scrollToTop = true;
        this.setDate(d);
      };
    });
    const legend = card.createDiv({ cls: "lp-cal-legend" });
    legend.createSpan({ cls: "lp-cal-dot is-good" });
    legend.createSpan({ text: "タスク（色は達成率）" });
    legend.createSpan({ cls: "lp-cal-dot is-habit is-full" });
    legend.createSpan({ text: "習慣" });
  }

  // ---------- 週間共有（今月のテーマ・役割・習慣の定義） ----------

  private sharedPath(): string {
    return resolveLifePlannerPath("Weekly Shared", this.plugin.settings.storageDir);
  }

  private async readSharedDoc(): Promise<{ roles: string[]; monthThemes: Record<string, string> }> {
    const file = this.app.vault.getAbstractFileByPath(this.sharedPath());
    if (!(file instanceof TFile)) return { roles: [], monthThemes: {} };
    const doc = parseWeeklyShared(await this.app.vault.cachedRead(file));
    return { roles: doc.roles, monthThemes: doc.monthThemes };
  }

  private async editShared(fn: (content: string) => string): Promise<void> {
    const path = this.sharedPath();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.vault.process(file, fn);
      return;
    }
    const base = serializeWeeklyShared({ routineActions: [], roles: [], monthThemes: {} }, this.plugin.settings.defaultTags);
    await this.service.ensureFolder(path);
    await this.app.vault.create(path, fn(base));
  }

  private themeEditing = false;
  private themeDraft: string | null = null;

  /** 今週タブの一番上：今月のテーマ（1行）と、役割を使うかどうか。 */
  private async renderWeekTheme(parent: HTMLElement, monday: Date): Promise<string[]> {
    const shared = await this.readSharedDoc();
    // 週の真ん中（木曜）の月をその週の月とする
    const month = getMonthKey(addDays(monday, 3));
    const theme = (shared.monthThemes[month] ?? "").trim();
    const card = parent.createDiv({ cls: "lp-cycle-card lp-theme-card" });
    const row = card.createDiv({ cls: "lp-theme-row" });
    row.createSpan({ cls: "lp-theme-label", text: `${Number(month.slice(5))}月のテーマ` });
    if (this.themeEditing) {
      const input = row.createEl("input", { type: "text", value: this.themeDraft ?? theme, attr: { placeholder: "この月に大事にしたいこと" } });
      // Enter で保存したあと、描き直しで欄が消えるときの blur でもう一度保存しない
      let saved = false;
      const save = async () => {
        if (saved) return;
        saved = true;
        this.themeEditing = false;
        this.themeDraft = null;
        if (input.value.trim() !== theme) {
          let ok = true;
          const write = this.editShared((c) => {
            // 開いたときのテーマと今のテーマが違えば上書きしない（#34）
            if ((parseWeeklyShared(c).monthThemes[month] ?? "").trim() !== theme) {
              ok = false;
              return c;
            }
            return setMonthTheme(c, month, input.value);
          });
          try {
            await write;
          } catch (error) {
            this.themeEditing = true;
            this.themeDraft = input.value;
            new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}。入力は欄に残してあります`);
            await this.afterWrite();
            return;
          }
          if (!ok) {
            // 入力は欄に残し、最新のテーマを見比べられるようにする
            this.themeEditing = true;
            this.themeDraft = input.value;
            new Notice("テーマがほかで変わっていたので保存していません。入力は欄に残してあります（上の文が最新）");
          }
          await this.afterWrite();
        } else {
          void this.render();
        }
      };
      input.onkeydown = (event) => {
        if (event.key === "Enter" && !event.isComposing) void save();
      };
      input.onblur = () => void save();
      window.setTimeout(() => input.focus(), 0);
    } else {
      const text = row.createEl("button", { cls: `lp-theme-text${theme ? "" : " is-empty"}`, text: theme || "タップして書く" });
      text.onclick = () => {
        this.themeEditing = true;
        void this.render();
      };
    }
    const roles = card.createDiv({ cls: "lp-theme-roles" });
    const toggle = roles.createEl("button", {
      cls: `lp-role-toggle${this.plugin.settings.useRoles ? " is-on" : ""}`,
      text: this.plugin.settings.useRoles ? "役割で分ける：オン" : "役割で分ける：オフ",
    });
    toggle.onclick = async () => {
      this.plugin.settings.useRoles = !this.plugin.settings.useRoles;
      await this.plugin.saveSettings();
      void this.render();
    };
    if (this.plugin.settings.useRoles) {
      roles.createSpan({
        cls: "lp-cycle-muted",
        text: shared.roles.length ? shared.roles.join("・") : "役割がまだありません",
      });
      const edit = roles.createEl("a", { cls: "lp-cycle-link", text: shared.roles.length ? "直す" : "役割を書く" });
      edit.onclick = (event) => {
        event.preventDefault();
        new RowEditModal(
          this.app,
          "役割",
          [{ label: "役割（1行に1つ）", type: "textarea", placeholder: "夫\nトレーダー\n会社員" }],
          [shared.roles.join("\n")],
          async ([text]) => {
            let ok = true;
            await this.editShared((c) => {
              const next = setRoles(c, text.split("\n"));
              if (next === null) {
                ok = false;
                return c;
              }
              return next;
            });
            if (!ok) new Notice("外そうとした役割の下にメモがあります。md で消してから直してください");
            await this.afterWrite();
            return ok;
          }
        ).open();
      };
    }
    return shared.roles;
  }

  private rolePill(parent: HTMLElement, goal: GoalRecord, roles: string[]): void {
    const pill = parent.createEl("button", { cls: `lp-role-pill${goal.role ? "" : " is-empty"}`, text: goal.role || "役割" });
    pill.onclick = (event) => {
      event.stopPropagation();
      const menu = new Menu();
      [...roles, ""].forEach((role) =>
        menu.addItem((m) =>
          m
            .setTitle(role || "役割なし")
            .setChecked(goal.role === role)
            .onClick(this.safely(async () => {
              await this.service.setGoalFields(goal.file, { role: role || null });
              await this.afterWrite();
            }))
        )
      );
      menu.showAtMouseEvent(event);
    };
  }

  // ---------- 今週 ----------

  private async renderWeek(parent: HTMLElement): Promise<void> {
    const monday = mondayOfIsoWeek(this.week) ?? new Date();
    const slot = reviewSlot(monday);
    const sunday = addDays(monday, 6);
    const goals = this.service.listGoals();
    const current = this.activeSubGoals(goals, this.week);
    const dailies = await Promise.all(weekDays(monday).map((day) => this.service.readDaily(toDateKey(day))));
    const allTasks = dailies.flatMap((d) => d.tasks);
    const weekStats = uniqueStats(allTasks);

    this.header(
      parent,
      `${this.week}（${Number(slot.month.slice(5))}月の${slot.week}週目）`,
      `${monday.getMonth() + 1}/${monday.getDate()} 〜 ${sunday.getMonth() + 1}/${sunday.getDate()}`,
      () => this.moveWeek(-1),
      () => this.moveWeek(1),
      () => {
        this.week = isoWeek(new Date());
        void this.render();
      },
      "今週"
    );

    const roles = await this.renderWeekTheme(parent, monday);

    const hero = parent.createDiv({ cls: "lp-cycle-card lp-cycle-hero is-compact" });
    this.ring(hero, weekStats.rate, 56);
    const text = hero.createDiv({ cls: "lp-cycle-hero-text" });
    text.createDiv({ cls: "lp-cycle-hero-count", text: `小目標 ${current.length} 件 ・ タスク ${weekStats.done}/${weekStats.planned}` });
    const care = dailies.filter((d) => d.mode === "メンケア").length;
    if (care > 0) {
      text.createDiv({ cls: "lp-cycle-badge is-care", text: `メンケアの日 ${care} 日` });
    }
    this.renderWeekStripFor(parent, dailies);
    await this.part(parent, "習慣", (box) => this.renderHabitsWeek(box, monday));
    await this.part(parent, "前回の try", (box) => this.renderLastTry(box, monday));

    const grid = parent.createDiv({ cls: "lp-cycle-grid" });
    if (current.length === 0) {
      grid.createDiv({
        cls: "lp-cycle-empty lp-cycle-card",
        text: "この週の小目標はまだありません。下の「＋ 小目標を追加」から足せます。",
      });
    }
    if (this.plugin.settings.useRoles && current.length > 0) {
      // 役割ごとに分ける（役割の順、役割なしは最後）
      const order = [...roles, ...current.map((g) => g.role).filter((r) => r && !roles.includes(r)), ""];
      [...new Set(order)].forEach((role) => {
        const goalsOfRole = current.filter((g) => (g.role || "") === role);
        if (goalsOfRole.length === 0) return;
        grid.createDiv({ cls: "lp-role-heading", text: role || "役割なし" });
        goalsOfRole.forEach((goal) =>
          this.subGoalCard(grid, goal, allTasks.filter((t) => t.links.includes(goal.name)), dailies, roles)
        );
      });
    } else {
      current.forEach((goal) => this.subGoalCard(grid, goal, allTasks.filter((t) => t.links.includes(goal.name)), dailies));
    }

    // この週に完了にした小目標（押し間違えたときに戻せるように。週の振り返りの材料にもなる）
    const finished = goals.filter((g) => g.kind === "小目標" && g.status === "完了" && g.week === this.week);
    if (finished.length > 0) {
      const card = parent.createEl("details", { cls: "lp-cycle-card lp-finished-card" });
      const summary = card.createEl("summary", { cls: "lp-cycle-card-head" });
      summary.createSpan({ cls: "lp-cycle-card-title", text: "この週に完了した小目標" });
      summary.createSpan({ cls: "lp-cycle-count", text: `${finished.length} 件` });
      finished.forEach((goal) => {
        const row = card.createDiv({ cls: "lp-cycle-row" });
        const label = row.createDiv({ cls: "lp-cycle-row-label" });
        label.createSpan({ text: `✓ ${goal.name}` });
        const actions = row.createDiv({ cls: "lp-cycle-actions" });
        const back = actions.createEl("button", { text: "進行中に戻す" });
        back.onclick = this.safely(async () => {
          await this.service.setGoalFields(goal.file, { status: "進行中" });
          new Notice(`「${goal.name}」を進行中に戻しました`);
          await this.afterWrite();
        });
      });
    }

    const prevWeek = shiftIsoWeek(this.week, -1);
    const leftovers = goals.filter((g) => g.kind === "小目標" && g.status === "進行中" && g.week && g.week < this.week);
    // 週が未定の小目標は、ここに出さないとどのタブでも目に入らない（#83）
    const undecided = goals.filter((g) => g.kind === "小目標" && g.status === "進行中" && !g.week);
    for (const [title, items] of [
      ["前の週から残っている小目標", leftovers],
      ["週が未定の小目標", undecided],
    ] as const) {
      if (items.length === 0) continue;
      const card = parent.createDiv({ cls: "lp-cycle-card" });
      card.createDiv({ cls: "lp-cycle-card-title", text: title });
      items.forEach((goal) => {
        const row = card.createDiv({ cls: "lp-cycle-row" });
        const label = row.createDiv({ cls: "lp-cycle-row-label" });
        label.createSpan({ text: goal.name });
        if (goal.week) label.createSpan({ cls: "lp-cycle-muted", text: ` ${goal.week === prevWeek ? "先週" : goal.week}` });
        const actions = row.createDiv({ cls: "lp-cycle-actions" });
        const move = actions.createEl("button", { text: "この週へ" });
        move.onclick = this.safely(async () => {
          await this.service.setGoalFields(goal.file, { week: this.week });
          await this.afterWrite();
        });
        const done = actions.createEl("button", { text: "完了" });
        done.onclick = this.safely(async () => {
          const removed = await this.service.setGoalStatus(goal, "完了");
          new Notice(`「${goal.name}」を完了にしました${removedNote(removed)}`);
          await this.afterWrite();
        });
      });
    }

    // 週の計画のときに Inbox をまとめて振り分ける
    await this.part(parent, "Inbox", (box) => this.renderInbox(box, toDateKey(new Date()), current));

    // 以前の週間計画の画面で書いた振り返り・一言メモ（あるときだけ。読むだけ）
    await this.part(parent, "以前の画面のメモ", (box) => this.renderOldWeekNotes(box, monday));

    this.renderAddSubGoal(parent, goals, this.plugin.settings.useRoles ? roles : null);
  }

  private async renderOldWeekNotes(parent: HTMLElement, monday: Date): Promise<void> {
    const path = resolveWeeklyPlanPath(monday, this.plugin.settings.storageDir);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const notes = readOldWeekNotes(await this.app.vault.cachedRead(file));
    if (notes.length === 0) return;
    const card = parent.createEl("details", { cls: "lp-cycle-card lp-oldweek-card" });
    const summary = card.createEl("summary", { cls: "lp-cycle-card-head" });
    summary.createSpan({ cls: "lp-cycle-card-title", text: "以前の画面のメモ" });
    summary.createSpan({ cls: "lp-cycle-muted", text: "週間計画の振り返り・一言メモ（読むだけ）" });
    notes.forEach((n) => {
      const box = card.createDiv({ cls: "lp-oldweek-note" });
      box.createDiv({ cls: "lp-cycle-muted", text: n.section === "今週の振り返り" ? n.label || "振り返り" : n.label ? `${n.label}曜のメモ` : "一言メモ" });
      const ul = box.createEl("ul");
      n.items.forEach((t) => ul.createEl("li", { text: t }));
    });
    const open = card.createEl("a", { cls: "lp-cycle-link", text: "md で開く" });
    open.onclick = () => void this.openFile(file);
  }

  private renderWeekStripFor(parent: HTMLElement, dailies: DailyRecord[]): void {
    const strip = parent.createDiv({ cls: "lp-cycle-strip" });
    const todayKey = toDateKey(new Date());
    dailies.forEach((record) => {
      const day = parseDateKey(record.dateKey) ?? new Date();
      const stats = dayStats(record.tasks);
      const cell = strip.createEl("button", {
        cls: `lp-cycle-day${record.dateKey === todayKey ? " is-today" : ""}${record.mode === "メンケア" ? " is-care" : ""}`,
        attr: { title: stats.planned ? `${stats.done}/${stats.planned}` : "なし" },
      });
      cell.createDiv({ cls: "lp-cycle-day-name", text: WEEKDAY[day.getDay()] });
      cell.createDiv({ cls: "lp-cycle-day-num", text: String(day.getDate()) });
      const meter = cell.createDiv({ cls: `lp-cycle-day-meter is-${rateTone(stats.rate)}` });
      meter.createDiv({ cls: "lp-cycle-day-fill" }).style.width = `${stats.rate ?? 0}%`;
      if (record.mode === "メンケア") {
        cell.createDiv({ cls: "lp-cycle-day-care", text: "ケア" });
      }
      cell.onclick = () => void this.openToday(day);
    });
  }

  private async openToday(day: Date): Promise<void> {
    await this.plugin.openCycleDay(day, this.leaf);
  }

  setDate(day: Date): void {
    this.date = day;
    // 日を選んで開いたのに「タスク全体」が出たままにならないように（#81）
    if (this.plugin.settings.todayMode !== "today") {
      this.plugin.settings.todayMode = "today";
      void this.plugin.saveSettings();
    }
    void this.render();
  }

  private subGoalCard(
    parent: HTMLElement,
    goal: GoalRecord,
    tasks: DailyRecord["tasks"],
    dailies: DailyRecord[],
    roles: string[] | null = null
  ): void {
    const card = parent.createDiv({ cls: "lp-cycle-card lp-cycle-goal lp-cycle-subgoal" });
    const head = card.createDiv({ cls: "lp-cycle-card-head" });
    const title = head.createEl("a", { cls: "lp-cycle-card-title lp-cycle-link", text: goal.name });
    title.onclick = () => this.openGoal(goal.name);
    if (goal.priority) {
      head.createSpan({ cls: `lp-cycle-prio is-p${goal.priority}`, text: `P${goal.priority}` });
    }
    if (roles) this.rolePill(head, goal, roles);
    if (goal.parent) {
      const p = card.createDiv({ cls: "lp-cycle-muted" });
      p.createSpan({ text: "↑ " });
      this.goalPill(p, goal.parent);
    }
    this.goalDays(card, goal, dailies);
    const stats = uniqueStats(tasks.filter((t) => !isGoalDayTask(t, goal.name)));
    if (stats.planned > 0) {
      this.bar(card, stats.done, stats.planned);
      const allDone = stats.done === stats.planned;
      card.createDiv({ cls: "lp-cycle-muted", text: `タスク ${stats.done}/${stats.planned}${allDone ? " ・ ぜんぶ完了" : ""}` });
    }
    const actions = card.createDiv({ cls: "lp-cycle-actions" });
    const finish = actions.createEl("button", { text: "完了にする" });
    finish.onclick = this.safely(async () => {
      const removed = await this.service.setGoalStatus(goal, "完了");
      new Notice(`「${goal.name}」を完了にしました（下の「この週に完了した小目標」から戻せます）${removedNote(removed)}`);
      await this.afterWrite();
    });
  }

  /**
   * 小目標をこなす日を曜日で選ぶ。押すとその日の「今日のタスク」に `小目標（[[小目標]]）` を足し、
   * もう一度押すと外す（済み・明日へ回した行は外さない）。今日より前の日には新しく足さない。
   */
  private goalDays(card: HTMLElement, goal: GoalRecord, dailies: DailyRecord[]): void {
    const todayKey = toDateKey(new Date());
    const row = card.createDiv({ cls: "lp-goal-days", attr: { role: "group", "aria-label": "こなす日" } });
    let busy = false;
    const states = dailies.map((d) => goalDayState(d.tasks, goal.name));
    dailies.forEach((record, i) => {
      const day = parseDateKey(record.dateKey) ?? new Date();
      const state = states[i];
      const past = record.dateKey < todayKey;
      const b = row.createEl("button", {
        cls: `lp-goal-day is-${state}${record.dateKey === todayKey ? " is-today" : ""}${past ? " is-past" : ""}`,
      });
      b.createSpan({ cls: "lp-goal-day-name", text: WEEKDAY[day.getDay()] });
      b.createSpan({ cls: "lp-goal-day-mark", text: state === "done" ? "✓" : state === "open" ? "●" : state === "moved" ? "→" : "" });
      const label = `${day.getMonth() + 1}/${day.getDate()}（${WEEKDAY[day.getDay()]}）`;
      const what = { none: "まだ", open: "やる日", done: "済み", moved: "明日へ回した" }[state];
      b.setAttr("aria-label", `${label} ${what}`);
      b.setAttr("title", `${label} ${what}`);
      b.setAttr("aria-pressed", String(state === "open" || state === "done"));
      const locked = state === "done" || state === "moved" || (past && state === "none") || (record.settled && state === "open");
      if (locked) b.addClass("is-locked");
      b.onclick = async () => {
        if (busy) return;
        if (state === "done") {
          new Notice(`${label}は済みです（今日タブでチェックを外せます）`);
          return;
        }
        if (state === "moved") {
          new Notice(`${label}は次の日へ回しました`);
          return;
        }
        if (past && state === "none") {
          new Notice("過ぎた日には足しません");
          return;
        }
        if (record.settled && state === "open") {
          new Notice(`${label}は締めた日なので外しません`);
          return;
        }
        busy = true;
        row.addClass("is-busy");
        try {
          if (state === "open") {
            const ok = await this.service.unassignGoalFromDay(record.dateKey, goal.name);
            if (!ok) new Notice("外せませんでした。表示を読み直します");
          } else {
            await this.service.assignGoalToDay(record.dateKey, goal.name);
          }
        } catch (error) {
          new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
        } finally {
          await this.afterWrite();
        }
      };
    });
    const planned = states.filter((s) => s !== "none").length;
    const done = states.filter((s) => s === "done").length;
    card.createDiv({
      cls: "lp-cycle-muted",
      text: planned ? `こなす日 ${planned - states.filter((s) => s === "moved").length} 日 ・ 済み ${done} 日` : "曜日を押すと、その日の今日のタスクに入ります",
    });
  }

  private renderAddSubGoal(parent: HTMLElement, goals: GoalRecord[], roles: string[] | null = null): void {
    const details = parent.createEl("details", { cls: "lp-cycle-card lp-cycle-add-goal" });
    details.createEl("summary", { text: "＋ 小目標を追加" });
    const form = details.createDiv({ cls: "lp-cycle-form" });
    const name = form.createEl("input", { type: "text", attr: { placeholder: "1週間で終わる小目標" } });
    const parentSelect = form.createEl("select");
    parentSelect.createEl("option", { value: "", text: "親の目標（任意）" });
    // 種類ごとにまとめ、小目標の親になりやすい短い目標（月間・四半期）から並べる
    const candidates = goals.filter((g) => g.kind !== "小目標" && g.status === "進行中");
    const rank = (kind: string) => ((GOAL_KINDS as readonly string[]).includes(kind) ? goalLevel(kind) : 0);
    const kinds = Array.from(new Set(candidates.map((g) => g.kind))).sort((a, b) => rank(b) - rank(a));
    kinds.forEach((kind) => {
      const group = parentSelect.createEl("optgroup", { attr: { label: kind || "種類なし" } });
      candidates
        .filter((g) => g.kind === kind)
        .sort((a, b) => a.name.localeCompare(b.name, "ja"))
        .forEach((g) => group.createEl("option", { value: g.name, text: g.name }));
    });
    const prio = form.createEl("select");
    [1, 2, 3].forEach((p) => prio.createEl("option", { value: String(p), text: `優先度 ${p}` }));
    prio.value = "2";
    let roleSelect: HTMLSelectElement | null = null;
    if (roles && roles.length > 0) {
      roleSelect = form.createEl("select");
      roleSelect.createEl("option", { value: "", text: "役割（任意）" });
      roles.forEach((r) => roleSelect?.createEl("option", { value: r, text: r }));
    }
    this.keepDraft("sub-open", details);
    this.keepDraft("sub-name", name);
    this.keepDraft("sub-parent", parentSelect);
    this.keepDraft("sub-prio", prio);
    if (roleSelect) this.keepDraft("sub-role", roleSelect);
    const button = form.createEl("button", { text: "追加", cls: "mod-cta" });
    let busy = false;
    button.onclick = async () => {
      // 二度押しで「同じ名前の目標があります」と出さない
      if (busy) return;
      busy = true;
      try {
        const created = await this.service.createGoal({
          name: name.value,
          kind: "小目標",
          parent: parentSelect.value,
          week: this.week,
          priority: Number(prio.value),
        });
        if (roleSelect?.value) await this.service.setGoalFields(created, { role: roleSelect.value });
        this.clearDraft(details, name, parentSelect, prio, ...(roleSelect ? [roleSelect] : []));
        await this.afterWrite();
      } catch (error) {
        busy = false;
        new Notice(error instanceof Error ? error.message : String(error));
      }
    };
  }

  /** 先週の振り返りの try を1行で出す。 */
  private async renderLastTry(parent: HTMLElement, monday: Date): Promise<void> {
    const prevMonday = addDays(monday, -7);
    const { month } = reviewSlot(prevMonday);
    // この週より前の、いちばん後ろの節の try（今週の節を「前回」と出さない）。その月に無ければ前の月（#107）
    const current = isoWeek(monday);
    let prev: ReturnType<typeof parseReviewDoc>[number] | undefined;
    for (const key of [month, shiftMonth(month, -1)]) {
      const doc = await this.service.readMonthDoc("reviews", key);
      prev = parseReviewDoc(doc.content).filter((e) => !e.week || e.week < current).pop();
      if (prev) break;
    }
    const tryText = (prev?.parts.find((p) => p.title.trim().toLowerCase() === "try")?.body ?? "")
      .split("\n")
      .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
      .filter(Boolean)
      .join(" / ");
    if (!tryText) {
      return;
    }
    const box = parent.createDiv({ cls: "lp-cycle-card lp-cycle-try" });
    box.createSpan({ cls: "lp-cycle-try-label", text: "前回の try" });
    box.createSpan({ text: tryText });
  }

  private moveWeek(delta: number): void {
    this.week = shiftIsoWeek(this.week, delta);
    void this.render();
  }

  // ---------- 目標ボード ----------

  private renderGoals(parent: HTMLElement): void {
    const all = this.service.listGoals();
    const goals = all
      .filter((g) =>
        this.kindFilter === "__all__" ? true : this.kindFilter ? g.kind === this.kindFilter : g.kind !== "小目標"
      )
      // 上位の種類から並べ、同じ種類は手で決めた順・期限が近い順・名前順（階層と同じ）
      .sort(compareGoals);
    const childCount = (name: string) =>
      all.filter((g) => g.kind === "小目標" && g.status === "進行中" && g.parent === name).length;
    const matches = (g: GoalRecord) =>
      this.kindFilter === "__all__" ? true : this.kindFilter ? g.kind === this.kindFilter : g.kind !== "小目標";
    const head = parent.createDiv({ cls: "lp-cycle-head" });
    const text = head.createDiv({ cls: "lp-cycle-head-text" });
    text.createDiv({ cls: "lp-cycle-title", text: "目標" });
    text.createDiv({ cls: "lp-cycle-sub", text: "目的と目標は自分で決める。やめるものは「見送り」へ" });
    const filter = head.createEl("select");
    filter.createEl("option", { value: "", text: "小目標をのぞく" });
    filter.createEl("option", { value: "__all__", text: "すべて" });
    GOAL_KINDS.forEach((kind) => filter.createEl("option", { value: kind, text: kind }));
    filter.value = this.kindFilter;
    filter.onchange = () => {
      this.kindFilter = filter.value;
      void this.render();
    };

    const mode = this.plugin.settings.goalsView;
    const seg = parent.createDiv({ cls: "lp-cycle-seg", attr: { role: "tablist" } });
    for (const [value, label] of [
      ["tree", "階層"],
      ["board", "状態"],
    ] as const) {
      const b = seg.createEl("button", { text: label, cls: value === mode ? "is-active" : "" });
      b.setAttr("aria-pressed", String(value === mode));
      b.onclick = async () => {
        this.plugin.settings.goalsView = value;
        await this.plugin.saveSettings();
        void this.render();
      };
    }
    if (mode === "tree") {
      this.renderGoalTree(parent, all, matches);
      return;
    }

    const board = parent.createDiv({ cls: "lp-cycle-board" });
    const today = new Date();
    GOAL_STATUSES.forEach((status) => {
      const items = goals.filter((g) => g.status === status);
      const column = board.createDiv({ cls: `lp-cycle-column is-${statusKey(status)}`, attr: { "data-status": status } });
      if (status === "見送り" || status === "完了") {
        column.addClass("is-collapsed-mobile");
      }
      const h = column.createDiv({ cls: "lp-cycle-column-head" });
      h.onclick = () => column.toggleClass("is-open", !column.hasClass("is-open"));
      h.createSpan({ text: status });
      h.createSpan({ cls: "lp-cycle-count", text: String(items.length) });
      const list = column.createDiv({ cls: "lp-cycle-column-list" });
      if (items.length === 0) {
        list.createDiv({ cls: "lp-cycle-empty", text: "ここへドラッグすると移せます" });
      }
      items.forEach((goal) => {
        // どのカードも同じ3段（種類と状態／名前／期限と上位）にそろえる。値が無い欄も「なし」で出す
        const card = list.createDiv({ cls: `lp-cycle-goal-card is-k${kindLevel(goal.kind)}` });
        const top = card.createDiv({ cls: "lp-cycle-goal-top" });
        const grip = top.createSpan();
        setIcon(grip, "grip-vertical");
        // 列へドラッグすると状態が変わる
        makeDraggable({
          handle: grip,
          source: card,
          dropSelector: ".lp-cycle-column",
          canDrop: (target) => target.dataset.status !== goal.status,
          onDrop: this.safely(async ({ target }) => {
            const next = target?.dataset.status;
            if (!next || next === goal.status) {
              return;
            }
            const removed = await this.service.setGoalStatus(goal, next);
            if (removed > 0) new Notice(`「${goal.name}」を${next}にしました${removedNote(removed)}`);
            await this.afterWrite();
          }),
        });
        top.createSpan({ cls: `lp-cycle-kind is-k${kindLevel(goal.kind)}`, text: goal.kind || "種類なし" });
        const title = card.createEl("a", { cls: "lp-cycle-goal-name", text: goal.name });
        title.onclick = () => this.editGoal(goal, all);
        const meta = card.createDiv({ cls: "lp-cycle-goal-meta" });
        const left = daysUntil(goal.due, today);
        const closed = status === "完了" || status === "見送り";
        const due = meta.createSpan({ cls: "lp-cycle-goal-chip" });
        if (left === null) {
          due.setText("期限なし");
          due.addClass("is-none");
        } else {
          const date = String(goal.due).slice(5).replace("-", "/");
          due.setText(closed ? `期限 ${date}` : `期限 ${date}・${dueText(left)}`);
          if (!closed && left >= 0 && left <= 14) {
            due.addClass("is-soon");
          }
          if (!closed && left < 0) {
            due.addClass("is-over");
          }
        }
        const up = meta.createSpan({ cls: "lp-cycle-goal-chip", text: goal.parent ? `↑ ${goal.parent}` : "上位なし" });
        if (!goal.parent) {
          up.addClass("is-none");
        }
        const children = goal.kind === "小目標" ? 0 : childCount(goal.name);
        if (children > 0) {
          meta.createSpan({ cls: "lp-cycle-goal-chip is-accent", text: `小目標 ${children}件` });
        }
        top.createDiv({ cls: "lp-cycle-tree-spacer" });
        this.statusPill(top, goal);
        const more = top.createEl("button", { cls: "lp-cycle-icon-btn lp-cycle-tree-more", attr: { "aria-label": "メニュー" } });
        setIcon(more, "more-horizontal");
        more.onclick = (event) => this.goalMenu(event, goal, all);
      });
    });
  }

  // ---------- 目標の階層 ----------

  private renderGoalTree(parent: HTMLElement, all: GoalRecord[], matches: (g: GoalRecord) => boolean): void {
    const tree = filterGoalTree(buildGoalTree(all), matches);
    const bar = parent.createDiv({ cls: "lp-cycle-tree-bar" });
    const addRoot = bar.createEl("button", { cls: "mod-cta", text: "＋ 目標を追加" });
    addRoot.onclick = () => {
      // 書きかけがあれば閉じずに残す
      if (this.addingChildOf === ROOT && !this.childDraft.name.trim()) {
        this.addingChildOf = null;
      } else {
        this.addingChildOf = ROOT;
        if (!this.childDraft.name.trim()) {
          this.childDraft = { name: "", kind: "人生目標", week: "this" };
        }
      }
      void this.render();
    };

    // 親目標をタップしたら、その目標と下だけに絞る。上のパンくずで戻る
    let shownTree = tree;
    const path: string[] = [];
    if (this.goalRoot) {
      const find = (nodes: GoalTreeNode<GoalRecord>[], trail: string[]): GoalTreeNode<GoalRecord> | null => {
        for (const n of nodes) {
          if (n.goal.name === this.goalRoot) {
            path.push(...trail);
            return n;
          }
          const hit = find(n.children, [...trail, n.goal.name]);
          if (hit) return hit;
        }
        return null;
      };
      const hit = find(tree, []);
      if (hit) {
        shownTree = [hit];
        const crumbs = parent.createDiv({ cls: "lp-goal-crumbs" });
        const go = (name: string | null, label: string) => {
          const b = crumbs.createEl("button", { cls: "lp-goal-crumb", text: label });
          b.onclick = () => {
            this.goalRoot = name;
            if (name) this.setTreeOpen(name, true);
            pendingScroll = name ? ".lp-goal-crumbs" : ".lp-cycle-tree-bar";
            void this.render();
          };
        };
        go(null, "すべての目標");
        path.forEach((name) => {
          crumbs.createSpan({ cls: "lp-goal-crumb-sep", text: "›" });
          go(name, name);
        });
        crumbs.createSpan({ cls: "lp-goal-crumb-sep", text: "›" });
        crumbs.createSpan({ cls: "lp-goal-crumb is-current", text: hit.goal.name });
      } else {
        this.goalRoot = null;
      }
    }

    const wrap = parent.createDiv({ cls: "lp-cycle-tree" });
    if (this.addingChildOf === ROOT) {
      this.renderAddChild(wrap, null);
    }
    // ドラッグ中だけ出る「親なし」の落とし先
    wrap.createDiv({ cls: "lp-cycle-tree-root", text: "ここに置くと親なし（いちばん上）", attr: { "data-goal": "" } });
    const byName = new Map(all.map((g) => [g.name, g]));
    if (tree.length === 0) {
      wrap.createDiv({ cls: "lp-cycle-empty", text: "目標はまだありません。「＋ 目標を追加」から人生目標を書けます。" });
      return;
    }
    const today = new Date();
    const thisWeek = isoWeek(today);
    const MAX_INDENT = 4;
    // 種類で1つに絞っているときは、該当が隠れないよう全部開く（「すべて」「小目標をのぞく」は開閉できる）
    const narrowed = this.kindFilter !== "" && this.kindFilter !== "__all__";

    const renderNode = (node: GoalTreeNode<GoalRecord>, host: HTMLElement, depth: number, parentName: string) => {
      const goal = node.goal;
      const open = narrowed ? true : this.treeOpen.get(goal.name) ?? depth < 2;
      const closed = goal.status === "完了" || goal.status === "見送り";
      const item = host.createDiv({ cls: "lp-cycle-tree-item" });
      const row = item.createDiv({
        cls: `lp-cycle-tree-row is-k${kindLevel(goal.kind)}${node.dim ? " is-dim" : ""}${closed ? " is-closed" : ""}`,
      });
      row.dataset.goal = goal.name;
      if (this.focusGoal === goal.name) {
        this.focusGoal = null;
        row.addClass("is-new");
        const reveal = (tries: number) => {
          if (row.isConnected) {
            row.scrollIntoView({ block: "center", behavior: "smooth" });
          } else if (tries > 0) {
            window.setTimeout(() => reveal(tries - 1), 100);
          }
        };
        window.setTimeout(() => reveal(30), 0);
      }

      // 1段目：つまみ・開閉・種類・状態・メニュー
      const head = row.createDiv({ cls: "lp-cycle-tree-head" });
      const grip = head.createSpan();
      setIcon(grip, "grip-vertical");
      const blocked = descendantNames(all, goal.name);
      // 同じ種類の目標に落とすと、その前か後ろへ並べ替える（親が違えばその親へ移る）。
      // 上の種類の目標に落とすと、その下へ付け替える。「親なし」の枠ならいちばん上へ
      makeDraggable({
        handle: grip,
        source: row,
        dropSelector: ".lp-cycle-tree-row[data-goal], .lp-cycle-tree-root",
        canDrop: (target) => {
          const name = target.dataset.goal ?? "";
          target.removeClass("is-reorder");
          if (name === "") {
            return Boolean(goal.parent);
          }
          const t = byName.get(name);
          if (!t || blocked.has(name)) {
            return false;
          }
          if (t.kind === goal.kind) {
            // 自分の子孫の下へは移れない
            const p = treeParent(all, t);
            if (p && blocked.has(p)) {
              return false;
            }
            target.addClass("is-reorder");
            return true;
          }
          return name !== goal.parent && kindLevel(t.kind) < kindLevel(goal.kind);
        },
        onDrop: this.safely(async ({ target, half }) => {
          if (!target) {
            return;
          }
          const name = target.dataset.goal ?? "";
          const t = name ? byName.get(name) : undefined;
          let newParent: string;
          if (t && t.kind === goal.kind) {
            newParent = treeParent(all, t);
            if (newParent !== treeParent(all, goal)) {
              await this.service.setGoalFields(goal.file, { parent: newParent ? `[[${newParent}]]` : null });
            }
            await this.writeOrders(all, placeBesidePlan(all, goal, t, half));
            new Notice(`「${goal.name}」を「${name}」の${half === "before" ? "前" : "後ろ"}へ`);
          } else {
            newParent = name;
            await this.service.setGoalFields(goal.file, { parent: name ? `[[${name}]]` : null });
            new Notice(name ? `「${goal.name}」を「${name}」の下へ` : `「${goal.name}」を親なしに`);
          }
          let cur = newParent;
          const seen = new Set<string>();
          while (cur && !seen.has(cur)) {
            seen.add(cur);
            this.setTreeOpen(cur, true);
            cur = byName.get(cur)?.parent ?? "";
          }
          this.focusGoal = goal.name;
          // 絞っている目標の外へ動かしたら、絞り込みを外す（動かした目標が見えなくならないように）
          if (this.goalRoot && newParent !== this.goalRoot && !descendantNames(all, this.goalRoot).has(newParent)) {
            this.goalRoot = null;
          }
          await this.afterWrite();
        }),
      });
      const toggle = head.createEl("button", { cls: "lp-cycle-tree-toggle", attr: { "aria-label": open ? "閉じる" : "開く" } });
      if (node.children.length > 0) {
        setIcon(toggle, open ? "chevron-down" : "chevron-right");
        toggle.disabled = narrowed;
        toggle.onclick = () => {
          this.setTreeOpen(goal.name, !open);
          void this.render();
        };
      } else {
        toggle.addClass("is-leaf");
        toggle.disabled = true;
      }
      head.createSpan({ cls: `lp-cycle-kind is-k${kindLevel(goal.kind)}`, text: goal.kind || "種類なし" });
      head.createDiv({ cls: "lp-cycle-tree-spacer" });
      this.statusPill(head, goal);
      const more = head.createEl("button", { cls: "lp-cycle-icon-btn lp-cycle-tree-more", attr: { "aria-label": "メニュー" } });
      setIcon(more, "more-horizontal");
      more.onclick = (event) => this.goalMenu(event, goal, all);

      // 2段目：名前。子がある目標はタップでその目標と下だけに絞る（親目標は見て選ぶもの。
      // 上のパンくずで戻る）。子がない目標はタップで編集。どれも「…」のメニューから編集できる
      const name = row.createEl("a", { cls: "lp-cycle-tree-name", text: goal.name });
      const isRoot = this.goalRoot === goal.name;
      name.onclick = () => {
        if (isRoot) {
          // 絞り込んでいる目標の名前は、ひとつ上へ戻る
          this.goalRoot = path[path.length - 1] ?? null;
          pendingScroll = this.goalRoot ? ".lp-goal-crumbs" : ".lp-cycle-tree-bar";
          void this.render();
        } else if (node.children.length > 0) {
          this.goalRoot = goal.name;
          // 種類で絞っているときは開閉を保存しない（全部開いて見せているだけなので）
          if (!narrowed) this.setTreeOpen(goal.name, true);
          pendingScroll = ".lp-goal-crumbs";
          void this.render();
        } else if (node.children.length === 0) {
          this.editGoal(goal, all);
        }
      };
      if (node.children.length > 0 && !isRoot) name.addClass("is-drill");
      if (isRoot) name.addClass("is-root");

      // 3段目：期限・子・今週の小目標
      const foot = row.createDiv({ cls: "lp-cycle-tree-foot" });
      if (depth > MAX_INDENT && parentName) {
        foot.createSpan({ cls: "lp-cycle-goal-chip", text: `↑ ${parentName}` });
      }
      if (node.cycle) {
        foot.createSpan({ cls: "lp-cycle-goal-chip is-over", text: "親が循環" });
      }
      const left = daysUntil(goal.due, today);
      if (left !== null) {
        const date = String(goal.due).slice(5).replace("-", "/");
        const chip = foot.createSpan({ cls: "lp-cycle-goal-chip", text: closed ? `期限 ${date}` : `期限 ${date}・${dueText(left)}` });
        setIcon(chip.createSpan({ cls: "lp-cycle-chip-icon" }), "calendar");
        chip.prepend(chip.lastChild!);
        if (!closed && left >= 0 && left <= 14) chip.addClass("is-soon");
        if (!closed && left < 0) chip.addClass("is-over");
      }
      const kids = all.filter((g) => g.parent === goal.name);
      if (kids.length > 0) {
        foot.createSpan({ cls: "lp-cycle-goal-chip", text: `子 ${kids.length}` });
      }
      const weekly = kids.filter((g) => g.kind === "小目標" && g.week === thisWeek && g.status === "進行中").length;
      if (weekly > 0) {
        foot.createSpan({ cls: "lp-cycle-goal-chip is-accent", text: `今週の小目標 ${weekly}` });
      }
      if (foot.childElementCount === 0) {
        foot.remove();
      }

      if (this.addingChildOf === goal.name) {
        this.renderAddChild(item, goal);
      }
      if (open && node.children.length > 0) {
        const children = item.createDiv({ cls: `lp-cycle-tree-children${depth >= MAX_INDENT ? " is-flat" : ""}` });
        node.children.forEach((child) => renderNode(child, children, depth + 1, goal.name));
      }
    };
    shownTree.forEach((node) => renderNode(node, wrap, 0, ""));
  }

  /** 状態をタップで変えるピル。 */
  private statusPill(parent: HTMLElement, goal: GoalRecord): void {
    const pill = parent.createEl("button", {
      cls: `lp-cycle-status-pill is-${statusKey(goal.status)}`,
      text: goal.status,
      attr: { "aria-label": `状態：${goal.status}（タップで変える）` },
    });
    pill.onclick = (event) => {
      const menu = new Menu();
      GOAL_STATUSES.forEach((s) =>
        menu.addItem((item) =>
          item
            .setTitle(s)
            .setChecked(s === goal.status)
            .onClick(this.safely(async () => {
              if (s !== goal.status) {
                const removed = await this.service.setGoalStatus(goal, s);
                if (removed > 0) new Notice(`「${goal.name}」を${s}にしました${removedNote(removed)}`);
                await this.afterWrite();
              }
            }))
        )
      );
      menu.showAtMouseEvent(event);
    };
  }

  /** 目標の ⋯ メニュー。 */
  private goalMenu(event: MouseEvent, goal: GoalRecord, all: GoalRecord[]): void {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("編集").setIcon("pencil").onClick(() => this.editGoal(goal, all)));
    if (goal.kind !== "小目標") {
      menu.addItem((item) =>
        item
          .setTitle("子の目標を追加")
          .setIcon("plus")
          .onClick(async () => {
            if (this.addingChildOf !== goal.name) {
              // 書きかけの名前は引き継ぐ（消さない）。種類は新しい親に合わせる
              this.childDraft = { ...this.childDraft, kind: childKinds(goal.kind)[0] ?? "小目標", week: "this" };
            }
            this.addingChildOf = goal.name;
            this.setTreeOpen(goal.name, true);
            // 絞っている目標の外なら絞り込みを外す（入力欄が隠れないように）
            if (this.goalRoot && goal.name !== this.goalRoot && !descendantNames(all, this.goalRoot).has(goal.name)) {
              this.goalRoot = null;
            }
            // 入力欄は階層表示に出すので、状態ボードからなら階層へ切り替える
            if (this.plugin.settings.goalsView !== "tree") {
              this.plugin.settings.goalsView = "tree";
              await this.plugin.saveSettings();
            }
            void this.render();
          })
      );
    }
    // 同じ親・同じ種類の中で1つ上・下へ（指でのドラッグが難しいとき用）
    for (const [step, title, icon] of [
      [-1, "上へ", "arrow-up"],
      [1, "下へ", "arrow-down"],
    ] as const) {
      // 並びが見えるのは階層表示なので、そこでだけ出す
      const plan = this.plugin.settings.goalsView === "tree" ? moveStepPlan(all, goal, step) : null;
      if (plan) {
        menu.addItem((item) =>
          item
            .setTitle(title)
            .setIcon(icon)
            .onClick(this.safely(async () => {
              await this.writeOrders(all, plan);
              this.focusGoal = goal.name;
              await this.afterWrite();
            }))
        );
      }
    }
    menu.addItem((item) => item.setTitle("親を変える").setIcon("git-fork").onClick(() => this.changeParent(goal, all)));
    menu.addItem((item) => item.setTitle("md を開く").setIcon("file-text").onClick(() => void this.openFile(goal.file)));
    menu.showAtMouseEvent(event);
  }

  /** 並べ替えの order を md へ書く。 */
  private async writeOrders(all: GoalRecord[], changes: OrderChange[]): Promise<void> {
    const byName = new Map(all.map((g) => [g.name, g]));
    for (const change of changes) {
      const goal = byName.get(change.name);
      if (goal) {
        await this.service.setGoalFields(goal.file, { order: change.order });
      }
    }
  }

  /** 子の目標を作る入力行。名前を入れて「作る」を押したときにファイルを作る。 */
  private renderAddChild(wrap: HTMLElement, parentGoal: GoalRecord | null): void {
    const form = wrap.createDiv({ cls: `lp-cycle-tree-form${parentGoal ? " is-child" : ""}` });
    const draft = this.childDraft;
    const input = form.createEl("input", {
      type: "text",
      attr: { placeholder: parentGoal ? `「${parentGoal.name}」の子の目標` : "新しい目標（例：健康で長く楽しく生きる）" },
    });
    input.value = draft.name;
    input.oninput = () => (draft.name = input.value);
    const kinds = parentGoal ? childKinds(parentGoal.kind) : [...GOAL_KINDS];
    const row = form.createDiv({ cls: "lp-cycle-tree-meta" });
    const kind = row.createEl("select", { attr: { "aria-label": "種類" } });
    kinds.forEach((k) => kind.createEl("option", { value: k, text: k }));
    kind.value = kinds.includes(draft.kind) ? draft.kind : kinds[0];
    const week = row.createEl("select", { attr: { "aria-label": "どの週の小目標か" } });
    week.createEl("option", { value: "this", text: "今週" });
    week.createEl("option", { value: "next", text: "来週" });
    week.value = draft.week;
    const syncWeek = () => week.toggleClass("is-hidden", kind.value !== "小目標");
    syncWeek();
    kind.onchange = () => {
      draft.kind = kind.value;
      syncWeek();
    };
    week.onchange = () => (draft.week = week.value);
    const ok = row.createEl("button", { text: "作る", cls: "mod-cta" });
    const cancel = row.createEl("button", { text: "やめる" });
    cancel.onclick = () => {
      this.addingChildOf = null;
      this.childDraft = { name: "", kind: "", week: "this" };
      void this.render();
    };
    // 二度押しで同じ目標をもう一度作ろうとして「同じ名前の目標があります」と出さない
    let busy = false;
    const submit = async () => {
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      if (busy) return;
      busy = true;
      const small = kind.value === "小目標";
      let created: TFile;
      try {
        created = await this.service.createGoal({
          name,
          kind: kind.value,
          parent: parentGoal?.name ?? "",
          // 小目標は今週か来週の分として作る（今週タブに出る）
          week: small ? (week.value === "next" ? shiftIsoWeek(isoWeek(new Date()), 1) : isoWeek(new Date())) : "",
          priority: null,
          status: "進行中",
          origin: `g-${Date.now()}`,
        });
      } catch (error) {
        busy = false;
        new Notice(error instanceof Error ? error.message : String(error));
        return;
      }
      // 絞り込みで見えなくなる種類なら「すべて」に切り替えて見せる
      const visible =
        this.kindFilter === "__all__" || (this.kindFilter ? kind.value === this.kindFilter : kind.value !== "小目標");
      if (!visible) {
        this.kindFilter = "__all__";
        new Notice("作った目標が見えるよう、表示を「すべて」にしました");
      }
      this.addingChildOf = null;
      this.childDraft = { name: "", kind: "", week: "this" };
      this.focusGoal = created.basename;
      this.goalRoot = null;
      if (parentGoal) {
        this.setTreeOpen(parentGoal.name, true);
      }
      await this.afterWrite();
    };
    ok.onclick = () => void submit();
    input.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        void submit();
      }
    };
    window.setTimeout(() => input.focus(), 0);
  }

  /** 目標の編集画面を開く。閉じたら描き直す。 */
  private editGoal(goal: GoalRecord, all: GoalRecord[]): void {
    new GoalEditorModal(this.app, this.service, goal, all, (changed) => {
      if (changed) {
        this.focusGoal = goal.file.basename;
        this.goalRoot = null;
        void this.afterWrite();
      }
    }).open();
  }

  /** 親を選び直す。自分と子孫は候補に出さない（循環を作らない）。 */
  private changeParent(goal: GoalRecord, all: GoalRecord[]): void {
    const blocked = descendantNames(all, goal.name);
    const options = [{ name: "", label: "（親なし）" }].concat(
      all
        .filter((g) => !blocked.has(g.name) && g.kind !== "小目標" && kindLevel(g.kind) < kindLevel(goal.kind))
        .map((g) => ({ name: g.name, label: `${g.name}（${g.kind || "種類なし"}）` }))
    );
    const view = this;
    const modal = new (class extends FuzzySuggestModal<{ name: string; label: string }> {
      getItems() {
        return options;
      }
      getItemText(item: { name: string; label: string }) {
        return item.label;
      }
      onChooseItem(item: { name: string; label: string }) {
        void view.safely(async () => {
          await view.service.setGoalFields(goal.file, { parent: item.name ? `[[${item.name}]]` : null });
          // 移動先の枝を開いて、移した目標が見えるようにする
          const byName = new Map(all.map((g) => [g.name, g]));
          let cur = item.name;
          const seen = new Set<string>();
          while (cur && !seen.has(cur)) {
            seen.add(cur);
            view.setTreeOpen(cur, true);
            cur = byName.get(cur)?.parent ?? "";
          }
          view.focusGoal = goal.name;
          view.goalRoot = null;
          await view.afterWrite();
        })();
      }
    })(this.app);
    modal.setPlaceholder(`「${goal.name}」の親を選ぶ`);
    modal.open();
  }

  // ---------- 振り返り ----------

  private async renderReview(parent: HTMLElement): Promise<void> {
    const [y, m] = this.month.split("-").map(Number);
    this.header(
      parent,
      `${y}年${m}月の振り返り`,
      "",
      () => this.moveMonth(-1),
      () => this.moveMonth(1),
      () => {
        this.month = monthKey(new Date());
        void this.render();
      },
      "今月"
    );

    // 月のカレンダー（日ごとのタスクと習慣の記録）
    await this.renderMonthCalendar(parent, true);

    // 直近4週の数字
    const table = parent.createDiv({ cls: "lp-cycle-card" });
    table.createDiv({ cls: "lp-cycle-card-title", text: "直近4週" });
    const grid = table.createDiv({ cls: "lp-cycle-weeks" });
    const thisWeek = isoWeek(new Date());
    for (let i = 3; i >= 0; i -= 1) {
      const week = shiftIsoWeek(thisWeek, -i);
      const monday = mondayOfIsoWeek(week) ?? new Date();
      const dailies = await Promise.all(weekDays(monday).map((day) => this.service.readDaily(toDateKey(day))));
      const stats = uniqueStats(dailies.flatMap((d) => d.tasks));
      const care = dailies.filter((d) => d.mode === "メンケア").length;
      const cell = grid.createDiv({ cls: `lp-cycle-week-cell${stats.planned === 0 ? " is-empty" : ""}` });
      cell.createDiv({ cls: "lp-cycle-week-label", text: `${monday.getMonth() + 1}/${monday.getDate()}〜` });
      if (stats.planned === 0) {
        cell.createDiv({ cls: "lp-cycle-muted", text: "記録なし" });
        continue;
      }
      this.ring(cell, stats.rate, 56);
      cell.createDiv({ cls: "lp-cycle-muted", text: `${stats.done}/${stats.planned}${care ? ` ・ ケア${care}日` : ""}` });
    }

    // 週の振り返りを書く（1on1 の結果）
    await this.renderWeekReviewForm(parent);

    // 月・四半期・年の振り返り（あれば）
    const longer: TFile[] = [];
    for (const sub of ["月次", "四半期", "年次"]) {
      const dir = this.app.vault.getAbstractFileByPath(normalizePath(`${this.plugin.settings.cycleDir}/振り返り/${sub}`));
      if (dir instanceof TFolder) {
        dir.children.forEach((f) => {
          if (f instanceof TFile && f.extension === "md") longer.push(f);
        });
      }
    }
    if (longer.length > 0) {
      const card = parent.createDiv({ cls: "lp-cycle-card" });
      card.createDiv({ cls: "lp-cycle-card-title", text: "月・四半期・年の振り返り" });
      const chips = card.createDiv({ cls: "lp-ex-chips" });
      longer
        .sort((a, b) => b.basename.localeCompare(a.basename))
        .slice(0, 12)
        .forEach((f) => {
          const chip = chips.createEl("button", { cls: "lp-ex-chip is-filled", text: `${f.parent?.name ?? ""} ${f.basename}` });
          chip.onclick = () => void this.openFile(f);
        });
    }

    // その月の週ごとの記録（振り返りとフィードバックを週で並べる）
    const reviews = await this.service.readMonthDoc("reviews", this.month);
    const feedback = await this.service.readMonthDoc("feedback", this.month);
    const rEntries = parseReviewDoc(reviews.content);
    const fEntries = parseReviewDoc(feedback.content);
    const head = parent.createDiv({ cls: "lp-rv-section-head" });
    head.createSpan({ cls: "lp-cycle-card-title", text: "週ごとの記録" });
    for (const [doc, label] of [
      [reviews, "振り返りの md"],
      [feedback, "フィードバックの md"],
    ] as const) {
      if (doc.file) {
        const open = head.createEl("a", { cls: "lp-cycle-link", text: label });
        open.onclick = () => void this.openFile(doc.file as TFile);
      }
    }
    if (rEntries.length === 0 && fEntries.length === 0) {
      parent.createDiv({ cls: "lp-cycle-card lp-cycle-empty", text: "この月の記録はまだありません。" });
      return;
    }
    const weeks: string[] = [];
    [...rEntries, ...fEntries].forEach((e) => {
      const key = e.week ?? e.heading;
      if (!weeks.includes(key)) weeks.push(key);
    });
    weeks.sort((a, b) => b.localeCompare(a));
    for (const key of weeks) {
      const rs = rEntries.filter((e) => (e.week ?? e.heading) === key);
      const fs = fEntries.filter((e) => (e.week ?? e.heading) === key);
      const r = rs[0];
      const f = fs[0];
      const card = parent.createDiv({ cls: "lp-cycle-card lp-rv-week" });
      const title = card.createDiv({ cls: "lp-rv-week-head" });
      title.createSpan({ cls: "lp-rv-week-title", text: (r?.heading ?? f?.heading ?? key).replace(/の振り返り|のフィードバック/, "") });
      if (r?.week) title.createSpan({ cls: "lp-cycle-muted", text: r.week });
      for (const r of rs) {
        if (rs.length > 1) card.createDiv({ cls: "lp-cycle-muted", text: r.heading });
        const filled = r.parts.filter((p) => p.body);
        if (r.intro) await this.renderMd(card.createDiv({ cls: "lp-rv-intro" }), r.intro, reviews.file);
        if (filled.length === 0 && !r.intro) {
          card.createDiv({ cls: "lp-cycle-muted", text: "見出しだけで、まだ書かれていません" });
        }
        const grid = card.createDiv({ cls: "lp-rv-parts" });
        for (const part of filled) {
          const box = grid.createDiv({ cls: `lp-rv-part is-${partTone(part.title)}` });
          box.createDiv({ cls: "lp-rv-part-title", text: part.title });
          await this.renderMd(box.createDiv({ cls: "lp-rv-part-body" }), part.body, reviews.file);
        }
      }
      for (const f of fs) {
        const box = card.createEl("details", { cls: "lp-rv-feedback" });
        box.open = true;
        box.createEl("summary", { text: "Claude からのフィードバック" });
        const text = [f.intro, ...f.parts.map((p) => `**${p.title}**\n\n${p.body}`)].filter(Boolean).join("\n\n");
        await this.renderMd(box.createDiv({ cls: "lp-rv-part-body" }), text || "（まだありません）", feedback.file);
      }
    }
  }

  /** 週の振り返り（1on1 の結果）を書く欄。今の振り返りの md と同じ形で書く。 */
  private async renderWeekReviewForm(parent: HTMLElement): Promise<void> {
    const thisWeek = isoWeek(new Date());
    const lastWeek = shiftIsoWeek(thisWeek, -1);
    const week = this.reviewWeek ?? thisWeek;
    const monday = mondayOfIsoWeek(week) ?? new Date();
    const slot = reviewSlot(monday);
    const doc = await this.service.readMonthDoc("reviews", slot.month);
    const entry = findWeekEntry(doc.content, week);
    const base = new Map<string, string>();
    WEEK_REVIEW_PARTS.forEach((p) => {
      base.set(p.title, entry?.parts.find((x) => x.title.toLowerCase() === p.title.toLowerCase())?.body ?? "");
    });
    // Claude との1on1で書かれた別の小見出しも「記録あり」に数える
    const written = !!entry && (!!entry.intro || entry.parts.some((p) => p.body));
    const hasDraft = WEEK_REVIEW_PARTS.some((p) => this.reviewDraft.has(`${week}|${p.title}`));

    const card = parent.createDiv({ cls: `lp-cycle-card lp-rv-form${written ? " is-done" : ""}` });
    const head = card.createDiv({ cls: "lp-rv-form-head" });
    head.createDiv({ cls: "lp-cycle-card-title", text: "週の1on1" });
    const seg = head.createDiv({ cls: "lp-cycle-seg" });
    for (const [w, label] of [
      [lastWeek, "先週"],
      [thisWeek, "今週"],
    ] as const) {
      const b = seg.createEl("button", { text: label, cls: w === week ? "is-active" : "" });
      b.onclick = () => {
        this.reviewWeek = w === thisWeek ? null : w;
        void this.render();
      };
    }
    card.createDiv({
      cls: "lp-cycle-muted",
      text: `${Number(slot.month.slice(5))}月${slot.week}週目（${week}）・${written ? "記録あり（下の週ごとの記録）" : "まだです"}`,
    });
    card.createDiv({
      cls: "lp-cycle-muted",
      text: "1on1 は Claude Code と話して進めます。質問に答えると深掘りし、最後に目標・タスクを棚卸しして、ここの月の記録に残します。",
    });

    // 手で書く・直す欄はふだんたたむ（1on1 の結果は Claude が書く）
    const manual = card.createEl("details", { cls: "lp-rv-form-manual" });
    manual.open = hasDraft;
    manual.createEl("summary", { text: written ? "手で直す" : "手で書く" });
    const grows: Array<() => void> = [];
    manual.addEventListener("toggle", () => grows.forEach((g) => g()));
    const areas: Array<{ title: string; area: HTMLTextAreaElement }> = [];
    for (const part of WEEK_REVIEW_PARTS) {
      const key = `${week}|${part.title}`;
      const box = manual.createDiv({ cls: `lp-rv-form-field is-${partTone(part.title)}` });
      box.createDiv({ cls: "lp-rv-form-label", text: part.label });
      const area = box.createEl("textarea", { attr: { rows: "2", placeholder: part.hint } });
      area.value = this.reviewDraft.get(key) ?? base.get(part.title) ?? "";
      const grow = () => {
        area.style.height = "auto";
        area.style.height = `${area.scrollHeight}px`;
      };
      window.requestAnimationFrame(grow);
      grows.push(grow);
      area.oninput = () => {
        if (!this.reviewBase.has(key)) this.reviewBase.set(key, base.get(part.title) ?? "");
        this.reviewDraft.set(key, area.value);
        grow();
      };
      areas.push({ title: part.title, area });
    }
    const foot = manual.createDiv({ cls: "lp-rv-form-foot" });
    const save = foot.createEl("button", { text: "保存", cls: "mod-cta" });
    let busy = false;
    save.onclick = async () => {
      if (busy) return;
      // 触った欄だけを書く。比べる元は書き始めたときの中身（描き直しで最新に置き換わっていても衝突に気づけるように。#77）
      const parts = areas
        .filter(({ title }) => this.reviewDraft.has(`${week}|${title}`))
        .map(({ title, area }) => ({ title, body: area.value }));
      if (parts.length === 0) {
        new Notice("変えた欄がありません");
        return;
      }
      busy = true;
      save.disabled = true;
      try {
        const started = new Map(parts.map(({ title }) => [title, this.reviewBase.get(`${week}|${title}`) ?? ""]));
        const conflicts = await this.service.writeWeekReview(slot.month, slot.week, week, parts, started);
        parts.forEach(({ title }) => {
          this.reviewDraft.delete(`${week}|${title}`);
          this.reviewBase.delete(`${week}|${title}`);
        });
        new Notice(
          conflicts > 0 ? "保存しました。別の場所で書き換わっていた中身は _system/衝突/ に残しました" : "振り返りを保存しました",
          conflicts > 0 ? 8000 : 3000
        );
        void this.render();
      } catch (error) {
        new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
        busy = false;
        save.disabled = false;
      }
    };
  }

  private async renderMd(el: HTMLElement, text: string, file: TFile | null): Promise<void> {
    el.addClass("markdown-rendered");
    await MarkdownRenderer.render(this.app, text, el, file?.path ?? "", this);
  }

  // ---------- ミッション（目標の上に置く） ----------

  private async renderMissionStrip(parent: HTMLElement): Promise<void> {
    const strip = createDiv({ cls: "lp-cycle-mission" });
    // 見出しのすぐ下（ボードの上）へ差し込む
    const head = parent.querySelector(".lp-cycle-head");
    if (head?.nextSibling) {
      parent.insertBefore(strip, head.nextSibling);
    } else {
      parent.prepend(strip);
    }
    const sections: Array<[FoundationKind, string]> = [
      ["Mission", "ミッション"],
      ["Values", "価値観"],
      ["Have Do Be", "Have / Do / Be"],
    ];
    for (const [type, label] of sections) {
      const path = resolveLifePlannerPath(type, this.plugin.settings.storageDir);
      const file = this.app.vault.getAbstractFileByPath(path);
      const raw = file instanceof TFile ? await this.app.vault.cachedRead(file) : "";
      const content = raw
        .replace(/^---\n[\s\S]*?\n---\n/, "")
        .replace(/^\s*#\s+.*\n/, "")
        .trim();
      const editing = this.editingDoc === type;
      const empty = !content || /^-\s*$/.test(content);
      const card = strip.createEl("details", { cls: `lp-cycle-mission-doc is-${type === "Mission" ? "main" : "sub"}` });
      if (this.missionOpen.has(type) || editing) {
        card.open = true;
      }
      card.addEventListener("toggle", () => {
        if (card.open) {
          this.missionOpen.add(type);
        } else {
          this.missionOpen.delete(type);
        }
      });
      const summary = card.createEl("summary");
      const titleRow = summary.createDiv({ cls: "lp-cycle-mission-row" });
      titleRow.createSpan({ cls: "lp-cycle-mission-label", text: label });
      const edit = titleRow.createEl("a", { cls: "lp-cycle-link", text: editing ? "完了" : "編集" });
      edit.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (editing) {
          const flush = this.flushFoundation;
          this.editingDoc = null;
          this.flushFoundation = null;
          void (flush ? flush() : Promise.resolve()).then(() => this.render());
          return;
        }
        if (hasUnparsedContent(raw, type)) {
          // 画面の編集では消えてしまう書き込みがあるときは md をそのまま開く
          new Notice("箇条書き・表以外の書き込みがあるので、md を開きます");
          void this.editDoc(path, label);
          return;
        }
        this.editingDoc = type;
        this.missionOpen.add(type);
        void this.render();
      };
      // 閉じているときは要約、開くと種類ごとの見た目で出す（md のままは見せない）
      // 表・箇条書き以外の行があっても、表示は読み取れた行で出す（その行は md で見られる）
      const rows = parseFoundation(raw, type);
      const structured = rows.length > 0 || !hasUnparsedContent(raw, type);
      const sum = summary.createDiv({ cls: "lp-cycle-mission-first" });
      if (empty || (structured && rows.length === 0)) {
        sum.setText("まだ書かれていません。「編集」から書けます。");
        sum.addClass("is-empty");
      } else if (!structured) {
        const firstLine = content
          .split("\n")
          .filter((line) => !line.trim().startsWith("|"))
          .map((line) => line.replace(/^#+\s*|^[-*]\s*|^\d+\.\s*/, "").trim())
          .find((line) => line.length > 0);
        sum.setText(firstLine ?? "");
      } else {
        this.renderFoundationSummary(sum, type, rows);
      }
      if (editing) {
        this.renderFoundationEditor(card, type, path, label, raw);
        continue;
      }
      if (empty) {
        continue;
      }
      if (structured) {
        this.renderFoundationView(card, type, rows);
        continue;
      }
      const body = card.createDiv({ cls: "lp-cycle-markdown markdown-rendered" });
      await MarkdownRenderer.render(this.app, content, body, path, this);
    }
    await this.renderExercises(strip);
  }

  private exercisesOpen = false;

  /** 演習（価値観の洗い出しなど）。土台を書くための材料。 */
  private async renderExercises(strip: HTMLElement): Promise<void> {
    const path = this.exercisePath();
    const file = this.app.vault.getAbstractFileByPath(path);
    const sections = readExerciseSections(file instanceof TFile ? await this.app.vault.cachedRead(file) : "");
    // 目標を決め直すときに使うもの。ふだんは1行にたたんでおく
    const counts = EXERCISES.map((def) => filledCount(def, sections.get(def.title) ?? ""));
    const done = counts.filter((n) => n > 0).length;
    const card = strip.createEl("details", { cls: "lp-cycle-mission-doc is-sub lp-ex-card" });
    card.open = this.exercisesOpen;
    card.addEventListener("toggle", () => {
      this.exercisesOpen = card.open;
    });
    const head = card.createEl("summary", { cls: "lp-ex-card-head" });
    head.createSpan({ cls: "lp-cycle-mission-label", text: "演習・記録" });
    head.createSpan({ cls: "lp-ex-card-hint", text: `${EXERCISES.length}つ中 ${done}つ記入` });
    card.createDiv({
      cls: "lp-ex-card-hint lp-ex-card-flow",
      text: "目標を決め直すときに：演習で材料を出す → 価値観・Have / Do / Be → ミッション → 目標",
    });
    const chips = card.createDiv({ cls: "lp-ex-chips" });
    EXERCISES.forEach((def, i) => {
      const n = counts[i];
      const total = def.kind === "questions" ? def.questions.length : null;
      const chip = chips.createEl("button", { cls: `lp-ex-chip${n > 0 ? " is-filled" : ""}` });
      chip.createSpan({ text: def.title });
      chip.createSpan({ cls: "lp-ex-chip-count", text: total ? `${n}/${total}` : String(n) });
      chip.onclick = () =>
        new ExerciseModal(this.app, path, def.title, (changed) => {
          if (changed) void this.render();
        }).open();
    });
    // ときどき書き足す記録（以前の「その他」から移した）
    card.createDiv({ cls: "lp-ex-card-hint lp-ex-card-sub", text: "書きためる記録" });
    const records = card.createDiv({ cls: "lp-ex-chips" });
    const open = (label: string, target: NavTarget) => {
      const chip = records.createEl("button", { cls: "lp-ex-chip is-record", text: label });
      chip.onclick = () => void this.plugin.navigateToTarget(target, this.leaf);
    };
    await this.renderQuotesChip(records, card, path);
    (this.plugin.settings.customTemplates ?? []).forEach((t) => open(t.label, { type: "template", templateId: t.id }));
    const add = records.createEl("button", { cls: "lp-ex-chip is-record is-add", text: "＋ シートを作る" });
    add.onclick = () => {
      const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
      if (!setting) return;
      setting.open();
      setting.openTabById(this.plugin.manifest.id);
      new Notice("下の「シート（自作の表）とタブの並び」を開くと、シートを作れます", 8000);
    };
  }

  private quotesOpen = false;
  private static QUOTES_TABLE: TableSpec = {
    heading: "心に残った言葉・座右の銘",
    mustHave: ["種別", "内容"],
    columns: ["種別", "内容"],
  };

  /** 心に残った言葉：チップを押すと演習・記録の中にカードで並べる（以前の画面は開かない） */
  private async renderQuotesChip(chips: HTMLElement, card: HTMLElement, path: string): Promise<void> {
    const spec = CycleView.QUOTES_TABLE;
    const file = this.app.vault.getAbstractFileByPath(path);
    const rows = file instanceof TFile ? readTableRows(await this.app.vault.cachedRead(file), spec) : [];
    const chip = chips.createEl("button", { cls: `lp-ex-chip is-record${this.quotesOpen ? " is-active" : ""}` });
    chip.createSpan({ text: "心に残った言葉" });
    chip.createSpan({ cls: "lp-ex-chip-count", text: String(rows.length) });
    chip.onclick = () => {
      this.quotesOpen = !this.quotesOpen;
      void this.render();
    };
    if (!this.quotesOpen) return;
    const edit = async (fn: (c: string) => string | null) => {
      const f = this.app.vault.getAbstractFileByPath(path);
      let ok = true;
      if (f instanceof TFile) {
        await this.app.vault.process(f, (c) => {
          const next = fn(c);
          if (next === null) ok = false;
          return next ?? c;
        });
      } else {
        const next = fn("");
        if (next === null) ok = false;
        else {
          await this.service.ensureFolder(path);
          await this.app.vault.create(path, next);
        }
      }
      if (!ok) new Notice("行がほかで変わっていて保存できませんでした。入力は残してあります");
      await this.afterWrite();
      return ok;
    };
    const fields = [
      { label: "種別", type: "select" as const, options: ["心に残った言葉", "座右の銘"] },
      { label: "言葉", type: "textarea" as const, placeholder: "言葉と、誰の言葉か・どこで出会ったか" },
    ];
    const box = card.createDiv({ cls: "lp-quote-list" });
    rows.forEach((row) => {
      const q = box.createEl("button", { cls: "lp-quote" });
      q.createSpan({ cls: "lp-quote-kind", text: row.cells[0] || "言葉" });
      q.createDiv({ cls: "lp-quote-text", text: row.cells[1] ?? "" });
      q.onclick = () =>
        new RowEditModal(
          this.app,
          "言葉を直す",
          fields,
          [row.cells[0] ?? "", row.cells[1] ?? ""],
          (v) => edit((c) => updateTableRow(c, spec, row.raw, v)),
          () => edit((c) => removeTableRow(c, spec, row.raw))
        ).open();
    });
    const add = box.createEl("button", { cls: "lp-quote-add", text: "＋ 言葉を足す" });
    add.onclick = () =>
      new RowEditModal(this.app, "言葉を足す", fields, ["心に残った言葉", ""], (v) =>
        v[1].trim() ? edit((c) => addTableRow(c, spec, v)) : Promise.resolve(false)
      ).open();
  }

  private exercisePath(): string {
    const dir = this.plugin.settings.storageDir.trim().replace(/^\/+|\/+$/g, "");
    return dir ? `${dir}/LifePlanner - Exercises.md` : "LifePlanner - Exercises.md";
  }

  /** 閉じているときの要約。 */
  private renderFoundationSummary(el: HTMLElement, type: FoundationKind, rows: string[][]): void {
    if (type === "Mission") {
      el.setText(rows[0][0]);
      if (rows.length > 1) {
        el.createSpan({ cls: "lp-fd-more", text: ` ほか${rows.length - 1}件` });
      }
      return;
    }
    el.addClass("is-chips");
    if (type === "Values") {
      rows.slice(0, 8).forEach((r) => el.createSpan({ cls: "lp-fd-chip is-value", text: r[0] || r[1] }));
      if (rows.length > 8) {
        el.createSpan({ cls: "lp-fd-more", text: `ほか${rows.length - 8}件` });
      }
      return;
    }
    for (const [key, label] of HDB_GROUPS) {
      const n = rows.filter((r) => hdbKey(r[0]) === key).length;
      if (n > 0) {
        el.createSpan({ cls: `lp-fd-chip is-${key || "none"}`, text: `${label} ${n}` });
      }
    }
  }

  /** 開いたときの見た目（ミッション＝番号つきの行、価値観＝カード、Have/Do/Be＝種別ごと）。 */
  private renderFoundationView(card: HTMLElement, type: FoundationKind, rows: string[][]): void {
    const view = card.createDiv({ cls: `lp-fd-view is-${type === "Have Do Be" ? "hdb" : type.toLowerCase()}` });
    if (type === "Mission") {
      const list = view.createEl("ol", { cls: "lp-fd-mission" });
      rows.forEach((r) => list.createEl("li", { text: r[0] }));
      return;
    }
    if (type === "Values") {
      rows.forEach((r) => {
        const c = view.createDiv({ cls: "lp-fd-value" });
        c.createDiv({ cls: "lp-fd-value-name", text: r[0] || "（名前なし）" });
        if (r[1]) {
          c.createDiv({ cls: "lp-fd-value-desc", text: r[1] });
        }
      });
      return;
    }
    for (const [key, label, hint] of HDB_GROUPS) {
      const items = rows.filter((r) => hdbKey(r[0]) === key);
      if (items.length === 0) {
        continue;
      }
      const group = view.createDiv({ cls: `lp-fd-hdb-group is-${key || "none"}` });
      const head = group.createDiv({ cls: "lp-fd-hdb-head" });
      head.createSpan({ cls: "lp-fd-hdb-label", text: label });
      head.createSpan({ cls: "lp-fd-hdb-hint", text: hint });
      head.createSpan({ cls: "lp-cycle-count", text: String(items.length) });
      const list = group.createDiv({ cls: "lp-fd-hdb-list" });
      items.forEach((r) => list.createDiv({ cls: "lp-fd-hdb-item", text: r[1] }));
    }
  }

  /** 土台を行ごとに編集する。打つたびに少し待って md へ書き戻す（書き込んだときに初めてファイルを作る）。 */
  private renderFoundationEditor(card: HTMLElement, type: FoundationKind, path: string, label: string, raw: string): void {
    const columns = FOUNDATION_COLUMNS[type];
    const rows = parseFoundation(raw, type);
    const box = card.createDiv({ cls: `lp-cycle-fd is-cols-${columns.length}` });
    const list = box.createDiv({ cls: "lp-cycle-fd-list" });

    // 開いたとき（と自分が最後に書いたとき）の md そのもの。1文字でも違えば上書きしない（#33）
    let base: string | null = this.app.vault.getAbstractFileByPath(path) instanceof TFile ? raw : null;
    let stopped = false;
    const stop = async () => {
      // 入力を退避して編集を閉じ、最新を見せる（閉じたあとの入力が黙って消えないように）
      stopped = true;
      const text = serializeFoundation("", type, rows);
      try {
        const saved = await this.service.saveConflict(label, text);
        new Notice(`${label}がほかで変わっていたので上書きしませんでした。入力は ${saved.path} に残しました`, 10000);
      } catch {
        new Notice(`${label}がほかで変わっていて、入力の退避にも失敗しました。次の文を控えてください：\n${text}`, 0);
      }
      this.flushFoundation = null;
      this.editingDoc = null;
      void this.render();
    };
    const save = async () => {
      if (stopped) return;
      let file = this.app.vault.getAbstractFileByPath(path);
      const filled = rows.some((row) => row.some((cell) => cell.trim().length > 0));
      if (!(file instanceof TFile)) {
        // 開いたときはあったのに消えている → ほかで消された。作り直さない
        if (base !== null) return stop();
        if (!filled) return;
        await this.service.ensureFolder(path);
        const text = serializeFoundation("", type, rows);
        file = await this.app.vault.create(path, text);
        base = text;
        return;
      }
      let conflict = false;
      await this.app.vault.process(file as TFile, (current) => {
        if (current !== base) {
          conflict = true;
          return current;
        }
        const next = serializeFoundation(current, type, rows);
        base = next;
        return next;
      });
      if (conflict) await stop();
    };
    const saveSoon = debounce(() => void save(), 500, true);
    this.flushFoundation = async () => {
      saveSoon.cancel();
      await save();
    };

    const autoGrow = (area: HTMLTextAreaElement) => {
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight}px`;
    };

    const rowOf = new Map<HTMLElement, string[]>();
    const renderRow = (row: string[], focus = false) => {
      const el = list.createDiv({ cls: "lp-cycle-fd-row" });
      rowOf.set(el, row);
      const grip = el.createSpan();
      setIcon(grip, "grip-vertical");
      // 行の上に落とすと、その前（上半分）か後ろ（下半分）へ並べ替える
      makeDraggable({
        handle: grip,
        source: el,
        dropSelector: ".lp-cycle-fd-row",
        canDrop: (target) => list.contains(target),
        onDrop: ({ target, half }) => {
          if (!target) {
            return;
          }
          if (half === "before") {
            list.insertBefore(el, target);
          } else {
            list.insertBefore(el, target.nextSibling);
          }
          const order = Array.from(list.children)
            .map((child) => rowOf.get(child as HTMLElement))
            .filter((r): r is string[] => Boolean(r));
          rows.splice(0, rows.length, ...order);
          void save();
        },
      });
      let first: HTMLElement | null = null;
      columns.forEach((col, i) => {
        if (col.type === "select") {
          const select = el.createEl("select", { cls: "lp-cycle-fd-select", attr: { "aria-label": col.label } });
          const opts = col.options ?? [];
          opts.forEach((opt) => select.createEl("option", { value: opt, text: opt || "—" }));
          const cur = row[i] ?? "";
          const match = opts.find((o) => o.toLowerCase() === cur.trim().toLowerCase());
          if (match) {
            select.value = match;
          } else if (cur.trim()) {
            // 知らない値は消さずに選べるようにしておく
            select.createEl("option", { value: cur, text: cur });
            select.value = cur;
          } else {
            // 空は最初の選択肢として見せる（md は選び直すまで空のまま。以前の画面と同じ）
            select.value = opts[0] ?? "";
          }
          select.onchange = () => {
            row[i] = select.value;
            saveSoon();
          };
          first = first ?? select;
          return;
        }
        const area = el.createEl("textarea", {
          cls: `lp-cycle-fd-text${i === 0 && columns.length > 1 ? " is-key" : ""}`,
          attr: { rows: "1", placeholder: col.placeholder ?? col.label, "aria-label": col.label },
        });
        area.value = row[i] ?? "";
        window.requestAnimationFrame(() => autoGrow(area));
        area.oninput = () => {
          row[i] = area.value;
          autoGrow(area);
          saveSoon();
        };
        first = first ?? area;
      });
      const del = el.createEl("button", { cls: "lp-cycle-icon-btn lp-cycle-fd-del", attr: { "aria-label": "この行を消す" } });
      setIcon(del, "x");
      del.onclick = () => {
        const index = rows.indexOf(row);
        if (index >= 0) {
          rows.splice(index, 1);
        }
        el.remove();
        void save();
      };
      if (focus) {
        window.setTimeout(() => (first as HTMLElement | null)?.focus(), 0);
      }
    };
    rows.forEach((row) => renderRow(row));

    const foot = box.createDiv({ cls: "lp-cycle-fd-foot" });
    const add = foot.createEl("button", { text: "＋ 行を追加" });
    add.onclick = () => {
      const row = columns.map(() => "");
      rows.push(row);
      renderRow(row, true);
    };
    const open = foot.createEl("a", { cls: "lp-cycle-link", text: "md で開く" });
    open.onclick = (event) => {
      event.preventDefault();
      void save().then(() => this.editDoc(path, label));
    };
    if (rows.length === 0) {
      add.click();
    }
  }

  private moveMonth(delta: number): void {
    this.month = shiftMonth(this.month, delta);
    void this.render();
  }
}

/** Have/Do/Be の種別をそろえる（大文字小文字の違いは同じ、空は Have、知らない値は未分類）。
 * 以前の画面は種別が空の行を Have と表示していたので、空は Have として数える。 */
function hdbKey(value: string): string {
  const v = (value || "").trim().toLowerCase();
  return v === "have" || v === "" ? "Have" : v === "do" ? "Do" : v === "be" ? "Be" : "";
}

/** Have/Do/Be のまとまり：[種別の値, 見出し, 説明] */
const HDB_GROUPS: Array<[string, string, string]> = [
  ["Have", "Have", "持ちたいもの"],
  ["Do", "Do", "したいこと"],
  ["Be", "Be", "ありたい姿"],
  ["", "未分類", "編集で種別を選べます"],
];

/** 「＋ 目標を追加」（親なし）の入力を出しているとき addingChildOf に入れる印。 */
const ROOT = "\u0000root";

/** 完了・見送りの知らせに添える文 */
function removedNote(days: number): string {
  return days > 0 ? `。済んでいない割り振り ${days} 日分を外しました` : "";
}

function dueText(left: number): string {
  if (left < 0) {
    return "期限を過ぎました";
  }
  if (left >= 365) {
    return `あと約${Math.round(left / 365)}年`;
  }
  if (left >= 100) {
    return `あと約${Math.round(left / 30)}か月`;
  }
  return `あと${left}日`;
}

function statusKey(status: string): string {
  return ({ 進行中: "active", 候補: "candidate", 保留: "hold", 完了: "done", 見送り: "dropped" } as Record<string, string>)[status] ?? "other";
}

function goalLevel(kind: string): number {
  const index = (GOAL_KINDS as readonly string[]).indexOf(kind);
  return index < 0 ? 7 : index + 1;
}
