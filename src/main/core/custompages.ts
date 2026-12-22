/**
 * 自定义页面：src/content/pages/{slug}.json，生成 /p/{slug}/。
 *
 * 页面是结构化 JSON：后台选一个类型（about/gallery/text/posts），填对应的
 * 表单，前台按类型渲染。这里负责列表、读取、新建、保存；删除走 IPC 回收站。
 *
 * 不变量：
 *   - 文件名即 slug（小写字母/数字/连字符），发布后不要改 = 不改 URL
 *   - 内容单语，界面双语由博客的 data-locale 切换
 *   - JSON 整体写回（这些文件由后台独占，不像文章 front matter 需要逐字段保真）
 */
import fs from "node:fs";
import path from "node:path";
import { ensureInside, type Workspace } from "./workspace";
import { readSiteConfig } from "./siteconfig";

export const PAGE_TYPES = ["about", "gallery", "text", "posts"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export interface Contact {
  label: string;
  value: string;
}
export interface Photo {
  name: string;
  src: string;
}
export interface PhotoGroup {
  name: string;
  photos: Photo[];
}

/** 关于/图文页的组件块：后台按类型填专门表单，前台按块渲染 */
export type PageBlock =
  | { type: "paragraph" | "heading"; text: string }
  | { type: "list"; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] };

/** 页面 JSON 的完整结构（字段都可选，按类型使用） */
export interface PageData {
  type: PageType;
  title: string;
  titleEn?: string;
  description?: string;
  slug?: string;
  /** 覆盖默认 /p/{slug}/ 路由，用于把内置页（如 /about/）交给后台维护 */
  href?: string;
  draft?: boolean;
  avatar?: string;
  name?: string;
  /** 旧版纯段落正文，保留兼容；新页面用 blocks */
  body?: string;
  blocks?: PageBlock[];
  contacts?: Contact[];
  groups?: PhotoGroup[];
  category?: string;
}

export interface PageSummary {
  path: string; // 相对仓库根
  slug: string;
  title: string;
  type: PageType;
  href: string;
  draft: boolean;
}

export interface PageDetail {
  path: string;
  data: PageData;
  type: PageType;
  href: string;
}

export interface CreatePageInput {
  title: string;
  type: PageType;
  slug?: string;
  /** 英文名，留空取中文名 */
  titleEn?: string;
  description?: string;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function rel(ws: Workspace, abs: string): string {
  return path.relative(ws.root, abs).split(path.sep).join("/");
}

function isType(v: unknown): v is PageType {
  return typeof v === "string" && (PAGE_TYPES as readonly string[]).includes(v);
}

/** 读取并校验一个页面 JSON；抛错信息面向用户 */
function parsePage(text: string, file: string): PageData {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`页面文件「${file}」不是合法 JSON`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`页面文件「${file}」格式不对`);
  }
  if (!isType(raw.type)) {
    throw new Error(`页面「${file}」的类型不认识（应是 about/gallery/text/posts）`);
  }
  return raw as PageData;
}

function summarize(ws: Workspace, abs: string): PageSummary {
  const text = fs.readFileSync(abs, "utf-8");
  const fileSlug = path.basename(abs, path.extname(abs));
  let data: PageData;
  try {
    data = parsePage(text, fileSlug);
  } catch {
    // 坏文件也在列表里显示，标题用文件名，类型兜底 text，避免整个列表打不开
    return { path: rel(ws, abs), slug: fileSlug, title: fileSlug, type: "text", href: `/p/${fileSlug}/`, draft: false };
  }
  const slug = data.slug || fileSlug;
  return {
    path: rel(ws, abs),
    slug,
    title: data.title || fileSlug,
    type: data.type,
    href: data.href || `/p/${slug}/`,
    draft: data.draft === true,
  };
}

export function listCustomPages(ws: Workspace): PageSummary[] {
  if (!fs.existsSync(ws.pagesDir)) return [];
  return fs
    .readdirSync(ws.pagesDir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.json$/i.test(e.name) && !/^_/.test(e.name))
    .map((e) => summarize(ws, path.join(ws.pagesDir, e.name)))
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
  const data = parsePage(fs.readFileSync(abs, "utf-8"), relPath);
  const summary = summarize(ws, abs);
  return { path: relPath, data, type: data.type, href: summary.href };
}

/**
 * 各类型的初始内容：只建空骨架，不写占位文案。
 * 以前的占位句子（"这是一个新页面……"）会被当成真实内容显示到前台，所以全部留空，
 * 引导文字只放在后台表单的 placeholder 里。
 */
function initialData(type: PageType, title: string, titleEn: string, description: string): PageData {
  const base: PageData = { type, title, titleEn, description, draft: false };
  switch (type) {
    case "about":
      return { ...base, avatar: "", name: "", blocks: [], contacts: [] };
    case "gallery":
      return { ...base, groups: [{ name: "", photos: [] }] };
    case "text":
      return { ...base, blocks: [] };
    case "posts":
      return { ...base, category: "" };
  }
}

