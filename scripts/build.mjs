import { build } from "esbuild";
import { execSync } from "node:child_process";

// 設定画面に出す版：ビルドした日時（日本時間）とコミット。未コミットの変更があれば + を付ける
function git(args) {
  try {
    return execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}
const time = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 16);
const commit = git("rev-parse --short HEAD");
const dirty = git("status --porcelain -- src styles.css manifest.json") ? "+" : "";

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "browser",
  format: "cjs",
  target: "es2020",
  outfile: "build/main.js",
  sourcemap: true,
  external: ["obsidian"],
  define: { __LP_BUILD__: JSON.stringify(commit ? `${time}・${commit}${dirty}` : time) },
});
