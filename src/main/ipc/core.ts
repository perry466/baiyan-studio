/**
 * 核心 IPC：设置 / 配置 / 文章 / 碎碎念 / 菜单与分类 / git 发布。
 * 这里只做「参数校验 → 调 core/ → 返回」的薄封装，业务逻辑在 core/。
 */
import { app, ipcMain, dialog, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import {
  resolveWorkspace,
  validateRoot,
  ensureInside,
  type Workspace,
} from "../core/workspace";
import { readSettings, writeSettings, type Settings, type DialogKind } from "../core/settings";
import { dialogDefaultDir, rememberDialogDir } from "../core/dialog-dirs";
import { readSiteConfig, writeNav, writeCategories, readSiteInfo, writeSiteInfo, type NavItem, type CategoryItem, type SiteInfo } from "../core/siteconfig";
import { listPosts, readPost, savePost, createPost } from "../core/posts";
import { listWhispers, createWhisper, resolveWhisperPath } from "../core/whispers";
import { listSitePages } from "../core/pages";
import {
  listCustomPages,
  readCustomPage,
  createCustomPage,
  saveCustomPage,
  customPagePath,
  type CreatePageInput,
  type PageData,
} from "../core/custompages";
import { status, publish, runBuildCheck, countCategoryUsage } from "../core/gitops";

let currentRoot: string | null = null;
let userDataDir = "";

function ws(): Workspace {
  if (!currentRoot) currentRoot = readSettings(userDataDir).root || null;
  if (!currentRoot) throw new Error("尚未选择仓库根目录");
  return resolveWorkspace(currentRoot);
}

function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

/** 相对路径必须在仓库内，防越界 */
function guard(w: Workspace, rel: string): string {
  const abs = path.resolve(w.root, rel);
  if (!ensureInside(w.root, abs)) throw new Error("路径越界");
  return abs;
}

/** Electron 43+ 不再恢复上次目录，由客户端按场景记忆并传给 defaultPath */
function pickDialogDir(kind: DialogKind, fallback: string): string | undefined {
  return dialogDefaultDir(readSettings(userDataDir).dialogDirs, kind, fallback);
}

/** 仅在用户成功选择后写入，取消不更新记忆 */
function saveDialogDir(kind: DialogKind, dir: string): void {
  const next = rememberDialogDir(readSettings(userDataDir).dialogDirs, kind, dir);
  if (next) writeSettings(userDataDir, { dialogDirs: next });
}

export function registerCoreHandlers(dir: string) {
  userDataDir = dir;

  // 连通性 / 版本
  handle("core:ping", () => ({ pong: Date.now() }));
  handle("app:version", () => app.getVersion());

  // 设置（持久化到 userData/settings.json）
  handle("settings:get", () => readSettings(userDataDir));
  handle("settings:set", (patch: Partial<Settings>) => writeSettings(userDataDir, patch));

  // 工作区
  ipcMain.handle("workspace:pick", async () => {
    const r = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "选择博客仓库根目录",
      defaultPath: pickDialogDir("workspace", currentRoot || app.getPath("documents")),
    });
    if (r.canceled || !r.filePaths[0]) return null;
    saveDialogDir("workspace", r.filePaths[0]);
    return r.filePaths[0];
  });
  handle("workspace:validate", (root: string) => validateRoot(root));
  handle("workspace:set", (root: string) => {
    const v = validateRoot(root);
    if (!v.ok) throw new Error(v.error);
    currentRoot = root;
    writeSettings(userDataDir, { root });
    return { root };
  });
  handle("workspace:get", () => currentRoot || readSettings(userDataDir).root || null);

  // 站点配置：菜单 / 分类
  handle("config:read", () => {
    const w = ws();
    return readSiteConfig(fs.readFileSync(w.configPath, "utf-8"));
  });
  handle("config:writeNav", (nav: NavItem[]) => {
    const w = ws();
    const text = fs.readFileSync(w.configPath, "utf-8");
    fs.writeFileSync(w.configPath, writeNav(text, nav), "utf-8");
    return { ok: true };
  });
  handle("config:writeCategories", (cats: CategoryItem[]) => {
    const w = ws();
    const text = fs.readFileSync(w.configPath, "utf-8");
    fs.writeFileSync(w.configPath, writeCategories(text, cats), "utf-8");
    return { ok: true };
  });
  handle("config:reload", () => {
    const w = ws();
    return readSiteConfig(fs.readFileSync(w.configPath, "utf-8"));
  });
  handle("config:info", () => {
    const w = ws();
    return readSiteInfo(fs.readFileSync(w.configPath, "utf-8"));
  });
  handle("config:writeInfo", (info: Partial<SiteInfo>) => {
    const w = ws();
    const text = fs.readFileSync(w.configPath, "utf-8");
    fs.writeFileSync(w.configPath, writeSiteInfo(text, info), "utf-8");
    return { ok: true };
  });
  handle("config:categoryUsage", () => countCategoryUsage(ws()));
  handle("config:pages", () => listSitePages(ws()));

  // 文章
  handle("posts:list", () => listPosts(ws()));
  handle("posts:read", (rel: string) => {
    const w = ws();
    guard(w, rel);
    return readPost(w, rel);
  });
  handle("posts:save", (rel: string, changes: Record<string, unknown>, body?: string) => {
    const w = ws();
    guard(w, rel);
    savePost(w, rel, changes, body);
    return { ok: true };
  });
  handle("posts:create", (input: { title: string; category?: string; lang?: string }) =>
    createPost(ws(), input),
  );
  handle("posts:delete", async (rel: string) => {
    const w = ws();
    const abs = guard(w, rel);
    if (!fs.existsSync(abs)) throw new Error("文件不存在");
    await shell.trashItem(abs); // 进系统回收站，误删可恢复
    return { ok: true };
  });
  handle("posts:importImage", async () => {
    const w = ws();
    const r = await dialog.showOpenDialog({
      properties: ["openFile"],
      title: "选择要插入的图片",
      defaultPath: pickDialogDir("importImage", path.join(w.root, "public", "images")),
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    saveDialogDir("importImage", path.dirname(src));
    const imagesDir = path.join(w.root, "public", "images");
    fs.mkdirSync(imagesDir, { recursive: true });
    let name = path.basename(src).replace(/[^\w.\-]/g, "_");
    // 重名加序号，避免覆盖已有图片
    let target = path.join(imagesDir, name);
    let n = 1;
    while (fs.existsSync(target)) {
      const ext = path.extname(name);
      target = path.join(imagesDir, `${path.basename(name, ext)}-${n++}${ext}`);
    }
    fs.copyFileSync(src, target);
    return "/images/" + path.basename(target);
  });

  // 自定义页面（/p/{slug}/，四种类型）
  handle("pages:list", () => listCustomPages(ws()));
  handle("pages:read", (rel: string) => readCustomPage(ws(), rel));
  handle("pages:create", (input: CreatePageInput) => createCustomPage(ws(), input));
  handle("pages:save", (rel: string, data: PageData) => {
    saveCustomPage(ws(), rel, data);
    return { ok: true };
  });
  // 页面图片：多选，复制到 public/images，返回路径 + 原文件名（不含扩展名）作为照片默认名
  handle("pages:importImages", async (): Promise<Array<{ src: string; name: string }>> => {
    const w = ws();
    const r = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      title: "选择要加入页面的图片",
      defaultPath: pickDialogDir("importImages", path.join(w.root, "public", "images")),
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"] }],
    });
    if (r.canceled || !r.filePaths.length) return [];
    saveDialogDir("importImages", path.dirname(r.filePaths[0]));
    const imagesDir = path.join(w.root, "public", "images");
    fs.mkdirSync(imagesDir, { recursive: true });
    const imported: Array<{ src: string; name: string }> = [];
    for (const src of r.filePaths) {
      const originalName = path.basename(src, path.extname(src));
      let name = path.basename(src).replace(/[^\w.\-]/g, "_");
      let target = path.join(imagesDir, name);
      let n = 1;
      while (fs.existsSync(target)) {
        const ext = path.extname(name);
        target = path.join(imagesDir, `${path.basename(name, ext)}-${n++}${ext}`);
      }
      fs.copyFileSync(src, target);
      imported.push({ src: "/images/" + path.basename(target), name: originalName });
    }
    return imported;
  });
  handle("pages:delete", async (rel: string) => {
    const w = ws();
    const abs = customPagePath(w, rel);
    await shell.trashItem(abs); // 与文章/碎碎念一致：进系统回收站
    return { ok: true };
  });

  // 碎碎念
  handle("whispers:list", () => listWhispers(ws()));
  handle("whispers:create", (text: string, draft: boolean) =>
    createWhisper(ws(), text, draft),
  );
  handle("whispers:delete", async (name: string) => {
    const w = ws();
    const abs = resolveWhisperPath(w, name);
    await shell.trashItem(abs); // 与文章一致：进系统回收站，误删可恢复
    return { ok: true };
  });

  // git 发布（全程异步，进度实时推给渲染进程，主进程不阻塞）
  handle("git:status", () => status(ws()));
  handle("git:check", (cmd: string) => runBuildCheck(ws(), cmd));
  ipcMain.handle("git:publish", async (_e, paths: string[], message: string, opts?: { runCheck?: boolean; hooks?: string[] }) => {
    try {
      const win = _e.sender;
      return await publish(ws(), paths, message, {
        ...opts,
        onProgress: (msg) => win.send("git:progress", msg),
      });
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });
}
