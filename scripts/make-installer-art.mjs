/**
 * 生成安装界面背景位图（多 DPI 档位）。
 *
 * 流程：build/installer-{start,bg,done}.html → Chrome headless 截图（按缩放档位）→ PNG
 *       → scripts/png-to-bmp.py → 24-bit BMP（NSIS LoadImage 只认 BMP/ICO）。
 *
 * 另：installer-stroke.html 按进度 0/5/…/100% 渲染 21 帧「稿纸刻度 + 朱砂笔触」进度条
 *     （build/stroke-XX@档位.png / .bmp），由安装器逐帧切换。
 *
 * 档位与 installer.nsh 中的 BAIYAN_SCALES 一致：100 / 125 / 150 / 175 / 200。
 * 产物：
 *   build/installer-{start,bg,done}@100.png … @200.png    （提交进仓库）
 *   build/installer-{start,bg,done}@100.bmp … @200.bmp    （生成物，不进仓库）
 *   build/stroke-00…20@档位.png / .bmp                    （生成物，不进仓库）
 *
 * 用法：node scripts/make-installer-art.mjs [--png-only]
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const build = path.join(root, "build");
const SCALES = [100, 125, 150, 175, 200];
const PAGES = ["installer-start", "installer-bg", "installer-done"];
const BASE_W = 1000;
const BASE_H = 628;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  console.error("找不到 Chrome / Edge，可用环境变量 CHROME_PATH 指定");
  process.exit(1);
}

mkdirSync(build, { recursive: true });

for (const scale of SCALES) {
  for (const page of PAGES) {
    const html = path.join(build, `${page}.html`);
    const png = path.join(build, `${page}@${scale}.png`);
    const url = "file:///" + html.replace(/\\/g, "/");
    execFileSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=" + scale / 100,
        `--window-size=${BASE_W},${BASE_H}`,
        `--screenshot=${png}`,
        url,
      ],
      { stdio: "ignore" }
    );
    const bytes = statSync(png).size;
    console.log(`${path.basename(png)}: ${bytes} bytes`);
  }
}

// 进度条逐帧：0%…100%，每 5% 一帧（与 installer.nsh 的 BAIYAN_STROKE_FRAMES=21 对应）
const STROKE_W = 876;
const STROKE_H = 24;
const STROKE_STEPS = 5;
const strokeNames = [];
for (const scale of SCALES) {
  for (let k = 0; k <= 100 / STROKE_STEPS; k++) {
    const pct = k * STROKE_STEPS;
    const name = `stroke-${String(k).padStart(2, "0")}`;
    const html = path.join(build, "installer-stroke.html");
    const png = path.join(build, `${name}@${scale}.png`);
    const url = "file:///" + html.replace(/\\/g, "/") + `?p=${pct}`;
    execFileSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=" + scale / 100,
        `--window-size=${STROKE_W},${STROKE_H}`,
        `--screenshot=${png}`,
        url,
      ],
      { stdio: "ignore" }
    );
    strokeNames.push(`${name}@${scale}`);
  }
  console.log(`stroke@${scale}: ${strokeNames.length} frames so far`);
}

if (!process.argv.includes("--png-only")) {
  const names = [];
  for (const page of PAGES) for (const scale of SCALES) names.push(`${page}@${scale}`);
  names.push(...strokeNames);
  const res = spawnSync("python", [path.join(here, "png-to-bmp.py"), ...names], {
    stdio: "inherit",
    cwd: root,
  });
  process.exit(res.status ?? 1);
}
