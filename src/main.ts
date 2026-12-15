import { Plugin, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, LifePlannerSettingTab, LifePlannerSettings } from "./settings";
import { CycleView } from "./ui/cycle_view";
import {
  CYCLE_GOALS_VIEW_TYPE,
  CYCLE_REVIEW_VIEW_TYPE,
  CYCLE_TODAY_VIEW_TYPE,
  CYCLE_WEEK_VIEW_TYPE,
  LifePlannerViewType,
} from "./ui/view_types";

export default class LifePlannerPlugin extends Plugin {
  settings: LifePlannerSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(CYCLE_TODAY_VIEW_TYPE, (leaf) => new CycleView(leaf, this, "today"));
    this.registerView(CYCLE_WEEK_VIEW_TYPE, (leaf) => new CycleView(leaf, this, "week"));
    this.registerView(CYCLE_GOALS_VIEW_TYPE, (leaf) => new CycleView(leaf, this, "goals"));
    this.registerView(CYCLE_REVIEW_VIEW_TYPE, (leaf) => new CycleView(leaf, this, "review"));

    this.addCommand({
      id: "open-cycle-today",
      name: "サイクル：今日を開く",
      callback: () => void this.openView(CYCLE_TODAY_VIEW_TYPE),
    });
    this.addCommand({
      id: "open-cycle-week",
      name: "サイクル：今週を開く",
      callback: () => void this.openView(CYCLE_WEEK_VIEW_TYPE),
    });
    // obsidian://lifeplanner?view=today|week|review|goals （iPhone のショートカット・ウィジェットから開く用）
    this.registerObsidianProtocolHandler("lifeplanner", (params) => {
      const views: Record<string, LifePlannerViewType> = {
        today: CYCLE_TODAY_VIEW_TYPE,
        week: CYCLE_WEEK_VIEW_TYPE,
        review: CYCLE_REVIEW_VIEW_TYPE,
        goals: CYCLE_GOALS_VIEW_TYPE,
      };
      void this.openView(views[params.view ?? "today"] ?? CYCLE_TODAY_VIEW_TYPE);
    });
    this.addSettingTab(new LifePlannerSettingTab(this.app, this));
    this.addRibbonIcon("refresh-cw", "LifePlanner", () => {
      void this.openView(CYCLE_TODAY_VIEW_TYPE);
    });
  }

  /** 新しいタブではなく、いまの LifePlanner のタブで開く */
  async openView(viewType: LifePlannerViewType, leaf?: WorkspaceLeaf): Promise<void> {
    const target =
      leaf ??
      [CYCLE_TODAY_VIEW_TYPE, CYCLE_WEEK_VIEW_TYPE, CYCLE_REVIEW_VIEW_TYPE, CYCLE_GOALS_VIEW_TYPE]
        .map((type) => this.app.workspace.getLeavesOfType(type)[0])
        .find(Boolean) ??
      this.app.workspace.getLeaf(false);
    await target.setViewState({ type: viewType, active: true });
    this.app.workspace.setActiveLeaf(target, { focus: true });
  }

  async openCycleDay(day: Date, leaf: WorkspaceLeaf): Promise<void> {
    await this.openView(CYCLE_TODAY_VIEW_TYPE, leaf);
    if (leaf.view instanceof CycleView) {
      leaf.view.setDate(day);
    }
  }

  async loadSettings(): Promise<void> {
    const data = ((await this.loadData()) ?? {}) as Record<string, unknown>;
    const pick = (key: "storageDir" | "cycleDir") =>
      typeof data[key] === "string" && (data[key] as string).trim() ? (data[key] as string) : DEFAULT_SETTINGS[key];
    // 以前の画面の設定（navLayout など）は読まない。保存し直すと消える
    this.settings = {
      storageDir: pick("storageDir"),
      cycleDir: pick("cycleDir"),
      goalsView: data.goalsView === "board" ? "board" : "tree",
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
