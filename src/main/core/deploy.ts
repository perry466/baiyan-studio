/**
 * 上线等待：push 之后查询 GitHub Actions 的部署状态，直到站点真正上线。
 *
 * 之前「已推送，等待站点上线…」只是一句静态文案，转圈永远不会停（用户反馈）。
 * 现在按 push 的 commit sha 找对应的 workflow run（优先 Deploy），
 * 终点为：部署成功（并探测站点可访问）/ 部署失败（附日志链接）/ 等待超时（附 Actions 链接）。
 *
 * 匿名调用 GitHub API 限 60 次/小时/IP：轮询间隔 15s、上限 6 分钟，最坏 24 次，
 * 正常每次发布只消耗 4~12 次。界面上的秒数由独立的 1 秒定时器刷新，
 * 与 API 轮询解耦——否则计时会 15 秒才跳一次，看着像卡住。
 */
export interface RepoInfo {
  owner: string;
  repo: string;
}

/** 从 git remote URL 解析 GitHub 仓库（支持 https/ssh 两种写法） */
export function parseGitHubRepo(url: string): RepoInfo | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec((url || "").trim());
  if (!m) return null;
  return { owner: m[1], repo: m[2].replace(/\.git$/i, "") };
}

/** GitHub Pages 的站点地址（<owner>.github.io 仓库是根域名，其它是子路径） */
export function siteUrlFor(info: RepoInfo): string {
  if (info.repo.toLowerCase() === `${info.owner}.github.io`.toLowerCase()) {
    return `https://${info.owner}.github.io/`;
  }
  return `https://${info.owner}.github.io/${info.repo}/`;
}

interface RunLite {
  status?: string;
  conclusion?: string | null;
  name?: string;
  path?: string;
  html_url?: string;
}

export interface DeployWaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  onProgress?: (msg: string) => void;
  /** 仅测试注入 */
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface DeployWaitResult {
  ok: boolean;
  message: string;
}

const sleepDefault = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 部署成功后探一下站点是否可访问（最多等 timeoutMs，失败也按部署结果为准） */
async function probeSite(f: typeof fetch, url: string, timeoutMs: number, sleep: (ms: number) => Promise<void>): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await f(url + (url.includes("?") ? "&" : "?") + "_=" + Date.now(), {
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) return true;
    } catch {
      /* 网络暂时不可达，继续等 */
    }
    await sleep(3_000);
  }
  return false;
}

/** 轮询 GitHub Actions：等这次 push 的部署跑完 */
export async function watchDeploy(
  info: RepoInfo,
  sha: string,
  opts: DeployWaitOptions = {},
): Promise<DeployWaitResult> {
  const timeoutMs = opts.timeoutMs ?? 6 * 60 * 1000;
  const intervalMs = opts.intervalMs ?? 15_000;
  const progress = opts.onProgress ?? (() => {});
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleepImpl ?? sleepDefault;
  const start = Date.now();
  const elapsed = () => Math.max(1, Math.floor((Date.now() - start) / 1000));
  const actionsUrl = `https://github.com/${info.owner}/${info.repo}/actions`;

  // 阶段文案（API 轮询时更新）与秒数（1 秒定时器刷新）解耦：
  // 之前两者绑在一起，秒数只在每 15s 的 API 轮询返回时才变，看着像卡住。
  let phase = "已推送，等待 GitHub 触发部署…";
  let lastSent = "";
  const render = () => {
    const text = `${phase}（${elapsed()} 秒）`;
    if (text !== lastSent) {
      lastSent = text;
      progress(text);
    }
  };
  render();
  const ticker = setInterval(render, 1000);

  try {
    while (Date.now() - start < timeoutMs) {
      let run: RunLite | null = null;
      let apiError = "";

      try {
        const res = await f(
          `https://api.github.com/repos/${encodeURIComponent(info.owner)}/${encodeURIComponent(info.repo)}/actions/runs?head_sha=${encodeURIComponent(sha)}&per_page=20`,
          {
            headers: { Accept: "application/vnd.github+json", "User-Agent": "baiyan-studio" },
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (res.ok) {
          const data = (await res.json()) as { workflow_runs?: RunLite[] };
          const runs = data.workflow_runs ?? [];
          run =
            runs.find((r) => /deploy/i.test(r.name || "") || /deploy\.ya?ml$/i.test(r.path || "")) ||
            runs[0] ||
            null;
        } else {
          apiError = `HTTP ${res.status}`;
        }
      } catch (e) {
        apiError = e instanceof Error ? e.message : String(e);
      }

      if (run) {
        if (run.status === "completed") {
          const conclusion = run.conclusion || "";
          if (conclusion === "success") {
            phase = "部署完成，正在确认站点可访问…";
            render();
            const reachable = await probeSite(f, siteUrlFor(info), 45_000, sleep);
            return {
              ok: true,
              message: `站点已上线（用时 ${elapsed()} 秒）${reachable ? "" : "；本机暂未探测到站点，稍等片刻刷新看看"}`,
            };
          }
          if (conclusion === "failure" || conclusion === "timed_out") {
            return {
              ok: false,
              message: `已推送，但站点部署失败（${elapsed()} 秒）。查看日志：${run.html_url || actionsUrl}`,
            };
          }
          return {
            ok: false,
            message: `已推送，但部署未完成（${conclusion || "未知状态"}，${elapsed()} 秒）。查看：${run.html_url || actionsUrl}`,
          };
        }

        if (run.status === "queued" || run.status === "pending" || run.status === "requested" || run.status === "waiting") {
          phase = "已推送，排队等待 GitHub 构建…";
        } else {
          phase = "GitHub Actions 正在构建部署…";
        }
      } else if (apiError) {
        phase = `已推送，正在等待站点上线…（暂时取不到部署状态：${apiError}）`;
      } else {
        phase = "已推送，等待 GitHub 触发部署…";
      }
      render();

      await sleep(intervalMs);
    }

    return {
      ok: false,
      message: `已推送，但等待上线超时（${Math.round(timeoutMs / 60000)} 分钟）。站点可能仍在部署，前往查看：${actionsUrl}`,
    };
  } finally {
    clearInterval(ticker);
  }
}

/** 读取仓库 origin 并解析为 GitHub 信息（供 gitops 调用） */
export function repoInfoFromRemote(remoteUrl: string): RepoInfo | null {
  return parseGitHubRepo(remoteUrl);
}
