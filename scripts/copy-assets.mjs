/**
 * 把 renderer 的静态资源复制到 dist（TS 编译器不处理 HTML/CSS）。
 * 开发和打包都走这一步，保证 dist/renderer/index.html 永远存在。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = path.join(root, "src", "renderer");
const dst = path.join(root, "dist", "renderer");

fs.mkdirSync(dst, { recursive: true });
for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
  const from = path.join(src, entry.name);
  const to = path.join(dst, entry.name);
  if (entry.isDirectory()) fs.cpSync(from, to, { recursive: true });
  else fs.copyFileSync(from, to);
}
console.log(`[copy-assets] ${src} -> ${dst}`);

// 启动画面（splash.html 在 src/ 根，主进程从 dist/splash.html 加载）
const splashFrom = path.join(root, "src", "splash.html");
const splashTo = path.join(root, "dist", "splash.html");
if (fs.existsSync(splashFrom)) {
  fs.copyFileSync(splashFrom, splashTo);
  console.log(`[copy-assets] splash -> ${splashTo}`);
}

// 图标供 BrowserWindow 使用（打包态从 dist 相对找）
const iconFrom = path.join(root, "build", "icon.ico");
const iconTo = path.join(root, "dist", "icon.ico");
if (fs.existsSync(iconFrom)) {
  fs.copyFileSync(iconFrom, iconTo);
  console.log(`[copy-assets] icon -> ${iconTo}`);
}
