import { ItemView, WorkspaceLeaf } from "obsidian";
import { GoalsService } from "../services/goals_service";
import { MarkdownRepository } from "../services/markdown_repository";
import { TasksService } from "../services/tasks_service";
import type LifePlannerPlugin from "../main";
import { attachDeleteMenu, enableTapToBlur, registerRowMenuClose } from "./interaction";
import { renderNavigation } from "./navigation";
import { GOAL_TASK_VIEW_TYPE } from "./view_types";
export { GOAL_TASK_VIEW_TYPE };

export class GoalTaskView extends ItemView {
  private plugin: LifePlannerPlugin;
  private goalsService: GoalsService;
  private tasksService: TasksService;
  private listEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private statusTimer: number | null = null;
  private viewEl: HTMLElement | null = null;
  private disposeMenuClose: (() => void) | null = null;
  private taskRows: {
    checkbox: HTMLInputElement;
    goalSelect: HTMLSelectElement;
    titleInput: HTMLInputElement;
  }[] = [];
  private goalOptions: { title: string }[] = [];
  private saveTimer: number | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: LifePlannerPlugin) {
    super(leaf);
    this.plugin = plugin;
    const repository = new MarkdownRepository(this.plugin.app);
    this.goalsService = new GoalsService(
      repository,
      this.plugin.settings.storageDir,
      this.plugin.settings.defaultTags
    );
    this.tasksService = new TasksService(
      repository,
      this.plugin.settings.storageDir,
      this.plugin.settings.defaultTags
    );
  }

  getViewType(): string {
    return GOAL_TASK_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "アクションプラン";
  }

  async onOpen(): Promise<void> {
    const container = this.contentEl;
    container.empty();

    const view = container.createEl("div", { cls: "lifeplanner-view" });
    this.viewEl = view;
    enableTapToBlur(view);
    this.disposeMenuClose = registerRowMenuClose(view);
    view.createEl("h2", { text: "アクションプラン" });
    renderNavigation(
      view,
      GOAL_TASK_VIEW_TYPE,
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

    this.statusEl = view.createEl("div", {
      cls: "lifeplanner-status lifeplanner-goal-task-status",
    });
    const section = view.createEl("div", {
      cls: "lifeplanner-weekly-section lifeplanner-action-plan-section",
    });
    const header = section.createEl("div", { cls: "lifeplanner-weekly-section-header" });
    header.createEl("h3", { text: "タスク一覧" });
    const addButton = header.createEl("button", { text: "追加" });
    section.createEl("div", {
      cls: "lifeplanner-action-plan-hint",
      text: "目標とタスクを編集・整理します。",
    });
    this.listEl = section.createEl("div", {
      cls: "lifeplanner-weekly-list lifeplanner-action-plan-list",
    });
    const hiddenWrap = section.createEl("div", { cls: "lifeplanner-action-plan-hidden" });
    const hiddenHeader = hiddenWrap.createEl("div", {
      cls: "lifeplanner-action-plan-hidden-header",
    });
    const hiddenToggle = hiddenHeader.createEl("button", { text: "非表示リスト" });
    const hiddenList = hiddenWrap.createEl("div", {
      cls: "lifeplanner-weekly-list lifeplanner-action-plan-list is-hidden",
    });

    const listContext = await this.renderTasks(this.listEl, hiddenList, hiddenWrap, hiddenToggle);
    if (this.statusEl) {
      view.appendChild(this.statusEl);
    }

    addButton.addEventListener("click", (event) => {
      event.preventDefault();
      if (!listContext) {
        return;
      }
      this.addTaskRow(this.goalOptions, listContext);
    });
  }

  async onClose(): Promise<void> {
    this.listEl = null;
    this.statusEl = null;
    if (this.statusTimer) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.viewEl = null;
    this.disposeMenuClose?.();
    this.disposeMenuClose = null;
    this.taskRows = [];
    if (this.saveTimer) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private async renderTasks(
    activeList: HTMLElement,
    hiddenList: HTMLElement,
    hiddenWrap: HTMLElement,
    hiddenToggle: HTMLButtonElement
  ): Promise<{
    activeList: HTMLElement;
    hiddenList: HTMLElement;
    updateHiddenCount: () => void;
    moveRow: (row: HTMLElement, done: boolean) => void;
  } | null> {
    if (!this.listEl) {
      return null;
    }
    this.listEl.empty();
    hiddenList.empty();
    this.taskRows = [];
    const tasks = await this.tasksService.listTasks();
    const goals = await this.goalsService.listGoals();
    this.goalOptions = goals.map((goal) => ({ title: goal.title }));
    let hiddenOpen = false;
    const setHiddenOpen = (open: boolean): void => {
      hiddenOpen = open;
      hiddenList.classList.toggle("is-hidden", !hiddenOpen);
    };
    const updateHiddenCount = (): void => {
      const count = hiddenList.querySelectorAll(".lifeplanner-action-plan-row").length;
      hiddenToggle.setText(`非表示リスト (${count})`);
      hiddenWrap.classList.toggle("is-empty", count === 0);
      if (count === 0) {
        setHiddenOpen(false);
      }
    };
    const moveRow = (row: HTMLElement, done: boolean): void => {
      const target = done ? hiddenList : activeList;
      if (row.parentElement !== target) {
        target.appendChild(row);
      }
      updateHiddenCount();
    };
    hiddenToggle.addEventListener("click", (event) => {
      event.preventDefault();
      setHiddenOpen(!hiddenOpen);
    });
    if (tasks.length === 0) {
      const context = { activeList, hiddenList, updateHiddenCount, moveRow };
      this.addTaskRow(this.goalOptions, context);
      updateHiddenCount();
      return context;
    }
    for (const task of tasks) {
      this.addTaskRow(this.goalOptions, { activeList, hiddenList, updateHiddenCount, moveRow }, task.goalId, task.title, task.status === "done");
    }
    updateHiddenCount();
    return { activeList, hiddenList, updateHiddenCount, moveRow };
  }

  private addTaskRow(
    goals: { title: string }[] | undefined,
    context: {
      activeList: HTMLElement;
      hiddenList: HTMLElement;
      updateHiddenCount: () => void;
      moveRow: (row: HTMLElement, done: boolean) => void;
    },
    goalId = "",
    title = "",
    done = false
  ): void {
    if (!this.listEl) {
      return;
    }
    const row = context.activeList.createEl("div", {
      cls: "lifeplanner-action-plan-row lifeplanner-action-plan-task-row",
    });
    const checkbox = row.createEl("input", {
      type: "checkbox",
      cls: "lifeplanner-action-plan-checkbox",
    });
    checkbox.checked = done;
    const select = row.createEl("select", { cls: "lifeplanner-action-plan-select" });
    const placeholder = select.createEl("option", { text: "目標を選択", value: "" });
    placeholder.disabled = true;
    placeholder.selected = !goalId;
    const goalList = goals ?? this.goalOptions;
    if (goalList.length === 0) {
      select.createEl("option", { text: "目標が未登録", value: "" });
    } else {
      for (const goal of goalList) {
        select.createEl("option", { text: goal.title, value: goal.title });
      }
    }
    if (goalId && !goalList.some((goal) => goal.title === goalId)) {
      select.createEl("option", { text: goalId, value: goalId });
    }
    select.value = goalId;
    const input = row.createEl("input", {
      type: "text",
      cls: "lifeplanner-action-plan-input",
    });
    input.placeholder = "タスク内容";
    input.value = title;
    const menuScope = this.viewEl ?? this.listEl ?? row;

    const onChange = () => this.scheduleSave();
    checkbox.addEventListener("change", () => {
      context.moveRow(row, checkbox.checked);
      onChange();
    });
    select.addEventListener("change", onChange);
    input.addEventListener("input", onChange);
    attachDeleteMenu(row, menuScope, () => {
      row.remove();
      this.taskRows = this.taskRows.filter((item) => item.titleInput !== input);
      context.updateHiddenCount();
      this.scheduleSave();
    });
    this.taskRows.push({ checkbox, goalSelect: select, titleInput: input });
    context.moveRow(row, done);
  }

  private scheduleSave(): void {
    if (this.saveTimer) {
      window.clearTimeout(this.saveTimer);
    }
    this.saveTimer = window.setTimeout(() => {
      void this.saveTasks();
    }, 300);
  }

  private async saveTasks(): Promise<void> {
    if (!this.listEl) {
      return;
    }
    const tasks = this.taskRows
      .map((row) => ({
        goalId: row.goalSelect.value.trim(),
        title: row.titleInput.value.trim(),
        status: row.checkbox.checked ? "done" : "todo",
      }))
      .filter((task) => task.goalId || task.title)
      .map((task, index) => ({
        id: `task-${index}`,
        ...task,
      }));
    await this.tasksService.saveTasks(tasks as Parameters<typeof this.tasksService.saveTasks>[0]);
  }

  private setStatus(message: string): void {
    if (!this.statusEl) {
      return;
    }
    this.statusEl.setText(message);
    this.statusEl.classList.add("is-visible");
    if (this.statusTimer) {
      window.clearTimeout(this.statusTimer);
    }
    this.statusTimer = window.setTimeout(() => {
      this.statusEl?.classList.remove("is-visible");
      this.statusEl?.setText("");
      this.statusTimer = null;
    }, 3500);
  }
}
