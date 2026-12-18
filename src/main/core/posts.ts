/**
 * 文章：列表 / 读取 / 保存（front matter 保真）。
 * 只改真正脏掉的字段，未提交空值一律忽略，避免凭空多出 pinned:false。
 */
import fs from "node:fs";
import path from "node:path";
import { listMarkdown, type Workspace } from "./workspace";
import { parseFrontMatter, writeFields, readField } from "./frontmatter";
import { readSiteConfig } from "./siteconfig";

export interface PostSummary {
  path: string; // 相对仓库根
  title: string;
  category: string;
  lang: string;
  draft: boolean;
  pinned: boolean;
  date: string;
}

export interface PostDetail {
  path: string;
  fields: Record<string, string>;
  body: string;
}

function rel(ws: Workspace, abs: string): string {
  return path.relative(ws.root, abs).split(path.sep).join("/");
}

export function listPosts(ws: Workspace): PostSummary[] {
  return listMarkdown(ws.postsDir)
    .map((abs) => {
      const text = fs.readFileSync(abs, "utf-8");
      const fm = parseFrontMatter(text);
      const title = fm
        ? readField(fm, "title") ?? path.basename(abs, path.extname(abs))
        : path.basename(abs, path.extname(abs));
      return {
        path: rel(ws, abs),
        title,
        category: fm ? readField(fm, "category") ?? "" : "",
        lang: fm ? readField(fm, "lang") ?? "" : "",
        draft: fm ? (readField(fm, "draft") ?? "false") === "true" : false,
        pinned: fm ? (readField(fm, "pinned") ?? "false") === "true" : false,
        date: fm ? readField(fm, "pubDate") ?? "" : "",
      };
    })
    .sort((a, b) => b.path.localeCompare(a.path));
}

export function readPost(ws: Workspace, relPath: string): PostDetail {
  const abs = path.resolve(ws.root, relPath);
  const text = fs.readFileSync(abs, "utf-8");
  const fm = parseFrontMatter(text);
  const fields: Record<string, string> = {};
  if (fm) {
    for (const key of fm.fields.keys()) {
      const v = readField(fm, key);
      if (v !== undefined) fields[key] = v;
    }
  }
  return {
    path: relPath,
    fields,
    body: fm ? fm.bodyLines.join(fm.eol) : text,
  };
}

/**
 * 保存：changes 只含用户改过的字段。布尔字段若原文不存在且值为 false/空，忽略。
 */
export function savePost(
  ws: Workspace,
  relPath: string,
  changes: Record<string, unknown>,
  body?: string,
): void {
  const abs = path.resolve(ws.root, relPath);
  const text = fs.readFileSync(abs, "utf-8");
  const fm = parseFrontMatter(text);
  if (!fm) throw new Error("文件没有 front matter，暂不支持保真保存");

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    const existed = fm.fields.has(key);
    if (!existed && (value === false || value === "" || (Array.isArray(value) && value.length === 0))) {
      continue; // 键不存在 + 空值 = 无变化
    }
    clean[key] = value;
  }

  let out = writeFields(fm, clean);
  if (body !== undefined) {
    // 用新 body 替换原 body（front matter 部分由 writeFields 已保真）
    const newFm = parseFrontMatter(out)!;
    out = ["---", ...newFm.fmLines, "---", ...body.split(/\r?\n/)].join(newFm.eol);
  }
  fs.writeFileSync(abs, out, "utf-8");
}

export interface CreatePostInput {
  title: string;
  description?: string;
  category?: string;
  lang?: string;
}

/**
 * 新建文章：生成符合 src/content.config.ts schema 的最小合法 front matter。
 * - title 必填（≤60），description 必填且 ≥20 字符，缺则补占位文案
 * - category 必须是 site.categories 里的 slug（封闭集合），否则用第一项
 * - 文件名 post-YYYYMMDD-HHmmss.md，与仓库现有风格一致；重名加序号
 */
export function createPost(ws: Workspace, input: CreatePostInput): string {
  const title = (input.title || "").trim().slice(0, 60) || "未命名";
  const cfg = readSiteConfig(fs.readFileSync(ws.configPath, "utf-8"));
  const category =
    cfg.categories.find((c) => c.slug === input.category)?.slug ||
    cfg.categories[0]?.slug ||
    "";
  const dir = category ? path.join(ws.postsDir, category) : ws.postsDir;
  fs.mkdirSync(dir, { recursive: true });

  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  let abs = path.join(dir, `post-${stamp}.md`);
  let n = 1;
  while (fs.existsSync(abs)) abs = path.join(dir, `post-${stamp}-${n++}.md`);

  const given = (input.description || "").trim();
  const description = given.length >= 20 ? given.slice(0, 160) : "这是一篇新文章，摘要尚未填写，请在后台管理里补充。";

  const lines = ["---", `title: ${JSON.stringify(title)}`, `description: ${JSON.stringify(description)}`];
  if (category) lines.push(`category: ${JSON.stringify(category)}`);
  if (input.lang === "en") lines.push('lang: "en"');
  lines.push("---", "", "");
  fs.writeFileSync(abs, lines.join("\n"), "utf-8");
  return rel(ws, abs);
}
