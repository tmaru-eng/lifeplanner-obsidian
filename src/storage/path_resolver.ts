/** 土台（ミッション・価値観・Have/Do/Be）の md。v2 で `土台/` へ移す予定 */
export type LifePlannerType = "Mission" | "Values" | "Have Do Be";

export function resolveLifePlannerPath(type: LifePlannerType, baseDir: string): string {
  const dir = baseDir.trim().replace(/^\/+|\/+$/g, "");
  const filename = `LifePlanner - ${type}.md`;
  return dir ? `${dir}/${filename}` : filename;
}
