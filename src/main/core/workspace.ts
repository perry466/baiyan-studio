/**
 * 工作区定位：从用户选择的仓库根推导内容目录、配置、碎碎念目录。
 * 内容目录按 Astro 约定 src/content/posts，站点配置 src/site.config.ts。
 */
import fs from "node:fs";
import path from "node:path";

export interface Workspace {
  root: string;
  configPath: string;
  postsDir: string;
  whispersDir: string;
  pagesDir: string;
}

export function resolveWorkspace(root: string): Workspace {
  const abs = path.resolve(root);
  return {
    root: abs,
    configPath: path.join(abs, "src", "site.config.ts"),
    postsDir: path.join(abs, "src", "content", "posts"),
    whispersDir: path.join(abs, "src", "content", "whispers"),
    pagesDir: path.join(abs, "src", "content", "pages"),
  };
}

/** 校验仓库根是否合法（含 site.config.ts 与内容目录） */
export function validateRoot(root: string): { ok: boolean; error?: string } {
  const ws = resolveWorkspace(root);
  if (!fs.existsSync(ws.configPath)) {
    return { ok: false, error: "找不到 src/site.config.ts，请选对博客仓库根目录" };
  }
  if (!fs.existsSync(ws.postsDir)) {
    return { ok: false, error: "找不到 src/content/posts，请确认是 Astro 内容集合站点" };
  }
  return { ok: true };
}

/** 递归列出目录下所有 .md/.mdx 文件 */
export function listMarkdown(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.mdx?$/i.test(ent.name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

/** 路径必须落在 root 之内，防越界 */
export function ensureInside(root: string, target: string): boolean {
  const r = path.resolve(root);
  const t = path.resolve(target);
  return t === r || t.startsWith(r + path.sep);
}
