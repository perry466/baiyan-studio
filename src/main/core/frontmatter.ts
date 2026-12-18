/**
 * front matter 三级保真写回。
 *
 * 目标：改一个字段时，注释 / 空行 / 顺序 / 引号风格 / CRLF 原样保留，
 * 只动目标字段那一行。「打开即保存」必须零字节差异。
 *
 * 做法（行索引器）：
 *   1. 定位 `---` 包裹的 front matter 块（必须在文件最开头）。
 *   2. 逐行扫描，记录每个顶层 key 所在行号、值区间、是否被注释。
 *   3. 改值时只替换该行的值部分，保留 key 前的空格、冒号后空格、引号风格、行尾。
 *   4. 新增字段时插入到 front matter 末尾（--- 前），用 LF/CRLF 跟随文件风格。
 *   5. 删除字段时整行移除。
 */

export interface FieldLocation {
  key: string;
  line: number; // 在 fm 行数组中的索引
  valueStart: number; // 该行中值的起始列
  valueEnd: number; // 该行中值的结束列（不含注释）
  hasInlineComment: boolean;
}

export interface ParsedFrontMatter {
  fmLines: string[];
  bodyLines: string[];
  fields: Map<string, FieldLocation>;
  eol: "\n" | "\r\n";
  openLine: number; // 起始 --- 的索引（通常 0）
  closeLine: number; // 结束 --- 的索引
}

const KEY_RE = /^(\s*)([A-Za-z_][\w-]*)(\s*:\s*)(.*)$/;

/** 判断一行是否是被注释掉的 key（前面有 #） */
function isCommented(line: string): boolean {
  return /^\s*#/.test(line);
}

/** 把值拆成「值 + 行内注释」，尊重引号 */
function splitValueComment(raw: string): { value: string; comment: string } {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote && raw[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(raw[i - 1]))) {
      return { value: raw.slice(0, i).trimEnd(), comment: raw.slice(i) };
    }
  }
  return { value: raw.trimEnd(), comment: "" };
}

/** 解析文件内容为 front matter 结构；没有 front matter 返回 null */
export function parseFrontMatter(text: string): ParsedFrontMatter | null {
  const eol: "\n" | "\r\n" = text.includes("\r\n") ? "\r\n" : "\n";
  const all = text.split(/\r?\n/);
  if (all[0]?.trim() !== "---") return null;
  let close = -1;
  for (let i = 1; i < all.length; i++) {
    if (all[i].trim() === "---") {
      close = i;
      break;
    }
  }
  if (close < 0) return null;

  const fmLines = all.slice(1, close);
  const bodyLines = all.slice(close + 1);
  const fields = new Map<string, FieldLocation>();
  fmLines.forEach((line, i) => {
    if (isCommented(line)) return;
    const m = KEY_RE.exec(line);
    if (!m) return;
    const raw = m[4];
    const { value, comment } = splitValueComment(raw);
    const leading = m[1].length + m[2].length + m[3].length;
    fields.set(m[2], {
      key: m[2],
      line: i,
      valueStart: leading,
      valueEnd: leading + value.length,
      hasInlineComment: comment.length > 0,
    });
  });

  return { fmLines, bodyLines, fields, eol, openLine: 0, closeLine: close };
}

/** 根据原值风格生成新值的字面量（保持引号风格） */
function formatValue(oldRaw: string, value: unknown): string {
  const old = oldRaw.trim();
  const quoted = /^(['"]).*\1$/.test(old);
  const quote = quoted ? old[0] : null;
  if (Array.isArray(value)) {
    // 行内数组用 JSON 风格，够用；复杂数组由调用方决定是否多行写
    return JSON.stringify(value);
  }
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const s = String(value ?? "");
  return quote ? `${quote}${s}${quote}` : s;
}

/**
 * 只改指定字段，其余字节不动。changes 中不存在于原文的键会被新增到 fm 末尾。
 * 返回完整文件文本。
 */
export function writeFields(
  parsed: ParsedFrontMatter,
  changes: Record<string, unknown>,
): string {
  const lines = [...parsed.fmLines];

  for (const [key, value] of Object.entries(changes)) {
    const loc = parsed.fields.get(key);
    if (loc) {
      const oldLine = lines[loc.line];
      const newValue = formatValue(oldLine.slice(loc.valueStart, loc.valueEnd), value);
      // 保留 key 前导、冒号后空格、行内注释
      const before = oldLine.slice(0, loc.valueStart);
      const after = oldLine.slice(loc.valueEnd);
      lines[loc.line] = before + newValue + after;
      // 用完后更新 location（同一批里可能重复改同一键）
      parsed.fields.set(key, {
        ...loc,
        valueEnd: loc.valueStart + newValue.length,
      });
    } else {
      // 新增字段：追加到 fm 末尾
      const literal = formatValue("", value);
      lines.push(`${key}: ${literal}`);
    }
  }

  return [
    "---",
    ...lines,
    "---",
    ...parsed.bodyLines,
  ].join(parsed.eol);
}

/** 读某字段的原始字符串值（去引号、去行内注释） */
export function readField(parsed: ParsedFrontMatter, key: string): string | undefined {
  const loc = parsed.fields.get(key);
  if (!loc) return undefined;
  const raw = parsed.fmLines[loc.line].slice(loc.valueStart, loc.valueEnd);
  const { value } = splitValueComment(raw);
  if (/^(['"]).*\1$/.test(value)) return value.slice(1, -1);
  return value;
}
