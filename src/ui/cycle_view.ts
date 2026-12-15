import { ItemView, MarkdownRenderer, Notice, TAbstractFile, TFile, WorkspaceLeaf, debounce, setIcon } from "obsidian";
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
  weekOfMonth,
} from "../services/cycle_logic";
import { CycleService, DailyRecord, GoalRecord } from "../services/cycle_service";
import { enableTapToBlur } from "./interaction";
import { renderNavigation } from "./navigation";
import { BUILTIN_TEMPLATE_BY_VIEW } from "../services/section_templates";
import { LifePlannerType, resolveLifePlannerPath } from "../storage/path_resolver";
import {
  CYCLE_GOALS_VIEW_TYPE,
  CYCLE_MISSION_VIEW_TYPE,
  HAVE_DO_BE_VIEW_TYPE,
  MISSION_VIEW_TYPE,
  VALUES_VIEW_TYPE,
  CYCLE_REVIEW_VIEW_TYPE,
  CYCLE_TODAY_VIEW_TYPE,
  CYCLE_WEEK_VIEW_TYPE,
  LifePlannerViewType,
} from "./view_types";

export type CycleMode = "today" | "week" | "goals" | "review" | "mission";

const MODE_VIEW: Record<CycleMode, LifePlannerViewType> = {
  today: CYCLE_TODAY_VIEW_TYPE,
  week: CYCLE_WEEK_VIEW_TYPE,
  goals: CYCLE_GOALS_VIEW_TYPE,
  review: CYCLE_REVIEW_VIEW_TYPE,
  mission: CYCLE_MISSION_VIEW_TYPE,
};

const MODE_TITLE: Record<CycleMode, string> = {
  today: "今日",
  week: "今週",
  goals: "目標",
  review: "振り返り",
  mission: "ミッション",
};

const WEEKDAY = ["日", "月", "火", "水", "木", "金", "土"];

