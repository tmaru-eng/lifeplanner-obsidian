import { build } from "esbuild";
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const files = readdirSync("tests/unit").filter((f) => f.endsWith(".test.ts"));
const outdir = "build/tests";
await build({
  entryPoints: files.map((f) => `tests/unit/${f}`),
  bundle: true,
  platform: "node",
  format: "esm",
  outdir,
  outExtension: { ".js": ".mjs" },
  external: ["obsidian"],
  logLevel: "warning",
});
const result = spawnSync(process.execPath, ["--test", ...files.map((f) => `${outdir}/${f.replace(/\.ts$/, ".mjs")}`)], { stdio: "inherit" });
process.exit(result.status ?? 1);
