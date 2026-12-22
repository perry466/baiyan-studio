/**
 * 文件对话框的初始目录记忆。
 *
 * Electron 43 起，showOpenDialog / showSaveDialog 未传 defaultPath 时会显式
 * 指向「下载」，且 Windows/macOS 不再恢复上次访问的目录。因此由客户端按场景
 * 自行持久化上次成功选择的目录，并在下次调用时作为 defaultPath 传入。
 *
 * 纯逻辑模块：只依赖 fs/path，便于单元测试。
 */
import fs from "node:fs";
import type { DialogDirs, DialogKind } from "./settings";

function isExistingDir(p: string): boolean {
  if (!p) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 优先用记住的目录，失效则回退到 fallback；都没有时返回 undefined（交给 Electron 默认） */
export function dialogDefaultDir(
  dirs: DialogDirs,
  kind: DialogKind,
  fallback = "",
): string | undefined {
  const remembered = dirs?.[kind] || "";
  if (isExistingDir(remembered)) return remembered;
  if (isExistingDir(fallback)) return fallback;
  return undefined;
}

/** 仅当目录有效时返回新的 dirs 对象，不修改原对象；调用方只在用户确认成功后写入 */
export function rememberDialogDir(
  dirs: DialogDirs,
  kind: DialogKind,
  dir: string,
): DialogDirs | null {
  if (!isExistingDir(dir)) return null;
  return { ...dirs, [kind]: dir };
}
