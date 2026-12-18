/**
 * 白砚 · 留白博客管理后台 · Electron 主进程
 *
 * 职责：窗口生命周期（含启动画面）、系统托盘、IPCHandlers 注册、自动更新。
 * 不在这里写业务逻辑（放 core/），保持主进程薄。
 */
import { app, BrowserWindow, Tray, Menu, nativeImage } from "electron";
import path from "node:path";
import { registerCoreHandlers } from "./ipc/core";
import { registerUpdateHandlers, initUpdater, setUpdateSettingsDir, checkForUpdate } from "./updates";
import { readSettings } from "./core/settings";

const DEV = !app.isPackaged;

let win: BrowserWindow | null = null;
let splash: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;      // 区分「隐藏到托盘」与「真正退出」
let userDataDir = "";

const iconPath = () => path.join(__dirname, "../icon.ico");

/** 启动画面：轻量、无边框、居中，给用户明确的「正在启动」反馈 */
function createSplash() {
  splash = new BrowserWindow({
    width: 380,
    height: 380,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    show: true,
    backgroundColor: "#fcfcfa",
    icon: iconPath(),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splash.setMenuBarVisibility(false);
  splash.loadFile(path.join(__dirname, "../splash.html"));
  splash.on("closed", () => { splash = null; });
}

/** 显示并聚焦主窗口（托盘唤起用） */
function showWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** 托盘右键菜单：显示 / 检查更新 / 退出 */
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: "显示主窗口", click: showWindow },
    { label: "检查更新", click: () => { showWindow(); void checkForUpdate(); } },
    { type: "separator" },
    { label: "退出", click: () => { isQuitting = true; app.quit(); } },
  ]);
}

/** 系统托盘：单击显示/隐藏，右键菜单含显示 / 检查更新 / 退出 */
function createTray() {
  const icon = nativeImage.createFromPath(iconPath());
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip("白砚 · 留白博客管理后台");
  tray.setContextMenu(buildTrayMenu());
  tray.on("click", () => {
    if (!win) { createWindow(); return; }
    if (win.isVisible() && win.isFocused()) win.hide();
    else showWindow();
  });
  tray.on("double-click", showWindow);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: "#fcfcfa",
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.loadFile(path.join(__dirname, "../renderer/index.html"));

  win.once("ready-to-show", () => {
    // 主窗口内容就绪后再撤掉启动画面，避免闪一下白屏
    const reveal = () => {
      if (splash && !splash.isDestroyed()) {
        splash.close();
      }
      win?.show();
      win?.focus();
      // 窗口出来后再查更新，避免网络慢时卡住开屏
      initUpdater(win!);
    };
    // 开发态秒开无需等，打包态给启动动画一个最短展示时间，避免一闪而过
    const minSplash = DEV ? 0 : 900;
    setTimeout(reveal, minSplash);
  });

  // 关闭按钮：默认「最小化到托盘」而非退出，托盘常驻。
  // isQuitting 用于托盘「退出」或系统关机时放行真正的关闭。
  win.on("close", (e) => {
    if (isQuitting || !tray || !readSettings(userDataDir).closeToTray) return;
    e.preventDefault();
    win?.hide();
  });

  win.on("closed", () => {
    win = null;
  });
}

app.whenReady().then(() => {
  userDataDir = app.getPath("userData");
  setUpdateSettingsDir(userDataDir);
  registerCoreHandlers(userDataDir);
  registerUpdateHandlers();
  createTray();
  createSplash();
  createWindow();

  app.on("activate", () => {
    // macOS 点击 Dock 图标：没有窗口就建，有就显示
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });
});

// 托盘常驻时，关掉窗口不等于退出；只有显式退出（isQuitting）才真正结束进程。
app.on("window-all-closed", () => {
  if (isQuitting || process.platform === "darwin" || !tray) app.quit();
});

app.on("before-quit", () => { isQuitting = true; });
