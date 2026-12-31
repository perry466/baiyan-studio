/**
 * 发布打包：先同步 dist（tsc + copy:assets），再调用 electron-builder，
 * 最后校验 app.asar 里的 renderer 代码确实是当前源码，防止发布旧界面。
 *
 * 用法：node scripts/release-build.mjs [输出目录]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const outDir = process.argv[2] || `release-${pkg.version}`;
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const run = (cmd, args) => {
  console.log(`+ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd: root, stdio: "inherit", env: process.env, shell: process.platform === "win32" });
};

// 1. 必须先把 src/renderer 同步到 dist/renderer（1.2.3 漏了这步，发布了旧界面）
run(npm, ["run", "build:ts"]);

const pairs = [
  ["src/renderer/app.js", "dist/renderer/app.js"],
  ["src/renderer/index.html", "dist/renderer/index.html"],
  ["src/splash.html", "dist/splash.html"],
];
for (const [from, to] of pairs) {
  const a = path.join(root, from);
  const b = path.join(root, to);
  if (!fs.existsSync(a)) continue;
  if (!fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b))) {
    throw new Error(`dist 与源码不同步: ${from} -> ${to}，请检查 copy:assets`);
  }
}

// 2. 打包
run(npm, ["exec", "--", "electron-builder", "--win", `-c.directories.output=${outDir}`]);

// 3. 校验产物 app.asar 含当前版本的关键标记
const asar = path.join(root, outDir, "win-unpacked", "resources", "app.asar");
if (!fs.existsSync(asar)) throw new Error(`找不到打包产物: ${asar}`);
const buf = fs.readFileSync(asar);
const markers = ["data-b-add", "btnEditAboutPage", "renderBlocksPreview", "renderPreviewWall", "data-p-name", "dialogDirs", "创建后不可修改；文章的分类字段要用这个值", "md-toolbar", "文章信息", "marked.umd.js"];
for (const m of markers) {
  if (!buf.includes(Buffer.from(m, "utf8"))) {
    throw new Error(`app.asar 缺少当前版本代码标记 "${m}"，疑似打包了旧界面`);
  }
}
console.log(`[release-build] ${pkg.version} -> ${outDir} 校验通过`);
