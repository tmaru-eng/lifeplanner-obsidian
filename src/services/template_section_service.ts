import { MarkdownRepository } from "./markdown_repository";
import { normalizeTags } from "./markdown_tags";
import { resolveTemplateSectionPath } from "../storage/path_resolver";

export class TemplateSectionService {
  private repository: MarkdownRepository;
  private templateId: string;
  private title: string;
  private baseDir: string;
  private defaultTags: string[];
  private selectOptions: string[];
  /** 最後に読んだ・書いた md。違っていたら外で変わっている（null はまだ読んでいない） */
  private base: string | null = null;
  private running: Promise<unknown> = Promise.resolve();

  constructor(
    repository: MarkdownRepository,
    templateId: string,
    title: string,
    baseDir: string,
    defaultTags: string[],
    options: { selectOptions?: string[] } = {}
  ) {
    this.repository = repository;
    this.templateId = templateId;
    this.title = title;
    this.baseDir = baseDir;
    this.defaultTags = defaultTags;
    this.selectOptions = (options.selectOptions ?? [])
      .map((option) => option.trim())
      .filter((option) => option.length > 0);
  }

  async load(): Promise<string> {
    const path = resolveTemplateSectionPath(this.templateId, this.baseDir);
    const content = await this.repository.read(path);
    this.base = content;
    if (!content) {
      // 開いただけでは作らない。保存したときに作る（#39）
      return "";
    }
    return this.parse(content);
  }

  /**
   * 全体を書き直す。読んだあとに外で変わっていたら、外の中身を `_system/衝突/` に残してから書き、その場所を返す（#100）。
   * 打つたびに呼ばれるので、順に1つずつ書く。
   */
  save(body: string): Promise<string | null> {
    const next = this.running.then(() => this.write(body));
    this.running = next.catch(() => undefined);
    return next;
  }

  private async write(body: string): Promise<string | null> {
    const path = resolveTemplateSectionPath(this.templateId, this.baseDir);
    const next = this.serialize(body);
    const current = await this.repository.read(path);
    let kept: string | null = null;
    if (this.base !== null && current !== "" && current !== this.base && current !== next) {
      const folder = path.split("/").slice(0, -2).concat("_system", "衝突").join("/");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      kept = `${folder}/シート-${this.templateId}-${stamp}.md`;
      await this.repository.write(kept, current);
    }
    await this.repository.write(path, next);
    this.base = next;
    return kept;
  }

  private serialize(body: string): string {
    const lines: string[] = [];
    lines.push(...this.buildFrontmatter());
    lines.push(`# ${this.title}`);
    lines.push("");
    if (body.trim().length > 0) {
      lines.push(body.trim());
    } else {
      lines.push("- ");
    }
    lines.push("");
    return lines.join("\n");
  }

  private buildFrontmatter(): string[] {
    const tags = normalizeTags(this.defaultTags);
    const hasTags = tags.length > 0;
    const hasOptions = this.selectOptions.length > 0;
    if (!hasTags && !hasOptions) {
      return [];
    }
    const frontmatter: string[] = ["---"];
    if (hasTags) {
      frontmatter.push("tags:");
      tags.forEach((tag) => {
        frontmatter.push(`  - ${tag}`);
      });
    }
    if (hasOptions) {
      frontmatter.push("selectOptions:");
      this.selectOptions.forEach((option) => {
        frontmatter.push(`  - ${JSON.stringify(option)}`);
      });
    }
    frontmatter.push("---", "");
    return frontmatter;
  }

  private parse(content: string): string {
    const lines = content.split("\n");
    const body: string[] = [];
    let started = false;
    for (const line of lines) {
      if (line.startsWith("#")) {
        if (!started) {
          started = true;
          continue;
        }
      }
      if (!started) {
        continue;
      }
      body.push(line);
    }
    // 「# 見出し」の無い md は、frontmatter より後ろを中身として読む（空と見なすと、次の保存で消える）
    if (!started) return content.replace(/^---\n[\s\S]*?\n---\n?/, "").trim();
    return body.join("\n").trim();
  }
}
