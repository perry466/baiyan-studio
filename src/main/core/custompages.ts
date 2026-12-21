/**
 * 自定义页面：src/content/pages/*.md，生成 /p/{slug}/。
 * 四类模板（content / posts / gallery / whispers）共用同一集合，靠 front matter 的
 * template 切换渲染。这里负责列表、读取、新建、保真保存；删除走 IPC 的回收站。
 *
 * 不变量：
 *   - 文件名即 slug（小写字母/数字/连字符），发布后不要改 = 不改 URL
 *   - 正文单语，界面双语由博客的 data-locale 切换
 *   - front matter 保真写回复用 frontmatter.ts（注释/空行/顺序/CRLF 不动）
 */
import fs from "node:fs";
import path from "node:path";
import { listMarkdown, ensureInside, type Workspace } from "./workspace";
import { parseFrontMatter, writeFields, readField } from "./frontmatter";
import { readSiteConfig } from "./siteconfig";

export const PAGE_TEMPLATES = ["content", "posts", "gallery", "whispers"] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

export interface PageSummary {
  path: string; // 相对仓库根
  slug: string;
  title: string;
  template: PageTemplate;
  href: string;
  draft: boolean;
}

export interface PageDetail {
  path: string;
  fields: Record<string, string>;
  body: string;
  template: PageTemplate;
  href: string;
}

export interface CreatePageInput {
  title: string;
  template: PageTemplate;
  slug?: string;
  description?: string;
  titleEn?: string;
  category?: string;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function rel(ws: Workspace, abs: string): string {
  return path.relative(ws.root, abs).split(path.sep).join("/");
}

function isTemplate(v: string | undefined): v is PageTemplate {
  return !!v && (PAGE_TEMPLATES as readonly string[]).includes(v);
}

/** 从 front matter + 文件名推导页面摘要 */
function summarize(ws: Workspace, abs: string): PageSummary {
  const text = fs.readFileSync(abs, "utf-8");
  const fm = parseFrontMatter(text);
  const fileSlug = path.basename(abs, path.extname(abs));
  const slug = (fm ? readField(fm, "slug") : "") || fileSlug;
  const templateRaw = fm ? readField(fm, "template") : "";
  return {
    path: rel(ws, abs),
    slug,
    title: (fm ? readField(fm, "title") : "") || fileSlug,
    template: isTemplate(templateRaw) ? templateRaw : "content",
    href: `/p/${slug}/`,
    draft: fm ? (readField(fm, "draft") ?? "false") === "true" : false,
  };
}

export function listCustomPages(ws: Workspace): PageSummary[] {
  return listMarkdown(ws.pagesDir)
    .map((abs) => summarize(ws, abs))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

/** 校验相对路径落在 pages 目录内，防越界 */
function pageAbs(ws: Workspace, relPath: string): string {
  const abs = path.resolve(ws.root, relPath);
  if (!ensureInside(ws.pagesDir, abs)) throw new Error("路径越界：只能操作 src/content/pages 内的页面");
  if (!fs.existsSync(abs)) throw new Error("页面文件不存在");
  return abs;
}

export function readCustomPage(ws: Workspace, relPath: string): PageDetail {
  const abs = pageAbs(ws, relPath);
  const text = fs.readFileSync(abs, "utf-8");
  const fm = parseFrontMatter(text);
  const fields: Record<string, string> = {};
  if (fm) {
    for (const key of fm.fields.keys()) {
      const v = readField(fm, key);
      if (v !== undefined) fields[key] = v;
    }
  }
  const summary = summarize(ws, abs);
  return {
    path: relPath,
    fields,
    body: fm ? fm.bodyLines.join(fm.eol) : text,
    template: summary.template,
    href: summary.href,
  };
}

/** 各模板的正文占位（不含真实个人信息，发布前替换） */
function templateBody(template: PageTemplate): string {
  switch (template) {
    case "posts":
      return "这里写页面的开场白，下面会自动列出文章。\n";
    case "gallery":
      return "![第一张图片](/images/example-1.webp)\n\n![第二张图片](/images/example-2.webp)\n";
    case "whispers":
      return "这里写页面的开场白，下面会自动列出碎碎念。\n";
    default:
      return "从这里开始写正文。\n";
  }
}

/**
 * 新建页面：生成符合 src/content.config.ts pages schema 的最小 front matter。
 * - slug 必须合法且不与现有页面重名（文件名即 URL）
 * - template 必须是四类之一
 * - posts 模板的 category 必须是站点已有分类，否则构建期 z.enum 会失败
 */
export function createCustomPage(ws: Workspace, input: CreatePageInput): string {
  const template = isTemplate(input.template) ? input.template : "content";
  const slug = (input.slug || "").trim();
  if (!SLUG_RE.test(slug)) {
    throw new Error("slug 只能用小写字母、数字和连字符（如 about-me）");
  }
  const cfg = readSiteConfig(fs.readFileSync(ws.configPath, "utf-8"));
  let category = (input.category || "").trim();
  if (category && !cfg.categories.some((c) => c.slug === category)) {
    throw new Error("所选分类不在站点分类表里，请先到「分类」添加");
  }

  fs.mkdirSync(ws.pagesDir, { recursive: true });
  const abs = path.join(ws.pagesDir, `${slug}.md`);
  if (fs.existsSync(abs)) throw new Error(`页面 slug「${slug}」已存在`);

  const title = (input.title || "").trim().slice(0, 60) || slug;
  const titleEn = (input.titleEn || "").trim() || title;
  const description = (input.description || "").trim() || "这是一个新页面，简介尚未填写，请在后台补充。";

  const lines = [
    "---",
    `title: ${JSON.stringify(title)}`,
    `titleEn: ${JSON.stringify(titleEn)}`,
    `description: ${JSON.stringify(description)}`,
    `template: ${JSON.stringify(template)}`,
  ];
  if (template === "posts" && category) lines.push(`category: ${JSON.stringify(category)}`);
  lines.push("---", "", templateBody(template));
  fs.writeFileSync(abs, lines.join("\n"), "utf-8");
  return rel(ws, abs);
}

/** 保真保存页面：只改脏字段，正文整体替换（front matter 由 writeFields 保真） */
export function saveCustomPage(
  ws: Workspace,
  relPath: string,
  changes: Record<string, unknown>,
  body?: string,
): void {
  const abs = pageAbs(ws, relPath);
  const text = fs.readFileSync(abs, "utf-8");
  const fm = parseFrontMatter(text);
  if (!fm) throw new Error("页面没有 front matter，暂不支持保真保存");

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    const existed = fm.fields.has(key);
    // 与文章同一保存契约：键不存在 + 空值 = 无变化
    if (!existed && (value === false || value === "" || (Array.isArray(value) && value.length === 0))) continue;
    clean[key] = value;
  }

  let out = writeFields(fm, clean);
  if (body !== undefined) {
    const newFm = parseFrontMatter(out)!;
    out = ["---", ...newFm.fmLines, "---", ...body.split(/\r?\n/)].join(newFm.eol);
  }
  fs.writeFileSync(abs, out, "utf-8");
}

/** 返回页面绝对路径，供 IPC 层移入回收站 */
export function customPagePath(ws: Workspace, relPath: string): string {
  return pageAbs(ws, relPath);
}
