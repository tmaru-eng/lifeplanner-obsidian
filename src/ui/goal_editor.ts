// 目標の編集画面。名前・種類・状態・期限・親・週と、本文の「## 見出し」ごとの欄を、その場で書き換える。
// 保存形式は md のまま（属性は frontmatter、文章は ## ごと）。打つと少し待って書き戻す。
import { App, Modal, Notice, TFile, debounce } from "obsidian";
import type { CycleService, GoalRecord } from "../services/cycle_service";
import { GOAL_KINDS, GOAL_STATUSES, isoWeek, shiftIsoWeek } from "../services/cycle_logic";
import { normalizeSectionBody, readGoalSectionAt, readGoalSections, replaceGoalSectionAt } from "../services/goal_doc";
import { descendantNames, kindLevel } from "../services/goal_tree";

export class GoalEditorModal extends Modal {
  private changed = false;
  private flushBody: (() => Promise<void>) | null = null;
  private texts: (() => string) | null = null;

  /** 書きかけを保存する。失敗したら知らせて false。 */
  private async flushSafely(): Promise<boolean> {
    try {
      await this.flushBody?.();
      return true;
    } catch (error) {
      const copied = await this.copyTexts();
      new Notice(
        `${error instanceof Error ? error.message : "保存できませんでした"}。${
          copied ? "書いた中身はクリップボードにも残しました。" : ""
        }もう一度「閉じる」を押すか、md で開いて直してください`,
        10000
      );
      return false;
    }
  }

  private async copyTexts(): Promise<boolean> {
    if (!this.texts) {
      return false;
    }
    try {
      await navigator.clipboard.writeText(this.texts());
      return true;
    } catch {
      return false;
    }
  }

  constructor(
    app: App,
    private service: CycleService,
    private goal: GoalRecord,
    private all: GoalRecord[],
    private onDone: (changed: boolean) => void
  ) {
    super(app);
  }

