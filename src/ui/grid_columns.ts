/**
 * 表（シート・演習の表）の列幅。画面の幅に必ず収める（スマホで横スクロールさせない）。
 * 固定幅（px）は比率に直し、文字の列は 0 まで縮められるようにする。
 */
export function fitColumn(column: { width?: string; type?: string }): string {
  if (column.type === "checkbox") return "40px";
  const px = /^(\d+(?:\.\d+)?)px$/.exec(column.width ?? "");
  if (px) return `minmax(0, ${(Number(px[1]) / 160).toFixed(2)}fr)`;
  if (column.width) return column.width.replace(/minmax\(\s*\d+px/g, "minmax(0");
  if (column.type === "select") return "minmax(0, 0.75fr)";
  return "minmax(0, 1fr)";
}
