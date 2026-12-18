/**
 * 碎碎念：列出 / 新建 / 删除。内容目录的兄弟目录 whispers。
 * 正文即内容、无 front matter；_ 前缀当草稿；命名 YYYY-MM-DD-N.md 同日顺延。
 */
import fs from "node:fs";
import path from "node:path";
import type { Workspace } from "./workspace";

export interface WhisperItem {
  name: string;
  path: string;
  draft: boolean;
  preview: string;
  bytes: number;
  mtime: number;
}

const MAX_TEXT = 20_000;

function safeName(name: string): boolean {
  return /^[^\\/:*?"<>|]+\.md$/i.test(name) && !name.includes("..");
}

export function listWhispers(ws: Workspace): WhisperItem[] {
  if (!fs.existsSync(ws.whispersDir)) return [];
  return fs
    .readdirSync(ws.whispersDir)
    .filter((n) => /\.md$/i.test(n))
    .map((name) => {
      const abs = path.join(ws.whispersDir, name);
      const stat = fs.statSync(abs);
      const text = fs.readFileSync(abs, "utf-8").trim();
      return {
        name,
        path: path.relative(ws.root, abs).split(path.sep).join("/"),
        draft: name.startsWith("_"),
        preview: text.slice(0, 80).replace(/\s+/g, " "),
        bytes: stat.size,
        mtime: stat.mtimeMs,
      };
    })
    // 剥掉 _ 前缀再排，否则草稿会插队到错误日期
    .sort((a, b) => b.name.replace(/^_/, "").localeCompare(a.name.replace(/^_/, "")));
}

export function createWhisper(ws: Workspace, text: string, draft: boolean): WhisperItem {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (!clean) throw new Error("碎碎念内容不能为空");
  if (clean.length > MAX_TEXT) throw new Error("内容超过 2 万字，请改写成文章");
  if (!fs.existsSync(ws.whispersDir)) fs.mkdirSync(ws.whispersDir, { recursive: true });

  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  let n = 1;
  const prefix = draft ? "_" : "";
  let name = "";
  while (true) {
    const candidate = `${prefix}${day}-${n}.md`;
    if (!fs.existsSync(path.join(ws.whispersDir, candidate))) {
      name = candidate;
      break;
    }
    n++;
  }
  const abs = path.join(ws.whispersDir, name);
  fs.writeFileSync(abs, clean + "\n", "utf-8");
  const stat = fs.statSync(abs);
  return {
    name,
    path: path.relative(ws.root, abs).split(path.sep).join("/"),
    draft,
    preview: clean.slice(0, 80).replace(/\s+/g, " "),
    bytes: stat.size,
    mtime: stat.mtimeMs,
  };
}

/** 校验并解析碎碎念绝对路径，供删除等操作复用（防越界） */
export function resolveWhisperPath(ws: Workspace, name: string): string {
  if (!safeName(name)) throw new Error("非法的碎碎念文件名");
  const abs = path.resolve(ws.whispersDir, name);
  if (path.dirname(abs) !== path.resolve(ws.whispersDir)) throw new Error("路径越界");
  if (!fs.existsSync(abs)) throw new Error("文件不存在");
  return abs;
}

export function deleteWhisper(ws: Workspace, name: string): void {
  fs.unlinkSync(resolveWhisperPath(ws, name));
}
