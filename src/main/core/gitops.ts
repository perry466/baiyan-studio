/**
 * git 发布：status / 勾选文件 commit+push / 等站点可访问。
 *
 * 关键：全部用【异步 spawn】，绝不阻塞 Electron 主进程。
 * 主进程一旦被同步调用卡住，整个窗口就会「未响应」——这是之前的 bug 根因。
 *
 * 安全不变量：
 *  - 绝不 git add -A；只 add 用户勾选的文件
 *  - 不 force push
 *  - 子进程输出严格 utf-8 → GBK → 替换兜底（cmd 报错是 GBK）
 *  - 所有子进程带超时 + GIT_TERMINAL_PROMPT=0，卡住也能自动退出，不会永久挂起
 *  - 发布完成以「站点能打开文章」为准，Actions 只作超时后的失败判据
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Workspace } from "./workspace";
import { ensureInside } from "./workspace";
import { listPosts } from "./posts";
import { repoInfoFromRemote, watchDeploy } from "./deploy";

export interface Change {
  path: string; // 相对仓库根
  status: string; // M / A / D / ?? 等
}

export interface CommandResult {
  ok: boolean;
  out: string;
  err: string;
  timedOut?: boolean;
}

export type ProgressFn = (message: string) => void;

function decode(buf: Buffer | undefined): string {
  if (!buf) return "";
  const utf8 = buf.toString("utf-8");
  if (!utf8.includes("\ufffd")) return utf8;
  try {
    return new TextDecoder("gbk").decode(buf);
  } catch {
    return utf8;
  }
}

/**
 * 异步执行命令，返回 Promise。带超时、禁止 git 凭据交互（防止卡在登录提示）。
 * 用 spawn 而非 spawnSync：主进程保持事件循环，窗口不假死。
 */
function exec(
  command: string,
  args: string[],
  cwd: string,
  opts: { shell?: boolean; timeoutMs?: number; maxBuffer?: number } = {},
): Promise<CommandResult> {
  const timeoutMs = opts.timeoutMs ?? 180000;
  const maxBuffer = opts.maxBuffer ?? 10 * 1024 * 1024;
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd,
        shell: opts.shell ?? false,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0", // 禁止弹出凭据交互，避免永久等待
          GCM_INTERACTIVE: "never",
        },
        windowsHide: true,
      });
    } catch (err) {
      resolve({ ok: false, out: "", err: err instanceof Error ? err.message : String(err) });
      return;
    }

    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (r: CommandResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    };

    child.stdout?.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= maxBuffer) chunks.push(c);
    });
    child.stderr?.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= maxBuffer) errChunks.push(c);
    });
    child.on("error", (err) => finish({ ok: false, out: "", err: err.message }));
    child.on("close", (code) => {
      finish({ ok: code === 0, out: decode(Buffer.concat(chunks)), err: decode(Buffer.concat(errChunks)) });
    });

    timer = setTimeout(() => {
      // 超时：杀掉整个进程树，Windows 下 taskkill 处理 shell 派生进程
      if (child.pid) {
        try {
          if (process.platform === "win32") {
            spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
          } else {
            child.kill("SIGKILL");
          }
        } catch { /* 进程可能已退出 */ }
      }
      finish({
        ok: false,
        out: decode(Buffer.concat(chunks)),
        err: `命令超时（${Math.round(timeoutMs / 1000)} 秒）：${command} ${args.join(" ")}`,
        timedOut: true,
      });
    }, timeoutMs);
  });
}

function git(ws: Workspace, args: string[]): Promise<CommandResult> {
  return exec("git", args, ws.root);
}

export async function status(ws: Workspace): Promise<Change[]> {
  const r = await git(ws, ["status", "--porcelain"]);
  if (!r.ok) throw new Error(r.err || "git status 失败");
  return r.out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => ({
      status: line.slice(0, 2).trim(),
      path: line.slice(3).replace(/^".*"$/, (s) => s.slice(1, -1)),
    }));
}

export interface PublishOptions {
  runCheck?: boolean;
  checkCmd?: string;
  hooks?: string[];
  onProgress?: ProgressFn;
}

/**
 * 执行设置里的构建校验命令（如 pnpm check），在提交前拦截坏稿。
 * 关键：命令大多依赖工作区 node_modules/.bin（如 astro），若依赖未安装，
 * 放行会失去校验意义，直接报错又会给出看不懂的英文，因此这里做预检与友好提示。
 */
