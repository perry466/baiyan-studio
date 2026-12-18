/**
 * site.config.ts 的结构化读取与保真写回。
 *
 * 不 eval / 不执行配置文件（安全）。nav 与 categories 是简单对象数组字面量，
 * 用括号配平定位数组块，再逐个解析 `{ key: "value" }`。写回时只替换目标数组块，
 * 其余字节（注释、其它字段、顺序）原样保留。
 *
 * 用户问「加一个菜单能识别吗」——每次调用 readSiteConfig 都重新读盘，不缓存，
 * 所以在博客里改了 nav，后台重开/刷新即见。
 */

export interface NavItem {
  label: string;
  labelEn: string;
  href: string;
  dropdown?: "categories";
}

export interface CategoryItem {
  slug: string;
  label: string;
  labelEn: string;
  description?: string;
}

export interface SiteConfig {
  text: string;
  nav: NavItem[];
  categories: CategoryItem[];
  eol: "\n" | "\r\n";
}

/** 找到 `key: [` 的起始与配平的 `]` 索引（忽略字符串与注释里的括号） */
function locateArray(text: string, key: string): { start: number; end: number } | null {
  const re = new RegExp(`\\b${key}\\s*:\\s*\\[`);
  const m = re.exec(text);
  if (!m) return null;
  const start = m.index + m[0].length - 1; // 指向 '['
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return { start, end: i };
    }
  }
  return null;
}

/** 从数组块文本里解析对象字面量数组（只认 string 值，够 nav/categories 用） */
function parseObjects(block: string): Array<Record<string, string>> {
  const items: Array<Record<string, string>> = [];
  // 逐个匹配顶层的 {...}
  const objRe = /\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(block))) {
    const obj: Record<string, string> = {};
    const pairRe = /([A-Za-z_][\w-]*)\s*:\s*(?:"([^"]*)"|'([^']*)')/g;
    let p: RegExpExecArray | null;
    while ((p = pairRe.exec(m[1]))) {
      obj[p[1]] = p[2] ?? p[3] ?? "";
    }
    if (Object.keys(obj).length) items.push(obj);
  }
  return items;
}

export function readSiteConfig(text: string): SiteConfig {
  const eol: "\n" | "\r\n" = text.includes("\r\n") ? "\r\n" : "\n";
  const navBlock = locateArray(text, "nav");
  const catBlock = locateArray(text, "categories");

  const nav: NavItem[] = navBlock
    ? parseObjects(text.slice(navBlock.start, navBlock.end + 1)).map((o) => ({
        label: o.label ?? "",
        labelEn: o.labelEn ?? "",
        href: o.href ?? "",
        ...(o.dropdown === "categories" ? { dropdown: "categories" as const } : {}),
      }))
    : [];

  const categories: CategoryItem[] = catBlock
    ? parseObjects(text.slice(catBlock.start, catBlock.end + 1)).map((o) => ({
        slug: o.slug ?? "",
        label: o.label ?? "",
        labelEn: o.labelEn ?? "",
        ...(o.description !== undefined ? { description: o.description } : {}),
      }))
    : [];

  return { text, nav, categories, eol };
}

/** `key: [` 所在行的前导缩进 */
function indentOf(text: string, blockStart: number): string {
  const lineStart = text.lastIndexOf("\n", blockStart) + 1;
  return (text.slice(lineStart, blockStart).match(/^\s*/)?.[0] ?? "").replace(/[\r\n]/g, "");
}

/** 只替换目标数组块，其余字节不动 */
function replaceArray(text: string, key: string, serialized: string): string {
  const block = locateArray(text, key);
  if (!block) throw new Error(`site.config.ts 里找不到 ${key} 数组`);
  return text.slice(0, block.start) + serialized + text.slice(block.end + 1);
}

/** nav 在真实配置里是「单行对象」风格 */
function serializeNav(items: NavItem[], indent: string, eol: string): string {
  const inner = items
    .map((it) => {
      const parts = [
        `label: ${JSON.stringify(it.label)}`,
        `labelEn: ${JSON.stringify(it.labelEn)}`,
        `href: ${JSON.stringify(it.href)}`,
      ];
      if (it.dropdown) parts.push(`dropdown: ${JSON.stringify(it.dropdown)}`);
      return `${indent}  { ${parts.join(", ")} },`;
    })
    .join(eol);
  return `[${eol}${inner}${eol}${indent}]`;
}

/** categories 在真实配置里是「多行对象」风格，字段逐行、末尾逗号 */
function serializeCategories(items: CategoryItem[], indent: string, eol: string): string {
  const inner = items
    .map((it) => {
      const parts = [
        `${indent}    slug: ${JSON.stringify(it.slug)},`,
        `${indent}    label: ${JSON.stringify(it.label)},`,
        `${indent}    labelEn: ${JSON.stringify(it.labelEn)},`,
      ];
      if (it.description !== undefined) {
        parts.push(`${indent}    description: ${JSON.stringify(it.description)},`);
      }
      return [`${indent}  {`, ...parts, `${indent}  },`].join(eol);
    })
    .join(eol);
  return `[${eol}${inner}${eol}${indent}]`;
}

/** 用新的 nav 覆盖原文里的 nav 数组块，其余字节不动。 */
export function writeNav(text: string, nav: NavItem[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const block = locateArray(text, "nav");
  if (!block) throw new Error("site.config.ts 里找不到 nav 数组");
  return replaceArray(text, "nav", serializeNav(nav, indentOf(text, block.start), eol));
}

/** 用新的 categories 覆盖原文里的 categories 数组块，其余字节不动。 */
export function writeCategories(text: string, categories: CategoryItem[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const block = locateArray(text, "categories");
  if (!block) throw new Error("site.config.ts 里找不到 categories 数组");
  return replaceArray(text, "categories", serializeCategories(categories, indentOf(text, block.start), eol));
}