  async onOpen(): Promise<void> {
    this.modalEl.addClass("lp-goal-editor");
    this.titleEl.setText("目標を編集");
    const { contentEl } = this;
    contentEl.empty();
    const file = this.goal.file;

    // 名前（確定したときにファイル名も変える）
    const nameField = this.field(contentEl, "名前");
    const name = nameField.createEl("input", { type: "text", cls: "lp-goal-editor-name" });
    name.value = this.goal.name;
    const commitName = async () => {
      const next = name.value.trim();
      if (!next || next === this.goal.name) {
        name.value = this.goal.name;
        return;
      }
      try {
        const oldName = this.goal.name;
        await this.service.renameGoal(file, next);
        this.goal = { ...this.goal, name: file.basename };
        // 手元の一覧も新しい名前にそろえる（種類の検査や親の候補で使う）
        this.all = this.all.map((g) =>
          g.name === oldName ? { ...g, name: file.basename } : g.parent === oldName ? { ...g, parent: file.basename } : g
        );
        name.value = file.basename;
        this.changed = true;
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 10000);
        // 名前だけ変わって参照の修正で失敗したときは、新しい名前に合わせる
        if (file.basename !== this.goal.name) {
          const oldName = this.goal.name;
          this.goal = { ...this.goal, name: file.basename };
          this.all = this.all.map((g) => (g.name === oldName ? { ...g, name: file.basename } : g));
          this.changed = true;
          // 直せなかった参照を、あとから直し直せるようにする
          const retry = nameField.createEl("a", { cls: "lp-cycle-link", text: "参照を直し直す" });
          retry.onclick = async () => {
            try {
              await this.service.repairRename(oldName, file.basename);
              new Notice("参照を直しました");
              retry.remove();
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e), 10000);
            }
          };
        }
        name.value = this.goal.name;
      }
    };
    name.addEventListener("change", () => void commitName());
    name.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        name.blur();
      }
    });

    const grid = contentEl.createDiv({ cls: "lp-goal-editor-grid" });

    // 状態は押すだけで変わるボタン
    const statusField = this.field(grid, "状態", "is-wide");
    const seg = statusField.createDiv({ cls: "lp-cycle-seg lp-goal-editor-status" });
    const statusButtons = GOAL_STATUSES.map((s) => {
      const b = seg.createEl("button", { text: s, cls: s === this.goal.status ? "is-active" : "" });
      b.onclick = async () => {
        let removed = 0;
        const ok = await this.trySave(async () => {
          removed = await this.service.setGoalStatus(this.goal, s);
        });
        if (!ok) return;
        if (removed > 0) new Notice(`済んでいない割り振り ${removed} 日分を外しました`);
        this.goal = { ...this.goal, status: s };
        statusButtons.forEach((x) => x.toggleClass("is-active", x === b));
      };
      return b;
    });

    const kind = this.field(grid, "種類").createEl("select");
    GOAL_KINDS.forEach((k) => kind.createEl("option", { value: k, text: k }));
    kind.value = this.goal.kind;
    kind.onchange = async () => {
      // 親より下、子より上の種類でないと階層が崩れるので止める
      const parentGoal = this.all.find((g) => g.name === this.goal.parent);
      const children = this.all.filter((g) => g.parent === this.goal.name);
      const level = kindLevel(kind.value);
      if (parentGoal && kindLevel(parentGoal.kind) >= level) {
        new Notice(`親（${parentGoal.kind}）より下の種類にしてください。先に親を変えると選べます`);
        kind.value = this.goal.kind;
        return;
      }
      const lower = children.find((c) => kindLevel(c.kind) <= level);
      if (lower) {
        new Notice(`子の「${lower.name}」（${lower.kind}）より上の種類にしてください`);
        kind.value = this.goal.kind;
        return;
      }
      if (!(await this.setField({ kind: kind.value }))) {
        kind.value = this.goal.kind;
        return;
      }
      this.goal = { ...this.goal, kind: kind.value };
      fillParents();
      weekField.toggleClass("is-hidden", kind.value !== "小目標");
    };

    const due = this.field(grid, "期限").createEl("input", { type: "date" });
    const showDue = () => (due.value = /^\d{4}-\d{2}-\d{2}$/.test(String(this.goal.due)) ? String(this.goal.due) : "");
    showDue();
    due.onchange = async () => {
      const next = due.value;
      if (await this.setField({ due: next || null })) this.goal = { ...this.goal, due: next };
      else showDue();
    };

    const parentField = this.field(grid, "親の目標", "is-wide");
    const parent = parentField.createEl("select");
    const fillParents = () => {
      const blocked = descendantNames(this.all, this.goal.name);
      parent.empty();
      parent.createEl("option", { value: "", text: "（親なし）" });
      this.all
        .filter((g) => !blocked.has(g.name) && g.kind !== "小目標" && kindLevel(g.kind) < kindLevel(this.goal.kind))
        .forEach((g) => parent.createEl("option", { value: g.name, text: `${g.name}（${g.kind}）` }));
      if (this.goal.parent && !parent.querySelector(`option[value="${CSS.escape(this.goal.parent)}"]`)) {
        parent.createEl("option", { value: this.goal.parent, text: `${this.goal.parent}（いまの親）` });
      }
      parent.value = this.goal.parent;
    };
    fillParents();
    parent.onchange = async () => {
      const next = parent.value;
      if (await this.setField({ parent: next ? `[[${next}]]` : null })) this.goal = { ...this.goal, parent: next };
      else parent.value = this.goal.parent;
    };

    const weekField = this.field(grid, "週（小目標）", "is-wide");
    weekField.toggleClass("is-hidden", this.goal.kind !== "小目標");
    const week = weekField.createEl("select");
    const thisWeek = isoWeek(new Date());
    const weeks = [shiftIsoWeek(thisWeek, -1), thisWeek, shiftIsoWeek(thisWeek, 1), shiftIsoWeek(thisWeek, 2)];
    if (this.goal.week && !weeks.includes(this.goal.week)) {
      weeks.unshift(this.goal.week);
    }
    week.createEl("option", { value: "", text: "（未定）" });
    weeks.forEach((w) =>
      week.createEl("option", {
        value: w,
        text: w === thisWeek ? `${w}（今週）` : w === shiftIsoWeek(thisWeek, 1) ? `${w}（来週）` : w,
      })
    );
    week.value = this.goal.week ?? "";
    week.onchange = async () => {
      const next = week.value;
      if (await this.setField({ week: next || null })) this.goal = { ...this.goal, week: next };
      else week.value = this.goal.week ?? "";
    };

    // 本文の ## ごとの欄。書くときは、変えた欄だけを最新の md に差し替える。
    // 開いた後に同じ欄が外で書き換わっていたら、外の中身を _system/衝突/ に残してから書く
    type Field = { index: number; title: string; body: string; base: string };
    const fields: Field[] = readGoalSections(await this.app.vault.read(file)).map((x, index) => ({
      index,
      title: x.title,
      body: x.body,
      base: x.body,
    }));
    const bodyWrap = contentEl.createDiv({ cls: "lp-goal-editor-sections" });
    const dirty = new Set<Field>();
    let chain: Promise<void> = Promise.resolve();
    const writeDirty = async (attempt = 0): Promise<void> => {
      if (dirty.size === 0) {
        return;
      }
      const pending = Array.from(dirty);
      dirty.clear();
      try {
        // 先に、同じ欄が外で書き換わっていないかを見て、あれば外の中身を退避する（退避できなければ書かない）
        const before = await this.app.vault.read(file);
        const seen = new Map(pending.map((f) => [f, readGoalSectionAt(before, f.index)?.body ?? null]));
        const conflicts = pending
          .map((f) => ({ f, now: readGoalSectionAt(before, f.index) }))
          .filter(({ f, now }) => now && now.title === f.title && now.body !== f.base && now.body !== normalizeSectionBody(f.body))
          .map(({ f, now }) => `## ${f.title}\n\n${now!.body}`);
        if (conflicts.length > 0) {
          await this.service.saveConflict(
            this.goal.name,
            `# ${this.goal.name}（外で書き換わっていた中身）\n\n${conflicts.join("\n\n")}\n`
          );
          new Notice("同じ欄が別の場所でも書き換わっていたので、そちらの中身を _system/衝突/ に残しました", 8000);
        }
        const skipped: typeof pending = [];
        const raced: typeof pending = [];
        const written = new Map<(typeof pending)[number], string>();
        await this.service.processGoal(file, (current) => {
          let acc = current;
          for (const f of pending) {
            // 退避を確かめてから今までの間に、また外で書き換わっていたら、この欄は今回は書かない（次の保存で確かめ直す）
            const now = readGoalSectionAt(acc, f.index)?.body ?? null;
            if (now !== seen.get(f) && now !== normalizeSectionBody(f.body)) {
              raced.push(f);
              continue;
            }
            const next = replaceGoalSectionAt(acc, f.index, f.title, f.body);
            if (next === null) {
              skipped.push(f);
              continue;
            }
            acc = next;
            written.set(f, readGoalSectionAt(acc, f.index)?.body ?? "");
          }
          return acc;
        });
        written.forEach((body, f) => (f.base = body));
        if (written.size > 0) {
          this.changed = true;
        }
        // 保存できなかった欄は、再試行より前に未保存へ戻す
        skipped.forEach((f) => dirty.add(f));
        if (raced.length > 0) {
          raced.forEach((f) => dirty.add(f));
          // すぐ確かめ直す。それでも重なるなら失敗として返す（閉じるときは退避に回る）
          if (attempt < 2) {
            await new Promise((r) => window.setTimeout(r, 200));
            return writeDirty(attempt + 1);
          }
          throw new Error("同じ欄が別の場所で書き換わり続けているため、保存できませんでした");
        }
        if (skipped.length > 0) {
          throw new Error("見出しの並びが外で変わっていたため、保存できない欄があります");
        }
      } catch (error) {
        pending.filter((f) => f.base !== normalizeSectionBody(f.body)).forEach((f) => dirty.add(f));
        throw error;
      }
    };
    // 保存は1本の列に並べる。閉じるときはこの列の終わりまで待つ
    const save = () => {
      chain = chain.catch(() => undefined).then(() => writeDirty());
      return chain;
    };
    const saveSoon = debounce(() => void save().catch(() => new Notice("保存できませんでした。閉じるときにもう一度試します")), 600, true);
    this.flushBody = async () => {
      saveSoon.cancel();
      await save();
    };
    for (const field of fields) {
      const box = bodyWrap.createDiv({ cls: "lp-goal-editor-field is-wide" });
      box.createDiv({ cls: "lp-goal-editor-label", text: field.title });
      const isTasks = field.title.includes("タスク");
      if (isTasks) {
        // 書き方で行き先が変わるので、欄の上に一言だけ出す（プール／やる）
        box.createDiv({
          cls: "lp-goal-editor-hint",
          text: "1行に1つ。「- 案」はプール（まだ決めていない）、「- [ ] 案」はやる。どちらも今日タブの候補に出ます",
        });
      }
      const area = box.createEl("textarea", { attr: { rows: "2", placeholder: isTasks ? "- 5km走る" : "- " } });
      area.value = field.body;
      const grow = () => {
        area.style.height = "auto";
        area.style.height = `${area.scrollHeight}px`;
      };
      window.requestAnimationFrame(grow);
      area.oninput = () => {
        field.body = area.value;
        dirty.add(field);
        grow();
        saveSoon();
      };
    }
    this.texts = () => fields.map((x) => `## ${x.title}\n${x.body}`).join("\n\n");

    const foot = contentEl.createDiv({ cls: "lp-goal-editor-foot" });
    const done = foot.createEl("button", { text: "閉じる", cls: "mod-cta" });
    // 保存できてから閉じる。できなければ開いたままにする
    done.onclick = async () => {
      if (await this.flushSafely()) {
        this.close();
      }
    };
  }

  private field(parent: HTMLElement, label: string, extra = ""): HTMLElement {
    const box = parent.createDiv({ cls: `lp-goal-editor-field ${extra}`.trim() });
    box.createDiv({ cls: "lp-goal-editor-label", text: label });
    return box;
  }

  /** 書けたら true。書けなければ知らせて false（呼び出し側で欄を元の値に戻す。#97） */
  private async trySave(job: () => Promise<void>): Promise<boolean> {
    // 途中まで書けていることもあるので、失敗しても閉じたときに描き直す
    this.changed = true;
    try {
      await job();
      return true;
    } catch (error) {
      new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  private setField(fields: Record<string, string | null>): Promise<boolean> {
    return this.trySave(() => this.service.setGoalFields(this.goal.file as TFile, fields));
  }

  onClose(): void {
    // 外側のタップや Esc で閉じたときも保存する。失敗したら書いた中身をクリップボードに残す
    const flush = this.flushBody;
    const texts = this.texts;
    this.flushBody = null;
    void (flush ? flush() : Promise.resolve())
      .catch(async () => {
        let copied = false;
        if (texts) {
          try {
            await navigator.clipboard.writeText(texts());
            copied = true;
          } catch {
            copied = false;
          }
        }
        // クリップボードにも残せなければ、_system/衝突/ に退避ファイルとして書く
        let kept = false;
        if (!copied && texts) {
          kept = await this.service
            .saveConflict(`${this.goal.name}-編集の退避`, `# ${this.goal.name}（保存できなかった編集）\n\n${texts()}\n`)
            .then(() => true)
            .catch(() => false);
        }
        new Notice(
          copied
            ? "保存できませんでした。書いた中身をクリップボードに残しました"
            : kept
              ? "保存できませんでした。書いた中身を _system/衝突/ に残しました"
              : "保存できませんでした。もう一度開いて確かめてください",
          10000
        );
      })
      .then(() => this.onDone(this.changed));
    this.contentEl.empty();
  }
}
