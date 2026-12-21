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

/* ------------------------------------------------------------------ *
 * 站点基础信息：name / description / author / hero.bio / hero.lines 等。
 * 同样是「只替换目标行的值」，注释、引号风格、字段顺序、其它字段原样保留。
 * ------------------------------------------------------------------ */

export interface SiteInfo {
  name: string;
  nameEn: string;
  description: string;
  author: string;
  startYear: number;
  bio: string;
  lines: string[];
  icp: string;
  copyright: string;
}

/** 把值字面量拆成「值 + 行内注释」，尊重引号 */
function splitScalarComment(raw: string): { value: string; comment: string } {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote && raw[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "#" && (i === 0 || /\s/.test(raw[i - 1]))) {
      return { value: raw.slice(0, i).trimEnd(), comment: raw.slice(i) };
    }
  }
  return { value: raw.trimEnd(), comment: "" };
}

/** 把值拆成「内容 + 尾随逗号」：site.config.ts 字段末尾普遍带逗号 */
function splitTrailingComma(raw: string): { body: string; comma: string } {
  const s = raw.trimEnd();
  return s.endsWith(",") ? { body: s.slice(0, -1).trimEnd(), comma: "," } : { body: s, comma: "" };
}

/** 去掉值两端的引号（保持内部转义简单，够站点文案用） */
function unquote(raw: string): string {
  const { body } = splitTrailingComma(raw);
  const s = body.trim();
  if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/** 读顶层或指定缩进的标量字段；返回 undefined 表示配置里没有这个键 */
function readScalar(text: string, key: string, indent = "  "): string | undefined {
  const re = new RegExp(`(?:^|\\n)${indent}${key}\\s*:\\s*([^\\r\\n]*)`);
  const m = re.exec(text);
  if (!m) return undefined;
  return unquote(splitScalarComment(m[1]).value);
}

/** 从 `[...]` 块里取字符串字面量（忽略注释，只认双引号） */
function readStringArray(block: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) out.push(m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
  return out;
}

/** 读取站点基础信息；缺字段时给空值，不抛错 */
export function readSiteInfo(text: string): SiteInfo {
  const linesBlock = locateArray(text, "lines");
  return {
    name: readScalar(text, "name") ?? "",
    nameEn: readScalar(text, "nameEn") ?? "",
    description: readScalar(text, "description") ?? "",
    author: readScalar(text, "author") ?? "",
    startYear: Number(readScalar(text, "startYear") ?? 0) || 0,
    bio: readScalar(text, "bio", "    ") ?? "",
    lines: linesBlock ? readStringArray(text.slice(linesBlock.start, linesBlock.end + 1)) : [],
    icp: readScalar(text, "icp") ?? "",
    copyright: readScalar(text, "copyright") ?? "",
  };
}

/** 只替换一个标量字段的值，保留缩进/键/引号风格/行内注释；字段不存在则原样返回 */
function writeScalar(text: string, key: string, value: string | number, indent = "  "): string {
  const re = new RegExp(`(^|\\n)(${indent}${key}\\s*:\\s*)([^\\r\\n]*)`);
  const m = re.exec(text);
  if (!m) return text;
  const { value: oldVal, comment } = splitScalarComment(m[3]);
  const { body: trimmed, comma } = splitTrailingComma(oldVal);
  const quote = /^["']/.test(trimmed) ? trimmed[0] : '"';
  let literal: string;
  if (typeof value === "number") {
    literal = String(value);
  } else {
    const escaped = String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    literal = `${quote}${escaped}${quote}`;
  }
  literal += comma;
  const tail = comment ? (oldVal.trim() ? " " : "") + comment : "";
  const matched = m[0];
  const prefixLen = matched.length - m[3].length;
  return text.slice(0, m.index) + matched.slice(0, prefixLen) + literal + tail + text.slice(m.index + matched.length);
}

/** 用新的基础信息覆盖对应字段；未提供的键不动。lines 数组块整体替换，保持缩进风格。 */
export function writeSiteInfo(text: string, info: Partial<SiteInfo>): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let out = text;
  const scalars: Array<[string, string | number | undefined, string]> = [
    ["name", info.name, "  "],
    ["nameEn", info.nameEn, "  "],
    ["description", info.description, "  "],
    ["author", info.author, "  "],
    ["startYear", info.startYear, "  "],
    ["icp", info.icp, "  "],
    ["copyright", info.copyright, "  "],
    ["bio", info.bio, "    "],
  ];
  for (const [key, value, indent] of scalars) {
    if (value !== undefined) out = writeScalar(out, key, value, indent);
  }
  if (info.lines !== undefined) {
    const block = locateArray(out, "lines");
    if (block) {
      const indent = indentOf(out, block.start);
      const inner = info.lines.map((l) => `${indent}  ${JSON.stringify(l)},`).join(eol);
      const serialized = `[${eol}${inner}${eol}${indent}]`;
      out = out.slice(0, block.start) + serialized + out.slice(block.end + 1);
    }
  }
  return out;
}