export class CycleView extends ItemView {
  private plugin: LifePlannerPlugin;
  private mode: CycleMode;
  private service: CycleService;
  private bodyEl: HTMLElement | null = null;
  private date = new Date();
  private week = isoWeek(new Date());
  private month = monthKey(new Date());
  private kindFilter = "";
  private rendering = false;
  private pending = false;
  private selfWriteUntil = 0;
  private refresh = debounce(() => void this.render(), 300, true);
  private refocusAdd = false;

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
    this.bodyEl = view.createEl("div", { cls: "lp-cycle-body" });
    const onChange = (file: TAbstractFile) => {
      if (this.service.isCyclePath(file.path) && Date.now() > this.selfWriteUntil) {
        this.refresh();
      }
    };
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
    this.selfWriteUntil = Date.now() + 600;
    window.setTimeout(() => void this.render(), 150);
  }

  private async render(): Promise<void> {
    if (!this.bodyEl) {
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
        this.renderGoals(fragment);
      } else if (this.mode === "mission") {
        await this.renderMission(fragment);
      } else {
        await this.renderReview(fragment);
      }
      this.renderConflicts(fragment);
      body.empty();
      body.appendChild(fragment);
      this.contentEl.scrollTop = scroll;
      if (this.refocusAdd) {
        this.refocusAdd = false;
        body.querySelector<HTMLInputElement>(".lp-cycle-add input[type=text]")?.focus();
      }
    } finally {
      this.rendering = false;
      if (this.pending) {
        this.pending = false;
        void this.render();
      }
    }
  }

  private renderConflicts(parent: HTMLElement): void {
    const copies = this.service.conflictCopies();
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
      const file = this.app.metadataCache.getFirstLinkpathDest(name, "");
      if (file) {
        void this.openFile(file);
      }
    };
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

    // メンケアの日は数字より先に言葉を出す
    if (care) {
      const banner = parent.createDiv({ cls: "lp-cycle-card lp-cycle-care" });
      banner.createDiv({ cls: "lp-cycle-care-title", text: "今日はゆっくりで大丈夫" });
      banner.createDiv({ cls: "lp-cycle-note", text: daily.note || "できることを1つだけ。持ち越しには手をつけなくてかまいません。" });
    }

    this.renderWeekStrip(parent, this.date);

    const hero = parent.createDiv({ cls: "lp-cycle-card lp-cycle-hero is-compact" });
    this.ring(hero, stats.rate, care ? 44 : 56);
    const summary = hero.createDiv({ cls: "lp-cycle-hero-text" });
    summary.createDiv({
      cls: "lp-cycle-hero-count",
      text: stats.planned > 0 ? `${stats.done} / ${stats.planned} 件 完了` : "まだ0件。1つだけ足してみましょう",
    });
    if (!care && daily.note) {
      summary.createDiv({ cls: "lp-cycle-note", text: daily.note });
    }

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
      h.createSpan({ cls: "lp-cycle-count", text: `${tasks.filter((t) => t.done).length}/${tasks.length}` });
      if (key === "carried" && care) {
        card.createDiv({ cls: "lp-cycle-muted", text: "今日は手をつけなくてよい" });
      }
      if (tasks.length === 0) {
        card.createDiv({ cls: "lp-cycle-empty", text: "まだありません。下の欄から足せます。" });
      }
      const list = card.createDiv({ cls: "lp-cycle-tasks" });
      tasks.forEach((task) => this.taskRow(list, daily, task));
      if (key === "today") {
        this.renderAddTask(card, dateKey, subGoals, usedThisWeek);
      }
    });

    if (daily.file) {
      const open = parent.createEl("a", { cls: "lp-cycle-link lp-cycle-foot", text: "この日のファイルを開く" });
      open.onclick = () => void this.openFile(daily.file as TFile);
    }
  }

  private taskRow(list: HTMLElement, daily: DailyRecord, task: DailyRecord["tasks"][number]): void {
    const row = list.createDiv({
      cls: `lp-cycle-task${task.done ? " is-done" : ""}${task.moved ? " is-moved" : ""}`,
    });
    const label = row.createEl("label", { cls: "lp-cycle-task-main" });
    if (task.moved) {
      label.createSpan({ cls: "lp-cycle-moved-mark", text: "→" });
    } else {
      const box = label.createEl("input", { type: "checkbox" });
      box.checked = task.done;
      box.onchange = async () => {
        if (!daily.file) {
          return;
        }
        const ok = await this.service.toggleTask(daily.file, task, box.checked);
        if (!ok) {
          new Notice("ファイルが別の場所で変わっていたので、表示を読み直します");
        }
        await this.afterWrite();
      };
    }
    const text = label.createDiv({ cls: "lp-cycle-task-text" });
    text.createSpan({ text: this.stripLinks(task.text) || task.text });
    if (task.moved) {
      text.createSpan({ cls: "lp-cycle-muted", text: " 翌日へ移動済み" });
    }
    task.links.forEach((link) => this.goalPill(text, link));
    if (task.done || task.moved || !daily.file) {
      return;
    }
    const actions = row.createDiv({ cls: "lp-cycle-task-actions" });
    const later = actions.createEl("button", { cls: "lp-cycle-icon-btn", attr: { "aria-label": "明日へ回す", title: "明日へ回す" } });
    setIcon(later, "chevrons-right");
    later.onclick = async () => {
      const ok = await this.service.moveToNextDay(daily.file as TFile, daily.dateKey, task);
      if (!ok) {
        new Notice("移せませんでした。表示を読み直します");
      }
      await this.afterWrite();
    };
    const remove = actions.createEl("button", { cls: "lp-cycle-icon-btn", attr: { "aria-label": "消す", title: "消す" } });
    setIcon(remove, "x");
    remove.onclick = async () => {
      if (!window.confirm(`「${this.stripLinks(task.text)}」を消しますか？`)) {
        return;
      }
      await this.service.removeTask(daily.file as TFile, task);
      await this.afterWrite();
    };
  }

  private renderAddTask(parent: HTMLElement, dateKey: string, subGoals: GoalRecord[], used: Set<string>): void {
    const add = parent.createDiv({ cls: "lp-cycle-add" });
    const row = add.createDiv({ cls: "lp-cycle-add-row" });
    const input = row.createEl("input", {
      type: "text",
      attr: { placeholder: "1〜2日で終わるタスクを追加" },
    });
    const select = row.createEl("select");
    select.createEl("option", { value: "", text: "小目標なし" });
    subGoals.forEach((goal) => select.createEl("option", { value: goal.name, text: goal.name }));
    const button = row.createEl("button", { text: "追加", cls: "mod-cta" });
    const submit = async (value: string, goal: string) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return;
      }
      await this.service.addTask(dateKey, goal ? `${trimmed}（[[${goal}]]）` : trimmed);
      input.value = "";
      this.refocusAdd = true;
      await this.afterWrite();
    };
    button.onclick = () => void submit(input.value, select.value);
    input.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        void submit(input.value, select.value);
      }
    };

    // 小目標に書いたタスク案から1タップで足す
    if (subGoals.length === 0) {
      return;
    }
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
    );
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
      });
      cell.onclick = () => {
        this.date = day;
        if (this.mode === "today") {
          void this.render();
        }
      };
    });
  }

  // ---------- 今週 ----------

  private async renderWeek(parent: HTMLElement): Promise<void> {
    const monday = mondayOfIsoWeek(this.week) ?? new Date();
    const sunday = addDays(monday, 6);
    const goals = this.service.listGoals();
    const current = this.activeSubGoals(goals, this.week);
    const dailies = await Promise.all(weekDays(monday).map((day) => this.service.readDaily(toDateKey(day))));
    const allTasks = dailies.flatMap((d) => d.tasks);
    const weekStats = uniqueStats(allTasks);

    this.header(
      parent,
      `${this.week}（${monday.getMonth() + 1}月の${weekOfMonth(monday)}週目）`,
      `${monday.getMonth() + 1}/${monday.getDate()} 〜 ${sunday.getMonth() + 1}/${sunday.getDate()}`,
      () => this.moveWeek(-1),
      () => this.moveWeek(1),
      () => {
        this.week = isoWeek(new Date());
        void this.render();
      },
      "今週"
    );

    const hero = parent.createDiv({ cls: "lp-cycle-card lp-cycle-hero is-compact" });
    this.ring(hero, weekStats.rate, 56);
    const text = hero.createDiv({ cls: "lp-cycle-hero-text" });
    text.createDiv({ cls: "lp-cycle-hero-count", text: `小目標 ${current.length} 件 ・ タスク ${weekStats.done}/${weekStats.planned}` });
    const care = dailies.filter((d) => d.mode === "メンケア").length;
    if (care > 0) {
      text.createDiv({ cls: "lp-cycle-badge is-care", text: `メンケアの日 ${care} 日` });
    }
    this.renderWeekStripFor(parent, dailies);
    await this.renderLastTry(parent, monday);

    const grid = parent.createDiv({ cls: "lp-cycle-grid" });
    if (current.length === 0) {
      grid.createDiv({
        cls: "lp-cycle-empty lp-cycle-card",
        text: "この週の小目標はまだありません。下から追加するか、Claude Code に「目標決めしよう」と話しかけてください。",
      });
    }
    current.forEach((goal) => this.subGoalCard(grid, goal, allTasks.filter((t) => t.links.includes(goal.name))));

    const prevWeek = shiftIsoWeek(this.week, -1);
    const leftovers = goals.filter((g) => g.kind === "小目標" && g.status === "進行中" && g.week && g.week < this.week);
    if (leftovers.length > 0) {
      const card = parent.createDiv({ cls: "lp-cycle-card" });
      card.createDiv({ cls: "lp-cycle-card-title", text: "前の週から残っている小目標" });
      leftovers.forEach((goal) => {
        const row = card.createDiv({ cls: "lp-cycle-row" });
        const label = row.createDiv({ cls: "lp-cycle-row-label" });
        label.createSpan({ text: goal.name });
        label.createSpan({ cls: "lp-cycle-muted", text: ` ${goal.week === prevWeek ? "先週" : goal.week}` });
        const actions = row.createDiv({ cls: "lp-cycle-actions" });
        const move = actions.createEl("button", { text: "この週へ" });
        move.onclick = async () => {
          await this.service.setGoalFields(goal.file, { week: this.week });
          await this.afterWrite();
        };
        const done = actions.createEl("button", { text: "完了" });
        done.onclick = async () => {
          await this.service.setGoalFields(goal.file, { status: "完了" });
          await this.afterWrite();
        };
      });
    }

    this.renderAddSubGoal(parent, goals);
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
    void this.render();
  }

  private subGoalCard(parent: HTMLElement, goal: GoalRecord, tasks: DailyRecord["tasks"]): void {
    const card = parent.createDiv({ cls: "lp-cycle-card lp-cycle-goal" });
    const head = card.createDiv({ cls: "lp-cycle-card-head" });
    const title = head.createEl("a", { cls: "lp-cycle-card-title lp-cycle-link", text: goal.name });
    title.onclick = () => void this.openFile(goal.file);
    if (goal.priority) {
      head.createSpan({ cls: `lp-cycle-prio is-p${goal.priority}`, text: `P${goal.priority}` });
    }
    if (goal.parent) {
      const p = card.createDiv({ cls: "lp-cycle-muted" });
      p.createSpan({ text: "↑ " });
      this.goalPill(p, goal.parent);
    }
    const stats = uniqueStats(tasks);
    this.bar(card, stats.done, stats.planned);
    const allDone = stats.planned > 0 && stats.done === stats.planned;
    card.createDiv({
      cls: "lp-cycle-muted",
      text: stats.planned ? `タスク ${stats.done}/${stats.planned}${allDone ? " ・ ぜんぶ完了" : ""}` : "この週のタスクはまだありません",
    });
    const actions = card.createDiv({ cls: "lp-cycle-actions" });
    const finish = actions.createEl("button", { text: "完了にする" });
    finish.onclick = async () => {
      await this.service.setGoalFields(goal.file, { status: "完了" });
      new Notice(`「${goal.name}」を完了にしました`);
      await this.afterWrite();
    };
  }

  private renderAddSubGoal(parent: HTMLElement, goals: GoalRecord[]): void {
    const details = parent.createEl("details", { cls: "lp-cycle-card lp-cycle-add-goal" });
    details.createEl("summary", { text: "＋ 小目標を追加" });
    const form = details.createDiv({ cls: "lp-cycle-form" });
    const name = form.createEl("input", { type: "text", attr: { placeholder: "1週間で終わる小目標" } });
    const parentSelect = form.createEl("select");
    parentSelect.createEl("option", { value: "", text: "親の目標（任意）" });
    goals
      .filter((g) => g.kind !== "小目標" && g.status === "進行中")
      .forEach((g) => parentSelect.createEl("option", { value: g.name, text: `${g.name}（${g.kind}）` }));
    const prio = form.createEl("select");
    [1, 2, 3].forEach((p) => prio.createEl("option", { value: String(p), text: `優先度 ${p}` }));
    prio.value = "2";
    const button = form.createEl("button", { text: "追加", cls: "mod-cta" });
    button.onclick = async () => {
      try {
        await this.service.createGoal({
          name: name.value,
          kind: "小目標",
          parent: parentSelect.value,
          week: this.week,
          priority: Number(prio.value),
        });
        await this.afterWrite();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error));
      }
    };
  }

  /** 先週の振り返りの try を1行で出す。 */
  private async renderLastTry(parent: HTMLElement, monday: Date): Promise<void> {
    const prevMonday = addDays(monday, -7);
    const slot = reviewSlot(prevMonday);
    const doc = await this.service.readMonthDoc("reviews", slot.month);
    if (!doc.file) {
      return;
    }
    const tryText = this.service.lastTry(doc.content);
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
      .sort((a, b) => goalLevel(a.kind) - goalLevel(b.kind));
    const childCount = (name: string) =>
      all.filter((g) => g.kind === "小目標" && g.status === "進行中" && g.parent === name).length;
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

    const board = parent.createDiv({ cls: "lp-cycle-board" });
    const today = new Date();
    GOAL_STATUSES.forEach((status) => {
      const items = goals.filter((g) => g.status === status);
      const column = board.createDiv({ cls: `lp-cycle-column is-${statusKey(status)}` });
      if (status === "見送り" || status === "完了") {
        column.addClass("is-collapsed-mobile");
      }
      const h = column.createDiv({ cls: "lp-cycle-column-head" });
      h.onclick = () => column.toggleClass("is-open", !column.hasClass("is-open"));
      h.createSpan({ text: status });
      h.createSpan({ cls: "lp-cycle-count", text: String(items.length) });
      const list = column.createDiv({ cls: "lp-cycle-column-list" });
      if (items.length === 0) {
        list.createDiv({ cls: "lp-cycle-empty", text: "なし" });
      }
      items.forEach((goal) => {
        const card = list.createDiv({ cls: "lp-cycle-goal-card" });
        const top = card.createDiv({ cls: "lp-cycle-goal-top" });
        top.createSpan({ cls: `lp-cycle-kind is-l${goalLevel(goal.kind)}`, text: goal.kind || "種類なし" });
        const title = card.createEl("a", { cls: "lp-cycle-goal-name", text: goal.name });
        title.onclick = () => void this.openFile(goal.file);
        const left = daysUntil(goal.due, today);
        if (left !== null && status !== "完了" && status !== "見送り") {
          card.createDiv({
            cls: `lp-cycle-due${left >= 0 && left <= 14 ? " is-soon" : ""}`,
            text: dueText(left),
          });
        }
        if (goal.parent) {
          const p = card.createDiv({ cls: "lp-cycle-goal-parent" });
          p.setText(`↑ ${goal.parent}`);
        }
        const children = goal.kind === "小目標" ? 0 : childCount(goal.name);
        if (children > 0) {
          card.createDiv({ cls: "lp-cycle-goal-parent", text: `進行中の小目標 ${children}件` });
        }
        const select = top.createEl("select", { cls: "lp-cycle-status-select", attr: { "aria-label": "状態を変える" } });
        GOAL_STATUSES.forEach((s) => select.createEl("option", { value: s, text: s }));
        select.value = goal.status;
        select.onchange = async () => {
          await this.service.setGoalFields(goal.file, { status: select.value });
          await this.afterWrite();
        };
      });
    });
  }

  // ---------- 振り返り ----------

  private async renderReview(parent: HTMLElement): Promise<void> {
    const [y, m] = this.month.split("-").map(Number);
    this.header(
      parent,
      `${y}年${m}月の振り返り`,
      "1on1 は Claude Code に「1on1しよう」と話しかけて始めます",
      () => this.moveMonth(-1),
      () => this.moveMonth(1),
      () => {
        this.month = monthKey(new Date());
        void this.render();
      },
      "今月"
    );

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

    const slot = reviewSlot(new Date());
    const thisReview = await this.service.readMonthDoc("reviews", slot.month);
    const done1on1 = this.service.hasSectionFor(thisReview.content, isoWeek(new Date()));
    const call = parent.createDiv({ cls: `lp-cycle-card lp-cycle-1on1${done1on1 ? " is-done" : ""}` });
    call.createDiv({
      cls: "lp-cycle-card-title",
      text: done1on1 ? `今週（${isoWeek(new Date())}）の1on1は記録済み` : `今週（${isoWeek(new Date())}）の1on1はまだです`,
    });
    if (!done1on1) {
      call.createDiv({ cls: "lp-cycle-muted", text: "Claude Code に「1on1しよう」と話しかけると、メンタル → 目標 → KPT の順に聞いてくれます。" });
      const copy = call.createEl("button", { text: "「1on1しよう」をコピー", cls: "mod-cta" });
      copy.onclick = async () => {
        await navigator.clipboard.writeText("1on1しよう");
        new Notice("コピーしました");
      };
    }

    const columns = parent.createDiv({ cls: "lp-cycle-review" });
    for (const [folder, label] of [
      ["reviews", "週次振り返り"],
      ["feedback", "週次フィードバック"],
    ] as const) {
      const card = columns.createDiv({ cls: "lp-cycle-card lp-cycle-doc" });
      const head = card.createDiv({ cls: "lp-cycle-card-head" });
      head.createSpan({ cls: "lp-cycle-card-title", text: label });
      const doc = await this.service.readMonthDoc(folder, this.month);
      if (doc.file) {
        const open = head.createEl("a", { cls: "lp-cycle-link", text: "開く" });
        open.onclick = () => void this.openFile(doc.file as TFile);
        const bodyEl = card.createDiv({ cls: "lp-cycle-markdown markdown-rendered" });
        const content = doc.content.replace(/^#\s+.*\n/, "");
        await MarkdownRenderer.render(this.app, content, bodyEl, doc.file.path, this);
      } else {
        card.createDiv({ cls: "lp-cycle-empty", text: "この月の記録はまだありません。" });
      }
    }
  }

  // ---------- ミッション ----------

  private async renderMission(parent: HTMLElement): Promise<void> {
    const head = parent.createDiv({ cls: "lp-cycle-head" });
    const text = head.createDiv({ cls: "lp-cycle-head-text" });
    text.createDiv({ cls: "lp-cycle-title", text: "ミッション" });
    text.createDiv({ cls: "lp-cycle-sub", text: "目標を決めるとき・週末の1on1で読み返す" });

    // ミッション → 目標 のつながりを見せる
    const goals = this.service
      .listGoals()
      .filter((g) => g.kind !== "小目標" && g.status === "進行中")
      .sort((a, b) => goalLevel(a.kind) - goalLevel(b.kind));
    const link = parent.createDiv({ cls: "lp-cycle-card lp-cycle-mission-goals" });
    const lh = link.createDiv({ cls: "lp-cycle-card-head" });
    lh.createSpan({ cls: "lp-cycle-card-title", text: "いま進めている目標" });
    const toGoals = lh.createEl("a", { cls: "lp-cycle-link", text: "目標へ" });
    toGoals.onclick = () => void this.plugin.navigateToTarget({ type: "view", viewType: CYCLE_GOALS_VIEW_TYPE }, this.leaf);
    if (goals.length === 0) {
      link.createDiv({ cls: "lp-cycle-muted", text: "まだありません。「目標」で候補から選ぶと、ここに出ます。" });
    } else {
      const chips = link.createDiv({ cls: "lp-cycle-chips" });
      goals.forEach((goal) => {
        const chip = chips.createEl("button", { cls: "lp-cycle-chip is-solid", text: goal.name });
        chip.setAttr("title", goal.kind);
        chip.onclick = () => void this.openFile(goal.file);
      });
    }

    const sections: Array<[LifePlannerType, string, LifePlannerViewType]> = [
      ["Mission", "ミッション", MISSION_VIEW_TYPE],
      ["Values", "価値観", VALUES_VIEW_TYPE],
      ["Have Do Be", "Have / Do / Be", HAVE_DO_BE_VIEW_TYPE],
    ];
    for (const [type, label, viewType] of sections) {
      const path = resolveLifePlannerPath(type, this.plugin.settings.storageDir);
      const file = this.app.vault.getAbstractFileByPath(path);
      const card = parent.createEl("details", { cls: "lp-cycle-card lp-cycle-doc lp-cycle-mission-doc" });
      if (type === "Mission") {
        card.open = true;
      }
      const summary = card.createEl("summary", { cls: "lp-cycle-card-head" });
      summary.createSpan({ cls: "lp-cycle-card-title", text: label });
      const edit = summary.createEl("a", { cls: "lp-cycle-link", text: "編集" });
      edit.onclick = (event) => {
        event.preventDefault();
        const templateId = BUILTIN_TEMPLATE_BY_VIEW.get(viewType);
        void this.plugin.navigateToTarget(
          templateId ? { type: "template", templateId } : { type: "view", viewType },
          this.leaf
        );
      };
      const content =
        file instanceof TFile
          ? (await this.app.vault.cachedRead(file)).replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^\s*#\s+.*\n/, "").trim()
          : "";
      if (!content || /^-\s*$/.test(content)) {
        card.createDiv({
          cls: "lp-cycle-empty",
          text: file ? "まだ書かれていません。「編集」から書けます。" : `${path} がありません。設定の保存先を確かめてください。`,
        });
        continue;
      }
      const body = card.createDiv({ cls: "lp-cycle-markdown markdown-rendered" });
      await MarkdownRenderer.render(this.app, content, body, path, this);
    }
  }

  private moveMonth(delta: number): void {
    this.month = shiftMonth(this.month, delta);
    void this.render();
  }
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
