import { App, Modal } from "obsidian";

export interface RowField {
  label: string;
  type: "text" | "textarea" | "select";
  options?: string[];
  placeholder?: string;
}

/**
 * 1行（1件）を縦に並べて編集する入力画面。約束・心に残った言葉などで共通に使う。
 * 保存・削除の書き込みは呼び出し側（行単位で書く）。
 */
export class RowEditModal extends Modal {
  constructor(
    app: App,
    private heading: string,
    private fields: RowField[],
    private values: string[],
    /** false を返すと閉じない（書けなかったとき入力を残す） */
    private onSave: (values: string[]) => Promise<boolean | void>,
    private onDelete?: () => Promise<boolean | void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("lp-row-modal");
    this.titleEl.setText(this.heading);
    const form = this.contentEl.createDiv({ cls: "lp-row-form" });
    const inputs: Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> = [];
    this.fields.forEach((field, i) => {
      const wrap = form.createEl("label", { cls: "lp-row-field" });
      wrap.createSpan({ cls: "lp-row-label", text: field.label });
      let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (field.type === "select") {
        const select = wrap.createEl("select");
        const options = [...(field.options ?? [])];
        if (this.values[i] && !options.includes(this.values[i])) options.push(this.values[i]);
        options.forEach((o) => select.createEl("option", { value: o, text: o }));
        select.value = this.values[i] || options[0] || "";
        input = select;
      } else if (field.type === "textarea") {
        const area = wrap.createEl("textarea", { attr: { rows: "4", placeholder: field.placeholder ?? "" } });
        area.value = this.values[i] ?? "";
        input = area;
      } else {
        const text = wrap.createEl("input", { type: "text", attr: { placeholder: field.placeholder ?? "" } });
        text.value = this.values[i] ?? "";
        input = text;
      }
      inputs.push(input);
    });
    const actions = this.contentEl.createDiv({ cls: "lp-row-actions" });
    if (this.onDelete) {
      const del = actions.createEl("button", { text: "消す", cls: "mod-warning" });
      del.onclick = async () => {
        if (!window.confirm("消しますか？")) return;
        if ((await this.onDelete?.()) === false) return;
        this.close();
      };
    }
    const save = actions.createEl("button", { text: "保存", cls: "mod-cta" });
    save.onclick = async () => {
      if ((await this.onSave(inputs.map((el) => el.value))) === false) return;
      this.close();
    };
    window.setTimeout(() => inputs.find((el) => !(el instanceof HTMLSelectElement))?.focus(), 50);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
