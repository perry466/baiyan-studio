/**
 * preload 安全桥：渲染进程只能通过 window.studio 调用主进程能力。
 * contextIsolation 开启，不暴露 nodeIntegration。
 */
import { contextBridge, ipcRenderer } from "electron";

/** 核心 IPC 返回统一 {ok, data|error}，这里去掉 ok 层，失败直接 throw */
async function call<T = any>(channel: string, ...args: any[]): Promise<T> {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r && typeof r === "object" && "ok" in r) {
    if (!r.ok) throw new Error(r.error || "调用失败");
    return (r as any).data as T;
  }
  return r as T;
}

/** 更新类 IPC 自带 {ok, message} 语义，返回原始对象由渲染层判断，避免被 call 误抛 */
const callRaw = (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args);

const api = {
  ping: () => call<{ pong: number }>("core:ping"),
  version: () => call<string>("app:version"),

  settings: {
    get: () => call<any>("settings:get"),
    set: (patch: any) => call<any>("settings:set", patch),
  },

  workspace: {
    pick: () => call<string | null>("workspace:pick"),
    validate: (root: string) => call<{ ok: boolean; error?: string }>("workspace:validate", root),
    set: (root: string) => call<{ root: string }>("workspace:set", root),
    get: () => call<string | null>("workspace:get"),
  },

  config: {
    read: () => call<any>("config:read"),
    writeNav: (nav: any[]) => call<any>("config:writeNav", nav),
    writeCategories: (cats: any[]) => call<any>("config:writeCategories", cats),
    reload: () => call<any>("config:reload"),
    pages: () => call<any[]>("config:pages"),
    info: () => call<any>("config:info"),
    writeInfo: (info: any) => call<any>("config:writeInfo", info),
  },

  posts: {
    list: () => call<any[]>("posts:list"),
    read: (rel: string) => call<any>("posts:read", rel),
    save: (rel: string, changes: Record<string, unknown>, body?: string) =>
      call<any>("posts:save", rel, changes, body),
    create: (input: any) => call<string>("posts:create", input),
    delete: (rel: string) => call<any>("posts:delete", rel),
    importImage: () => call<string | null>("posts:importImage"),
  },

  whispers: {
    list: () => call<any[]>("whispers:list"),
    create: (text: string, draft: boolean) => call<any>("whispers:create", text, draft),
    delete: (name: string) => call<any>("whispers:delete", name),
  },

  pages: {
    list: () => call<any[]>("pages:list"),
    read: (rel: string) => call<any>("pages:read", rel),
    create: (input: any) => call<string>("pages:create", input),
    save: (rel: string, data: any) => call<any>("pages:save", rel, data),
    delete: (rel: string) => call<any>("pages:delete", rel),
    importImages: () => call<Array<{ src: string; name: string }>>("pages:importImages"),
  },

  git: {
    status: () => call<any[]>("git:status"),
    check: (cmd: string) => call<any>("git:check", cmd),
    // publish 的主进程处理器直接返回 {ok,message}（非标准 {ok,data} 包装），
    // 必须走 callRaw，否则 call 会把它当包装拆掉：成功时返回 undefined → 渲染层读 r.ok 报错。
    publish: (paths: string[], message: string, opts?: any) =>
      callRaw("git:publish", paths, message, opts),
    onProgress: (cb: (msg: string) => void) => {
      const listener = (_e: unknown, msg: string) => cb(msg);
      ipcRenderer.on("git:progress", listener);
      return () => ipcRenderer.removeListener("git:progress", listener);
    },
  },

  update: {
    getState: () => callRaw("update:getState"),
    repo: () => callRaw("update:repo"),
    check: () => callRaw("update:check"),
    download: () => callRaw("update:download"),
    install: () => callRaw("update:install"),
    ignore: (version: string) => callRaw("update:ignore", version),
    onState: (cb: (state: any) => void) => {
      const listener = (_e: unknown, state: any) => cb(state);
      ipcRenderer.on("update:state", listener);
      return () => ipcRenderer.removeListener("update:state", listener);
    },
  },
};

contextBridge.exposeInMainWorld("studio", api);
