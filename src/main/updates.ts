/**
 * 自动更新：GitHub Releases 作为升级源。
 *
 * 升级源可在「设置」里填 owner/repo（持久化到 userData/settings.json），
 * 也可用 LIUBAI_UPDATE_REPO 环境变量覆盖（开发/分发时方便）。
 * 未配置时静默不检查，不阻塞主流程。
 *
 * 不变量（逐条守住）：
 *  1. 只认已发布 Release：electron-updater 默认忽略 draft/prerelease
 *  2. 版本比较用语义化：compareVersions 纯函数
 *  3. 下载后校验由 electron-updater 内部完成（sha512 + 签名），失败不安装
 *  4. 失败可回退：不自动覆盖，用户确认才 install；安装失败保留旧版
 *  5. 网络失败静默降级：只发 error 状态，不阻塞主流程
 *  6. 跳过此版本：持久化，同一版本不再提示
 */
import { BrowserWindow, ipcMain } from "electron";
import type { UpdateState } from "../core/update-state";
import { readSettings, writeSettings, parseRepo } from "./core/settings";

let current: UpdateState = { status: "idle" };
let winRef: BrowserWindow | null = null;
let updater: any = null;
let boundRepo = "";       // 当前 updater 已绑定的升级源
let userDataDir = "";

export function setUpdateSettingsDir(dir: string) {
  userDataDir = dir;
}

function emit(state: UpdateState) {
  current = state;
  winRef?.webContents.send("update:state", state);
}

/** 语义化版本比较：a>b 返回正数。纯函数，供测试。 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v.replace(/^v/i, "")
      .split(/[-+]/)[0]
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** 当前生效的升级源：环境变量优先，其次设置 */
export function currentRepo(): string {
  return process.env.LIUBAI_UPDATE_REPO || readSettings(userDataDir).updateRepo || "";
}

async function getUpdater() {
  const repo = currentRepo();
  const parsed = parseRepo(repo);
  if (!parsed) return null;

  if (!updater) {
    const { autoUpdater } = require("electron-updater") as typeof import("electron-updater");
    updater = autoUpdater;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false; // 只认正式 Release
    updater.logger = null;
  }

  // 升级源变了（设置里改过）就重新绑定并重新注册事件，避免监听重复
  if (boundRepo !== repo) {
    updater.removeAllListeners();
    updater.setFeedURL({ provider: "github", owner: parsed.owner, repo: parsed.repo });
    boundRepo = repo;

    updater.on("checking-for-update", () => emit({ status: "checking" }));
    updater.on("update-available", (info: any) => {
      const version = info.version as string;
      if (version && version === readSettings(userDataDir).skipVersion) {
        emit({ status: "idle" });
        return;
      }
      emit({
        status: "available",
        version,
        notes: typeof info.releaseNotes === "string" ? info.releaseNotes : "",
      });
    });
    updater.on("update-not-available", () => emit({ status: "idle" }));
    updater.on("download-progress", (p: any) => {
      emit({ status: "downloading", percent: Math.round(p.percent ?? 0) });
    });
    updater.on("update-downloaded", (info: any) => {
      emit({ status: "ready", version: info.version as string });
    });
    updater.on("error", (err: any) => {
      // 静默降级：不让更新失败影响编辑器主流程
      emit({ status: "error", message: String(err?.message ?? err) });
    });
  }
  return updater;
}

/** 真正执行一次检查；供 IPC 和启动自动检查共用 */
export async function checkForUpdate(): Promise<UpdateState> {
  if (!parseRepo(currentRepo())) {
    const state: UpdateState = {
      status: "error",
      message: "更新源未配置：在「设置 → 版本与更新」填 owner/repo 后启用",
    };
    emit(state);
    return state;
  }
  try {
    const u = await getUpdater();
    await u!.checkForUpdates();
    return current;
  } catch (err) {
    const state: UpdateState = {
      status: "error",
      message: err instanceof Error ? err.message : String(err),
    };
    emit(state);
    return state;
  }
}

export function registerUpdateHandlers() {
  ipcMain.handle("update:getState", async () => current);
  ipcMain.handle("update:repo", async () => currentRepo());

  ipcMain.handle("update:check", async () => checkForUpdate());

  ipcMain.handle("update:download", async () => {
    try {
      const u = await getUpdater();
      if (!u) return { ok: false, message: "更新源未配置" };
      await u.downloadUpdate();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("update:install", async () => {
    try {
      if (current.status !== "ready") {
        return { ok: false, message: "更新尚未下载校验完成，不能安装" };
      }
      const u = await getUpdater();
      setImmediate(() => u.quitAndInstall(false, true));
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("update:ignore", async (_e, version: string) => {
    writeSettings(userDataDir, { skipVersion: version || "" });
    emit({ status: "idle" });
    return { ok: true };
  });
}

export function initUpdater(win: BrowserWindow) {
  winRef = win;
  // 只有配置了升级源且开启自动检查，才在窗口显示后静默检查一次
  const s = readSettings(userDataDir);
  if (s.autoCheckUpdate && parseRepo(currentRepo())) {
    setTimeout(() => { void checkForUpdate(); }, 1500);
  }
}
