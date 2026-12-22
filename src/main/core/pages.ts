/**
 * 站点页面清单：扫描 src/pages，列出可作为菜单链接的页面路由。
 * 用于「新增/编辑菜单」时从真实存在的页面里选，避免手填链接造成 404。
 * 不执行任何配置文件，只做文件扫描 + 路由推导。
 */
import fs from "node:fs";
import path from "node:path";
import type { Workspace } from "./workspace";
import { readSiteConfig } from "./siteconfig";

export interface SitePage {
  href: string;
  label: string;
  labelEn: string;
}

/** 常见路由的兜底中文名；实际优先取站点 nav 里已有的名字 */
const KNOWN: Record<string, [string, string]> = {
  "/": ["首页", "Home"],
  "/posts/": ["文章", "Posts"],
  "/categories/": ["分类", "Categories"],
  "/archive/": ["归档", "Archive"],
  "/tags/": ["标签", "Tags"],
  "/whispers/": ["碎碎念", "Whispers"],
  "/about/": ["关于", "About"],
  "/privacy/": ["隐私", "Privacy"],
};

/** 扫描 src/pages 推导稳定路由；动态段取父目录作为列表页入口 */
export function listSitePages(ws: Workspace): SitePage[] {
  const pagesDir = path.join(ws.root, "src", "pages");

  const routes = new Set<string>();
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      if (!/\.(astro|md|mdx)$/i.test(ent.name)) continue;
      if (/^404\./i.test(ent.name)) continue;
      let rel = path.relative(pagesDir, full).replace(/\\/g, "/").replace(/\.(astro|md|mdx)$/i, "");
      const parts = rel.split("/");
      const dyn = parts.findIndex((p) => p.startsWith("["));
      if (dyn >= 0) parts.length = dyn;               // 动态段：收敛到父目录
      if (parts[parts.length - 1] === "index") parts.pop();
      const route = parts.length ? "/" + parts.join("/") + "/" : "/";
      routes.add(route);
    }
  };
  walk(pagesDir);

  // 用站点 nav 已有的名字覆盖兜底名，跟随用户在博客里的改名
  const navLabels = new Map<string, { label: string; labelEn: string }>();
  try {
    const cfg = readSiteConfig(fs.readFileSync(ws.configPath, "utf-8"));
    for (const n of cfg.nav) {
      if (n.href) navLabels.set(n.href, { label: n.label, labelEn: n.labelEn });
    }
  } catch { /* 配置读不到就用兜底名 */ }

  // 自定义页面（src/content/pages/*.json）由后台新建，统一挂在 /p/{slug}/。
  // 一并纳入菜单可选列表：新建后立刻能选到，不再只有 404 链接。
  const customDir = path.join(ws.root, "src", "content", "pages");
  if (fs.existsSync(customDir)) {
    for (const ent of fs.readdirSync(customDir, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.json$/i.test(ent.name) || /^_/.test(ent.name)) continue;
      let data: any;
      try { data = JSON.parse(fs.readFileSync(path.join(customDir, ent.name), "utf-8")); }
      catch { continue; }
      if (!data || typeof data !== "object") continue;
      const fileSlug = ent.name.replace(/\.json$/i, "");
      const slug = data.slug || fileSlug;
      if (data.draft === true) continue;
      const href = typeof data.href === "string" && data.href.startsWith("/") ? data.href : `/p/${slug}/`;
      routes.add(href);
      // 名字跟随页面自己的 title；已经加入 nav 的以 nav 名字为准
      const zh = data.title || fileSlug;
      const en = data.titleEn || zh;
      if (!navLabels.has(href)) navLabels.set(href, { label: zh, labelEn: en });
    }
  }

  return [...routes].sort().map((href) => {
    const nav = navLabels.get(href);
    const known = KNOWN[href];
    const seg = href.split("/").filter(Boolean).pop() || "";
    return {
      href,
      label: nav?.label || known?.[0] || seg,
      labelEn: nav?.labelEn || known?.[1] || seg,
    };
  });
}