/**
 * 新建页面：生成符合 src/content.config.ts pages schema 的 JSON。
 * - slug 必须合法且不与现有页面重名（文件名即 URL）
 * - title 必填，先起个名字；其余按类型给占位
 */
export function createCustomPage(ws: Workspace, input: CreatePageInput): string {
  const type = isType(input.type) ? input.type : "text";
  const slug = (input.slug || "").trim();
  if (!SLUG_RE.test(slug)) {
    throw new Error("网址片段只能用小写字母、数字和连字符（如 about-me）");
  }
  fs.mkdirSync(ws.pagesDir, { recursive: true });
  const abs = path.join(ws.pagesDir, `${slug}.json`);
  if (fs.existsSync(abs)) throw new Error(`页面「${slug}」已存在`);

  const title = (input.title || "").trim().slice(0, 60) || slug;
  const titleEn = (input.titleEn || "").trim() || title;
  // 简介没填就留空，前台不显示标题下方那行；不要再写占位句子
  const description = (input.description || "").trim();
  const data = initialData(type, title, titleEn, description);

  fs.writeFileSync(abs, JSON.stringify(data, null, 2) + "\n", "utf-8");
  return rel(ws, abs);
}

/** 校验组件块结构 */
function validateBlocks(blocks: unknown): void {
  if (!Array.isArray(blocks)) throw new Error("页面组件格式不对");
  for (const [i, b] of blocks.entries()) {
    if (!b || typeof b !== "object") throw new Error(`第 ${i + 1} 个组件格式不对`);
    const t = (b as any).type;
    if (t === "paragraph" || t === "heading") {
      if (typeof (b as any).text !== "string") throw new Error(`第 ${i + 1} 个组件缺少文字`);
    } else if (t === "list") {
      if (!Array.isArray((b as any).items)) throw new Error(`第 ${i + 1} 个列表格式不对`);
    } else if (t === "table") {
      if (!Array.isArray((b as any).headers) || !Array.isArray((b as any).rows)) {
        throw new Error(`第 ${i + 1} 个表格格式不对`);
      }
    } else {
      throw new Error(`第 ${i + 1} 个组件类型不认识`);
    }
  }
}

/** 校验保存的数据：类型字段、照片分组结构、分类必须在站点分类表 */
function validateData(ws: Workspace, data: PageData): void {
  if (!isType(data.type)) throw new Error("页面类型不合法");
  if (!data.title || !String(data.title).trim()) throw new Error("请填写页面标题");
  if (data.href !== undefined && (typeof data.href !== "string" || !/^\/[a-z0-9/_-]*\/$/.test(data.href))) {
    throw new Error("页面网址格式不对");
  }
  if (data.blocks !== undefined) validateBlocks(data.blocks);

  if (data.type === "posts" && data.category) {
    const cfg = readSiteConfig(fs.readFileSync(ws.configPath, "utf-8"));
    if (!cfg.categories.some((c) => c.slug === data.category)) {
      throw new Error("所选分类不在站点分类表里，请先到「分类」添加");
    }
  }

  if (data.type === "gallery") {
    if (!Array.isArray(data.groups)) throw new Error("相册分组格式不对");
    for (const [gi, g] of data.groups.entries()) {
      if (!g || typeof g !== "object" || !Array.isArray(g.photos)) {
        throw new Error(`第 ${gi + 1} 个分组格式不对`);
      }
      for (const [pi, p] of g.photos.entries()) {
        if (!p || typeof p !== "object" || typeof p.src !== "string" || !p.src.trim()) {
          throw new Error(`第 ${gi + 1} 组第 ${pi + 1} 张照片缺少图片`);
        }
      }
    }
  }

  if (data.type === "about" && data.contacts) {
    if (!Array.isArray(data.contacts)) throw new Error("联系方式格式不对");
    for (const c of data.contacts) {
      if (!c || typeof c.label !== "string" || typeof c.value !== "string") {
        throw new Error("联系方式需要有名称和值");
      }
    }
  }
}

/** 保存页面：整体写回 JSON（后台独占这些文件，无需逐字段保真） */
export function saveCustomPage(ws: Workspace, relPath: string, data: PageData): void {
  const abs = pageAbs(ws, relPath);
  validateData(ws, data);
  // 保留原文件里的 slug（文件名即 URL，不允许通过表单改）
  const existing = parsePage(fs.readFileSync(abs, "utf-8"), relPath);
  const { href: _ignored, ...rest } = data;
  const out: PageData = {
    ...rest,
    slug: existing.slug || path.basename(abs, ".json"),
    ...(existing.href ? { href: existing.href } : data.href ? { href: data.href } : {}),
  };
  fs.writeFileSync(abs, JSON.stringify(out, null, 2) + "\n", "utf-8");
}

/** 返回页面绝对路径，供 IPC 层移入回收站 */
export function customPagePath(ws: Workspace, relPath: string): string {
  return pageAbs(ws, relPath);
}
