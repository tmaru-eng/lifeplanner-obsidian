import { App, Modal, Notice, TFile, debounce, normalizePath } from "obsidian";
import {
  EXERCISES,
  editListItem,
  filledCount,
  parseAnswers,
  parseListItems,
  readExerciseSections,
  setAnswerLine,
} from "../services/exercise_doc";

type Edit = (content: string) => string | null;
interface Job {
  label: string;
  text: string;
  edit: Edit;
  /** 書けたあとに呼ぶ */
  done?: () => void;
}

/**
 * 演習（価値観の洗い出しなど）を1つずつ書く画面。
 * 打つたびに少し待って、その質問の行・その項目の行だけを md に書く（ほかの行・節は触らない）。
 */
export class ExerciseModal extends Modal {
  private current: string;
  /** 欄ごとのまだ書いていない変更（同じ欄は最新だけ） */
  private readonly queue = new Map<string, Job>();
  private running: Promise<void> = Promise.resolve();
  private readonly kick = debounce(() => void this.flush(), 600, true);
  private changed = false;
  private status: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly path: string,
    start: string,
    private readonly onDone: (changed: boolean) => void
  ) {
    super(app);
    this.current = EXERCISES.some((e) => e.title === start) ? start : EXERCISES[0].title;
  }

  onOpen(): void {
    this.modalEl.addClass("lp-ex-modal");
    void this.draw();
  }

  async onClose(): Promise<void> {
    await this.flush();
    if (this.queue.size > 0) {
      await this.rescue([...this.queue.values()]);
      this.queue.clear();
    }
    this.contentEl.empty();
    this.onDone(this.changed);
  }

  /** 書けなかった入力を _system/衝突/ に残し、クリップボードにも写す。 */
  private async rescue(jobs: Job[]): Promise<boolean> {
    const text = jobs.map((j) => `## ${j.label}\n\n${j.text}`).join("\n\n");
    const dir = [...this.path.split("/").slice(0, -1), "_system", "衝突"].join("/");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let where = "";
    try {
      let parent = "";
      for (const part of dir.split("/")) {
        parent = parent ? `${parent}/${part}` : part;
        if (!this.app.vault.getAbstractFileByPath(parent)) await this.app.vault.createFolder(parent);
      }
      const file = await this.app.vault.create(normalizePath(`${dir}/演習-${stamp}.md`), `# 書けなかった演習の入力\n\n${text}\n`);
      where = file.path;
    } catch {
      // 下でクリップボードへ
    }
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      // 何もしない
    }
    if (!where && !copied) {
      // どこにも残せなかったときは、消えない通知に本文を出す
      new Notice(`保存できなかった入力（書き写してください）：\n${text}`, 0);
      return false;
    }
    new Notice(
      `ほかで書き換えられていたか保存できなかった入力を${where ? `「${where}」に残し` : ""}${copied ? "、クリップボードにも写しました" : "ました"}`,
      12000
    );
    return true;
  }

  private async read(): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(this.path);
    return file instanceof TFile ? this.app.vault.read(file) : "";
  }

  private enqueue(key: string, job: Job): void {
    this.queue.set(key, job);
    this.status?.setText("保存中…");
    this.kick();
  }

  /** 順に1つずつ書く。前の書き込みが終わるのを待つ。失敗したものは残してもう一度試せるようにする。 */
  private flush(): Promise<void> {
    this.running = this.running.then(async () => {
      for (const [key, job] of [...this.queue]) {
        if (this.queue.get(key) !== job) continue;
        try {
          let ok = true;
          let file = this.app.vault.getAbstractFileByPath(this.path);
          if (!(file instanceof TFile)) {
            const next = job.edit("---\ntags:\n  - lifeplanner\n---\n\n# Exercises\n");
            if (next === null) {
              ok = false;
            } else {
              let parent = "";
              for (const part of this.path.split("/").slice(0, -1)) {
                parent = parent ? `${parent}/${part}` : part;
                if (!this.app.vault.getAbstractFileByPath(parent)) await this.app.vault.createFolder(parent);
              }
              file = await this.app.vault.create(normalizePath(this.path), next);
            }
          } else {
            await this.app.vault.process(file, (content) => {
              const next = job.edit(content);
              if (next === null) {
                ok = false;
                return content;
              }
              return next;
            });
          }
          if (this.queue.get(key) === job) this.queue.delete(key);
          if (!ok) {
            // ほかで書き換えられていた：入力は退避して、最新を読み直す
            await this.rescue([job]);
            void this.draw(true);
            continue;
          }
          job.done?.();
          this.changed = true;
        } catch (error) {
          this.status?.setText("保存できませんでした");
          new Notice(`保存できませんでした：${error instanceof Error ? error.message : String(error)}`);
          return;
        }
      }
      if (this.queue.size === 0) this.status?.setText("保存しました");
    });
    return this.running;
  }

  private async draw(skipFlush = false): Promise<void> {
    if (!skipFlush) await this.flush();
    const { contentEl } = this;
    contentEl.empty();
    const sections = readExerciseSections(await this.read());
    const def = EXERCISES.find((e) => e.title === this.current) ?? EXERCISES[0];

    const top = contentEl.createDiv({ cls: "lp-ex-top" });
    const head = top.createDiv({ cls: "lp-ex-head" });
    head.createEl("h3", { text: "演習" });
    this.status = head.createSpan({ cls: "lp-ex-status" });
    const ai = head.createEl("button", { text: "AI と一緒にやる" });
    ai.onclick = async () => {
      const prompt = `「${def.title}」の演習を一緒にやろう`;
      try {
        await navigator.clipboard.writeText(prompt);
        new Notice(`「${prompt}」をコピーしました。Claude Code か Codex に貼ってください`, 6000);
      } catch {
        new Notice(`Claude Code か Codex に「${prompt}」と話しかけてください`, 8000);
      }
    };

    const tabs = top.createDiv({ cls: "lp-ex-tabs" });
    EXERCISES.forEach((e) => {
      const n = filledCount(e, sections.get(e.title) ?? "");
      const tab = tabs.createEl("button", { cls: `lp-ex-tab${e.title === def.title ? " is-active" : ""}` });
      tab.createSpan({ text: e.title });
      if (n > 0) tab.createSpan({ cls: "lp-ex-tab-count", text: String(n) });
      tab.onclick = () => {
        this.current = e.title;
        void this.draw();
      };
    });

    const scroll = contentEl.createDiv({ cls: "lp-ex-scroll" });
    scroll.createDiv({ cls: "lp-ex-lead", text: def.lead });
    const body = sections.get(def.title) ?? "";
    const box = scroll.createDiv({ cls: "lp-ex-body" });

    if (def.kind === "questions") {
      const { answers } = parseAnswers(body, def.questions);
      def.questions.forEach((q, i) => {
        const item = box.createDiv({ cls: `lp-ex-q${(answers.get(q) ?? "").trim() ? " is-filled" : ""}` });
        item.createDiv({ cls: "lp-ex-q-text", text: `${i + 1}. ${q}` });
        const area = item.createEl("textarea", { attr: { rows: "2", placeholder: "思いつくまま" } });
        // 保存待ちの入力があればそれを出す
        area.value = this.queue.get(`q:${def.title}:${q}`)?.text ?? answers.get(q) ?? "";
        // md にある答え（ほかで変わっていないか確かめるのに使う）
        let saved = answers.get(q) ?? "";
        const grow = () => {
          area.style.height = "auto";
          area.style.height = `${area.scrollHeight}px`;
        };
        window.setTimeout(grow, 0);
        area.oninput = () => {
          grow();
          item.toggleClass("is-filled", area.value.trim().length > 0);
          const value = area.value;
          this.enqueue(`q:${def.title}:${q}`, {
            label: `${def.title} / ${q}`,
            text: value,
            edit: (content) => setAnswerLine(content, def.title, q, value, saved),
            done: () => (saved = value),
          });
        };
      });
      return;
    }

    const list = box.createDiv({ cls: "lp-ex-list" });
    let seq = 0;
    const addRow = (initial: string | null, focus: boolean) => {
      // saved：md に今ある文（まだ無ければ null）
      let saved = initial;
      const id = `l:${def.title}:${seq++}`;
      const row = list.createDiv({ cls: "lp-ex-item" });
      // 同じ文の項目が前にいくつあるか（書く直前に数える）
      const nth = () => {
        let n = 0;
        for (const el of Array.from(list.children)) {
          if (el === row) break;
          if ((el as HTMLElement).dataset.saved === saved) n += 1;
        }
        return n;
      };
      const setSaved = (value: string | null) => {
        saved = value;
        if (value === null) delete row.dataset.saved;
        else row.dataset.saved = value;
      };
      setSaved(initial);
      row.createSpan({ cls: "lp-ex-dot" });
      // 長い文も読めるように、1行の textarea を中身に合わせて伸ばす（改行は入れない。Enter で次の行）
      const input = row.createEl("textarea", { attr: { placeholder: "1つ書く", rows: "1" } });
      input.value = initial ?? "";
      const grow = () => {
        input.style.height = "auto";
        input.style.height = `${input.scrollHeight}px`;
      };
      window.requestAnimationFrame(grow);
      input.oninput = () => {
        if (/[\r\n]/.test(input.value)) input.value = input.value.replace(/[\r\n]+/g, " ");
        grow();
        const after = input.value;
        // 書く直前の saved を使う（前の書き込みが終わってから決める）。saved は書けたあとに変える
        this.enqueue(id, {
          label: def.title,
          text: after,
          edit: (content) => editListItem(content, def.title, saved, after.trim() ? after : null, nth()),
          done: () => setSaved(after.trim() ? after.trim() : null),
        });
      };
      input.onkeydown = (event) => {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          addRow(null, true);
        }
      };
      const remove = row.createEl("button", { cls: "lp-ex-remove", text: "×", attr: { "aria-label": "消す" } });
      remove.onclick = () => {
        if (input.value.trim() && !window.confirm(`「${input.value.trim()}」を消しますか？`)) return;
        const n = nth();
        row.remove();
        this.enqueue(id, {
          label: `${def.title}（消す）`,
          text: saved ?? "",
          edit: (content) => (saved === null ? content : editListItem(content, def.title, saved, null, n)),
        });
      };
      if (focus) window.setTimeout(() => input.focus(), 0);
    };
    parseListItems(body).forEach((item) => addRow(item, false));
    const add = box.createEl("button", { cls: "lp-ex-add", text: "＋ 追加" });
    add.onclick = () => addRow(null, true);
    if (list.childElementCount === 0) addRow(null, false);
  }
}