export async function runBuildCheck(ws: Workspace, cmd: string): Promise<{ ok: boolean; message: string }> {
  const command = (cmd || "pnpm check").trim();

  // 预检 1：包管理器是否可用（pnpm/npm 未装时给出明确提示）
  const pm = command.trim().split(/\s+/)[0] || "pnpm";
  const pmFound = await commandExists(pm);
  if (!pmFound) {
    return {
      ok: false,
      message: `构建校验失败：找不到命令「${pm}」。请确认本机已安装 ${pm} 并加入 PATH；或在设置里把构建校验命令改成可用的命令 / 直接取消勾选“发布前运行构建校验”。`,
    };
  }

  // 预检 2：工作区是否装了依赖（node_modules/.bin 不存在时，astro 这类脚本必然 “不是内部或外部命令”）
  const binDir = path.join(ws.root, "node_modules", ".bin");
  if (!fs.existsSync(binDir)) {
    return {
      ok: false,
      message: `构建校验失败：工作区还没有安装依赖（找不到 node_modules）。请先在博客目录执行 pnpm install，再回来发布；或取消勾选“发布前运行构建校验”。`,
    };
  }

  const r = await exec(command, [], ws.root, { shell: true });
  const out = r.out;
  const err = r.err;
  if (r.ok) {
    return { ok: true, message: `构建校验通过：${command}${out ? "\n" + out.trim().slice(-600) : ""}` };
  }
  const raw = (err || out || "命令未成功退出").trim();
  // 把 cmd 的典型英文报错翻译成可操作提示
  if (/不是内部或外部命令|not recognized|ENOENT|command not found/i.test(raw)) {
    return {
      ok: false,
      message: `构建校验失败：命令「${command}」所需的程序找不到。常见原因是工作区依赖没装全，请在博客目录执行 pnpm install 后重试；或取消勾选“发布前运行构建校验”。\n\n原始错误：${raw.slice(-400)}`,
    };
  }
  return {
    ok: false,
    message: `构建校验失败：${command}\n${raw.slice(-1500)}`,
  };
}

/** 在 Windows 用 where、其它平台用 which 判断命令是否可用 */
function commandExists(cmd: string): Promise<boolean> {
  const finder = process.platform === "win32" ? "where" : "which";
  return exec(finder, [cmd], process.cwd(), { shell: true, timeoutMs: 10000 }).then((r) => r.ok);
}

/** 执行发布前钩子，{relpath} 替换为勾选文件路径（逐文件执行） */
async function runHooks(
  ws: Workspace,
  hooks: string[],
  paths: string[],
  onProgress?: ProgressFn,
): Promise<{ ok: boolean; message: string }> {
  for (const hook of hooks) {
    const h = hook.trim();
    if (!h) continue;
    const commands = h.includes("{relpath}")
      ? paths.map((p) => h.replaceAll("{relpath}", `"${p}"`))
      : [h];
    for (const command of commands) {
      onProgress?.(`执行发布前钩子：${command.slice(0, 60)}`);
      const r = await exec(command, [], ws.root, { shell: true });
      if (!r.ok) {
        return {
          ok: false,
          message: `发布前钩子失败：${command}\n${(r.err || r.out).trim().slice(-1000)}`,
        };
      }
    }
  }
  return { ok: true, message: "" };
}

/** 各分类正在被多少篇文章使用，删分类前给提示用 */
export function countCategoryUsage(ws: Workspace): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of listPosts(ws)) {
    const key = p.category || "";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

/** 只提交勾选文件。paths 每个都必须在仓库内，否则整批拒绝。全程异步、实时回报进度。 */
export async function publish(
  ws: Workspace,
  paths: string[],
  message: string,
  opts: PublishOptions = {},
): Promise<{ ok: boolean; message: string }> {
  const progress = opts.onProgress ?? (() => {});
  if (!paths.length) return { ok: false, message: "没有勾选任何文件" };
  for (const p of paths) {
    if (!ensureInside(ws.root, pathResolve(ws, p))) {
      return { ok: false, message: `路径越界：${p}` };
    }
  }

  // 校验与钩子都在 add 之前，失败绝不进入 git 流程
  if (opts.runCheck) {
    progress("运行构建校验 pnpm check…");
    const chk = await runBuildCheck(ws, opts.checkCmd || "pnpm check");
    if (!chk.ok) return chk;
  }
  if (opts.hooks?.length) {
    const hk = await runHooks(ws, opts.hooks, paths, progress);
    if (!hk.ok) return hk;
  }

  progress("暂存勾选的文件…");
  const add = await git(ws, ["add", "--", ...paths]);
  if (!add.ok) return { ok: false, message: `git add 失败：${add.err}` };

  progress("生成提交…");
  const commit = await git(ws, ["commit", "-m", message || "chore: update content"]);
  if (!commit.ok) {
    // commit 失败时撤销暂存，避免留下半成品
    await git(ws, ["reset", "--", ...paths]);
    return { ok: false, message: `git commit 失败：${commit.err}` };
  }

  progress("同步远端（pull --rebase）…");
  const pull = await git(ws, ["pull", "--rebase", "--autostash"]);
  if (!pull.ok) return { ok: false, message: `git pull 失败（未推送）：${pull.err}` };

  progress("推送到 GitHub…");
  const push = await git(ws, ["push"]);
  if (!push.ok) return { ok: false, message: `git push 失败：${push.err}` };

  // 推送成功：真正等待 GitHub Actions 部署完成，而不是只丢一句静态文案
  progress("已推送，等待站点上线…");
  const remote = await git(ws, ["remote", "get-url", "origin"]);
  const info = remote.ok ? repoInfoFromRemote(remote.out) : null;
  if (!info) {
    return { ok: true, message: "已推送，站点即将上线（未识别到 GitHub 远端，无法自动检测上线进度）" };
  }
  const rev = await git(ws, ["rev-parse", "HEAD"]);
  const sha = rev.out.trim();
  if (!sha) {
    return { ok: true, message: "已推送，等待站点上线…（读不到提交号，请稍后刷新查看）" };
  }

  return watchDeploy(info, sha, { onProgress: progress });
}

function pathResolve(ws: Workspace, p: string): string {
  const path = require("node:path") as typeof import("node:path");
  return path.resolve(ws.root, p);
}
