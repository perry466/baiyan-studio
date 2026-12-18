/**
 * 客户端设置持久化。
 *
 * 纯逻辑模块：接受 userData 目录参数，不直接依赖 electron 的 app，便于测试。
 * 存在 userData/settings.json，改动即时落盘（原子写：临时文件 + rename）。
 */
import fs from "node:fs";
import path from "node:path";

export interface Settings {
  root: string;              // 博客仓库根目录
  autoCheckUpdate: boolean;  // 启动时自动检查更新
  updateRepo: string;        // GitHub Releases 升级源，格式 owner/repo
  skipVersion: string;       // 「跳过此版本」记住的版本号
  buildCheckCmd: string;     // 发布前构建校验命令
  previewCmd: string;        // 本机预览命令
  prePublishHooks: string[]; // 发布前钩子（每行一条）
  closeToTray: boolean;      // 关闭窗口时最小化到托盘（而不是退出）
}

export const DEFAULT_SETTINGS: Settings = {
  root: "",
  autoCheckUpdate: true,
  updateRepo: "perry466/baiyan-studio",
  skipVersion: "",
  buildCheckCmd: "pnpm check",
  previewCmd: "pnpm dev",
  prePublishHooks: [],
  closeToTray: true,
};

export function settingsPath(dir: string): string {
  return path.join(dir, "settings.json");
}

export function readSettings(dir: string): Settings {
  try {
    const raw = fs.readFileSync(settingsPath(dir), "utf-8");
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      prePublishHooks: Array.isArray(parsed.prePublishHooks) ? parsed.prePublishHooks : [],
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** 局部更新（patch），返回合并后的完整设置 */
export function writeSettings(dir: string, patch: Partial<Settings>): Settings {
  fs.mkdirSync(dir, { recursive: true });
  const next = { ...readSettings(dir), ...patch };
  const target = settingsPath(dir);
  const tmp = target + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf-8");
  fs.renameSync(tmp, target);
  return next;
}

/** 解析 owner/repo，非法返回 null */
export function parseRepo(value: string): { owner: string; repo: string } | null {
  const m = /^\s*([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\s*$/.exec(value || "");
  return m ? { owner: m[1], repo: m[2] } : null;
}
