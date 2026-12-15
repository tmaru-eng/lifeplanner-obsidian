import { App, PluginSettingTab, Setting } from "obsidian";
import type LifePlannerPlugin from "./main";

export interface LifePlannerSettings {
  /** ミッション・価値観・Have/Do/Be の md がある場所 */
  storageDir: string;
  /** サイクル（目標・日次・振り返り）の md がある場所 */
  cycleDir: string;
  /** 目標タブの表示：階層（親子のツリー）か状態（かんばん） */
  goalsView: "tree" | "board";
}

export const DEFAULT_SETTINGS: LifePlannerSettings = {
  storageDir: "50_Projects/LifePlanner",
  cycleDir: "50_Projects/LifePlanner/サイクル",
  goalsView: "tree",
};

export class LifePlannerSettingTab extends PluginSettingTab {
  private plugin: LifePlannerPlugin;

  constructor(app: App, plugin: LifePlannerPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("土台の保存先")
      .setDesc("ミッション・価値観・Have/Do/Be の md があるフォルダ")
      .addText((text) =>
        text.setValue(this.plugin.settings.storageDir).onChange(async (value) => {
          this.plugin.settings.storageDir = value.trim() || DEFAULT_SETTINGS.storageDir;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName("サイクルの保存先")
      .setDesc("目標・日次・振り返りの md があるフォルダ")
      .addText((text) =>
        text.setValue(this.plugin.settings.cycleDir).onChange(async (value) => {
          this.plugin.settings.cycleDir = value.trim() || DEFAULT_SETTINGS.cycleDir;
          await this.plugin.saveSettings();
        })
      );
  }
}
