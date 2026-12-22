import test from "node:test";
import assert from "node:assert/strict";
import {
  parseFrontMatter,
  writeFields,
  readField,
} from "../src/main/core/frontmatter";
import { readSiteConfig, writeNav, writeCategories, readSiteInfo, writeSiteInfo } from "../src/main/core/siteconfig";
import { compareVersions } from "../src/main/updates";
import { readSettings, writeSettings, parseRepo, DEFAULT_DIALOG_DIRS } from "../src/main/core/settings";
import { dialogDefaultDir, rememberDialogDir } from "../src/main/core/dialog-dirs";
import { createPost, listPosts } from "../src/main/core/posts";
import { resolveWorkspace } from "../src/main/core/workspace";
import { countCategoryUsage, publish } from "../src/main/core/gitops";
import { parseGitHubRepo, siteUrlFor, watchDeploy } from "../src/main/core/deploy";
import { listSitePages } from "../src/main/core/pages";
import {
  listCustomPages,
  readCustomPage,
  createCustomPage,
  saveCustomPage,
  customPagePath,
  type PageBlock,
} from "../src/main/core/custompages";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("front matter: 打开即保存零字节差异", () => {
  const text = [
    "---",
    "title: \"用内容集合管住二十篇文章\"",
    "# 这是注释",
    "category: tech",
    "",
    "draft: false",
    "---",
    "",
    "正文第一行",
    "正文第二行",
  ].join("\n");
  const fm = parseFrontMatter(text)!;
  assert.equal(writeFields(fm, {}), text);
});

test("front matter: 只改目标字段，注释/空行/引号风格保留", () => {
  const text = [
    "---",
    "title: \"旧标题\"",
    "# 注释要留",
    "category: tech",
    "",
    "draft: false",
    "---",
    "正文",
  ].join("\n");
  const fm = parseFrontMatter(text)!;
  const out = writeFields(fm, { title: "新标题" });
  assert.ok(out.includes('title: "新标题"'));
  assert.ok(out.includes("# 注释要留"));
  assert.ok(out.includes("category: tech"));
  assert.ok(out.includes("\n\ndraft: false"));
  assert.ok(out.includes("\n正文"));
});

test("front matter: CRLF 保留", () => {
  const text = "---\r\ntitle: \"A\"\r\ncategory: tech\r\n---\r\n正文\r\n";
  const fm = parseFrontMatter(text)!;
  const out = writeFields(fm, { title: "B" });
  assert.ok(out.includes('title: "B"'));
  assert.ok(out.includes("\r\n"));
  assert.ok(!out.includes("\n正文\n"));
});

test("front matter: 行内注释保留", () => {
  const text = '---\ntitle: "A" # 标题注释\ncategory: tech\n---\n正文';
  const fm = parseFrontMatter(text)!;
  assert.equal(readField(fm, "title"), "A");
  const out = writeFields(fm, { title: "B" });
  assert.ok(out.includes('title: "B" # 标题注释'));
});

test("front matter: 新增字段插到 fm 末尾", () => {
  const text = "---\ntitle: \"A\"\n---\n正文";
  const fm = parseFrontMatter(text)!;
  const out = writeFields(fm, { pinned: true });
  assert.ok(out.includes("pinned: true"));
  assert.ok(out.indexOf("pinned: true") < out.indexOf("---\n正文"));
});

test("site.config: 解析真实 nav 与 categories", () => {
  const text = `export const site = {
  nav: [
    { label: "文章", labelEn: "Posts", href: "/posts/" },
    { label: "分类", labelEn: "Categories", href: "/categories/", dropdown: "categories" },
  ],
  categories: [
    { slug: "tech", label: "技术", labelEn: "Tech", description: "实现细节。" },
  ],
};`;
  const cfg = readSiteConfig(text);
  assert.equal(cfg.nav.length, 2);
  assert.equal(cfg.nav[0].label, "文章");
  assert.equal(cfg.nav[1].dropdown, "categories");
  assert.equal(cfg.categories[0].slug, "tech");
});

test("site.config: 写回只替换 nav 块，categories 与注释不动", () => {
  const text = `export const site = {
  // 顶部注释
  nav: [
    { label: "文章", labelEn: "Posts", href: "/posts/" },
  ],
  categories: [
    { slug: "tech", label: "技术", labelEn: "Tech" },
  ],
  name: "留白",
};`;
  const cfg = readSiteConfig(text);
  const out = writeNav(text, [
    ...cfg.nav,
    { label: "新菜单", labelEn: "New", href: "/new/" },
  ]);
  assert.ok(out.includes('"新菜单"'));
  assert.ok(out.includes("// 顶部注释"));
  assert.ok(out.includes('slug: "tech"'));
  assert.ok(out.includes('name: "留白"'));
  const reread = readSiteConfig(out);
  assert.equal(reread.nav.length, 2);
});

test("版本比较：语义化而非字符串", () => {
  assert.ok(compareVersions("v0.10.0", "v0.9.0") > 0);
  assert.ok(compareVersions("0.9.0", "0.10.0") < 0);
  assert.equal(compareVersions("v1.2.3", "1.2.3"), 0);
  assert.ok(compareVersions("1.3.0", "1.2.9") > 0);
  assert.ok(compareVersions("2.0.0", "1.99.99") > 0);
});

/** 造一个最小临时仓库，返回 { root, ws, cleanup } */
function tmpWorkspace(configText: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-test-"));
  fs.mkdirSync(path.join(root, "src", "content", "posts"), { recursive: true });
  fs.mkdirSync(path.join(root, "src", "content", "whispers"), { recursive: true });
  fs.mkdirSync(path.join(root, "src", "content", "pages"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "site.config.ts"), configText, "utf-8");
  return { root, ws: resolveWorkspace(root), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const REAL_STYLE_CONFIG = `export const site = {
  nav: [
    { label: "文章", labelEn: "Posts", href: "/posts/" },
  ],
  /**
   * 分类表：栏目（单选、封闭集合）。
   */
  categories: [
    {
      slug: "tech",
      label: "技术",
      labelEn: "Tech",
      description: "实现细节、工具链与踩过的坑。",
    },
    {
      slug: "essay",
      label: "随笔",
      labelEn: "Essay",
      description: "想法、阅读与摘记。",
    },
  ] as CategoryItem[],
  categoryDefault: "uncategorized",
};
`;

test("site.config: categories 多行风格写回零字节差异", () => {
  const cfg = readSiteConfig(REAL_STYLE_CONFIG);
  assert.equal(cfg.categories.length, 2);
  assert.equal(cfg.categories[0].description, "实现细节、工具链与踩过的坑。");
  assert.equal(writeCategories(REAL_STYLE_CONFIG, cfg.categories), REAL_STYLE_CONFIG);
  assert.equal(writeNav(REAL_STYLE_CONFIG, cfg.nav), REAL_STYLE_CONFIG);
});

test("site.config: 改分类不动 nav / 注释 / 其它字段", () => {
  const cfg = readSiteConfig(REAL_STYLE_CONFIG);
  const next = [...cfg.categories, { slug: "notes", label: "笔记", labelEn: "Notes", description: "" }];
  const out = writeCategories(REAL_STYLE_CONFIG, next);
  assert.ok(out.includes('slug: "notes"'));
  assert.ok(out.includes('{ label: "文章", labelEn: "Posts", href: "/posts/" }'));
  assert.ok(out.includes("分类表：栏目（单选、封闭集合）"));
  assert.ok(out.includes('categoryDefault: "uncategorized"'));
  assert.equal(readSiteConfig(out).categories.length, 3);
});

test("site.config: 站点信息读写——零字节差异、只改目标字段、注释/顺序保留", () => {
  const text = `export const site = {
  // 站点名注释
  name: "留白",
  nameEn: "Whitespace",
  description: "技术、项目与长期记录",
  author: "林一",
  startYear: 2026,
  nav: [
    { label: "文章", labelEn: "Posts", href: "/posts/" },
  ],
  hero: {
    lines: [
      "第一句。",
      "第二句。",
    ],
    bio: "个人简介原文。",
  },
  icp: "",
  copyright: "CC BY-NC-SA 4.0",
};`;
  const info = readSiteInfo(text);
  assert.equal(info.name, "留白");
  assert.equal(info.author, "林一");
  assert.equal(info.startYear, 2026);
  assert.equal(info.bio, "个人简介原文。");
  assert.deepEqual(info.lines, ["第一句。", "第二句。"]);
  assert.equal(info.copyright, "CC BY-NC-SA 4.0");
  // 不改任何字段：零字节差异
  assert.equal(writeSiteInfo(text, {}), text);
  // 只改 bio：其它字段、注释、nav 块、lines 全部原样
  const out = writeSiteInfo(text, { bio: "新简介。" });
  assert.ok(out.includes('bio: "新简介。"'));
  assert.ok(out.includes("// 站点名注释"));
  assert.ok(out.includes('name: "留白"'));
  assert.ok(out.includes('{ label: "文章", labelEn: "Posts", href: "/posts/" }'));
  assert.ok(out.includes('"第一句。"'));
  assert.equal(readSiteInfo(out).bio, "新简介。");
  // 改 lines：数组块整体替换，缩进保持 4 空格
  const out2 = writeSiteInfo(text, { lines: ["一句。"] });
  assert.ok(out2.includes('      "一句。",'));
  assert.deepEqual(readSiteInfo(out2).lines, ["一句。"]);
});

test("settings: 局部更新与持久化、非法 repo 解析", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-settings-"));
  try {
    assert.equal(readSettings(dir).autoCheckUpdate, true);
    writeSettings(dir, { root: "D:/blog", updateRepo: "perry466/liubai" });
    const s = readSettings(dir);
    assert.equal(s.root, "D:/blog");
    assert.equal(s.updateRepo, "perry466/liubai");
    assert.equal(s.buildCheckCmd, "pnpm check"); // 未覆盖的字段保留默认
    writeSettings(dir, { skipVersion: "0.2.0" });
    assert.equal(readSettings(dir).updateRepo, "perry466/liubai"); // 局部更新不丢字段
    assert.deepEqual(parseRepo(" perry466/liubai "), { owner: "perry466", repo: "liubai" });
    assert.equal(parseRepo("not-a-repo"), null);
    assert.equal(parseRepo("a/b/c"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("posts: 新建文章符合 schema 且可被列表读到", () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    const rel = createPost(t.ws, { title: "测试新文章", category: "tech" });
    assert.match(rel, /^src\/content\/posts\/tech\/post-\d{8}-\d{6}\.md$/);
    const text = fs.readFileSync(path.join(t.root, rel), "utf-8");
    assert.ok(text.startsWith("---\n"));
    assert.ok(text.includes('title: "测试新文章"'));
    // description 必填且 ≥20 字符
    const desc = /description: "([^"]*)"/.exec(text)?.[1] || "";
    assert.ok(desc.length >= 20);
    assert.ok(text.includes('category: "tech"'));
    assert.ok(listPosts(t.ws).some((p) => p.path === rel && p.title === "测试新文章"));
  } finally {
    t.cleanup();
  }
});

test("posts: 无效分类回退到第一个合法 slug", () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    const rel = createPost(t.ws, { title: "回退测试", category: "不存在的分类" });
    const text = fs.readFileSync(path.join(t.root, rel), "utf-8");
    assert.ok(text.includes('category: "tech"'));
  } finally {
    t.cleanup();
  }
});

test("gitops: 分类使用计数与发布越界拒绝", async () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    createPost(t.ws, { title: "一篇", category: "tech" });
    createPost(t.ws, { title: "二篇", category: "tech" });
    createPost(t.ws, { title: "三篇", category: "essay" });
    const usage = countCategoryUsage(t.ws);
    assert.equal(usage.tech, 2);
    assert.equal(usage.essay, 1);
    // 越界路径在触碰 git 之前就被拒绝（publish 现在是异步）
    const r = await publish(t.ws, ["../../outside.md"], "msg");
    assert.equal(r.ok, false);
    assert.match(r.message, /路径越界/);
  } finally {
    t.cleanup();
  }
});

test("上线检测: 解析 GitHub 远端与站点地址", () => {
  assert.deepEqual(parseGitHubRepo("https://github.com/perry466/perry466.github.io.git"), {
    owner: "perry466",
    repo: "perry466.github.io",
  });
  assert.deepEqual(parseGitHubRepo("git@github.com:perry466/blog.git"), { owner: "perry466", repo: "blog" });
  assert.equal(parseGitHubRepo("https://gitlab.com/a/b"), null);
  assert.equal(siteUrlFor({ owner: "perry466", repo: "perry466.github.io" }), "https://perry466.github.io/");
  assert.equal(siteUrlFor({ owner: "perry466", repo: "blog" }), "https://perry466.github.io/blog/");
});

test("上线检测: 部署成功后回报上线并停止轮询", async () => {
  let apiCalls = 0;
  const fakeFetch = (async (input: any) => {
    const url = String(input);
    if (url.includes("/actions/runs")) {
      apiCalls++;
      return new Response(
        JSON.stringify({
          workflow_runs: [
            {
              name: "Deploy",
              status: "completed",
              conclusion: "success",
              html_url: "https://github.com/x/y/actions/runs/1",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("<html></html>", { status: 200 });
  }) as typeof fetch;
  const r = await watchDeploy({ owner: "x", repo: "y" }, "abc123", {
    fetchImpl: fakeFetch,
    intervalMs: 1,
    timeoutMs: 5000,
  });
  assert.equal(r.ok, true);
  assert.match(r.message, /站点已上线/);
  assert.equal(apiCalls, 1);
});

test("上线检测: 秒数每秒刷新，不等 API 轮询", async () => {
  // 验证用户反馈的问题：之前秒数只在 API 轮询（15s）返回时才变，
  // 现在由独立定时器每秒递增。注入压缩后的 sleep，让真实 2.6 秒内定时器 tick 两次。
  const inProgress = new Response(
    JSON.stringify({ workflow_runs: [{ name: "Deploy", status: "in_progress", conclusion: null }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
  const fakeFetch = (async () => inProgress) as typeof fetch;
  const fastSleep = async (ms: number) => {
    await new Promise<void>((r) => setTimeout(r, Math.min(ms, 20)));
  };
  const seen: string[] = [];
  const r = await watchDeploy(
    { owner: "x", repo: "y" },
    "abc123",
    {
      fetchImpl: fakeFetch,
      sleepImpl: fastSleep,
      intervalMs: 40, // API 每 ~20ms 查一次（被 compress 到 20ms）
      timeoutMs: 2_600,
      onProgress: (m) => seen.push(m),
    },
  );
  assert.equal(r.ok, false); // 超时
  assert.match(r.message, /等待上线超时/);
  // 去重后的秒数应跨至少 2 个不同值且递增，证明秒数独立于 API 在走
  const secs = [...new Set(seen.map((m) => Number(/（(\d+) 秒）/.exec(m)?.[1] || 0)).filter((n) => n > 0))];
  assert.ok(secs.length >= 2, `秒数应跨至少 2 个值，实际 ${JSON.stringify(secs)} from ${JSON.stringify(seen)}`);
  assert.ok(secs[secs.length - 1] > secs[0], `秒数应递增: ${secs.join(",")}`);
});

test("上线检测: 部署失败附 Actions 日志链接", async () => {
  const fakeFetch = (async () =>
    new Response(
      JSON.stringify({
        workflow_runs: [
          {
            name: "Deploy",
            status: "completed",
            conclusion: "failure",
            html_url: "https://github.com/x/y/actions/runs/9",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as typeof fetch;
  const r = await watchDeploy({ owner: "x", repo: "y" }, "abc123", {
    fetchImpl: fakeFetch,
    intervalMs: 1,
    timeoutMs: 5000,
  });
  assert.equal(r.ok, false);
  assert.match(r.message, /部署失败/);
  assert.match(r.message, /actions\/runs\/9/);
});

test("站点页面: 扫描路由、动态段收敛、排除404、名字跟随nav", () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    const pagesDir = path.join(t.root, "src", "pages");
    fs.mkdirSync(path.join(pagesDir, "posts"), { recursive: true });
    fs.mkdirSync(path.join(pagesDir, "categories"), { recursive: true });
    fs.writeFileSync(path.join(pagesDir, "index.astro"), "", "utf-8");
    fs.writeFileSync(path.join(pagesDir, "about.astro"), "", "utf-8");
    fs.writeFileSync(path.join(pagesDir, "404.astro"), "", "utf-8");
    fs.writeFileSync(path.join(pagesDir, "rss.xml.ts"), "", "utf-8");
    fs.writeFileSync(path.join(pagesDir, "posts", "[...slug].astro"), "", "utf-8");
    fs.writeFileSync(path.join(pagesDir, "categories", "index.astro"), "", "utf-8");
    const pages = listSitePages(t.ws);
    const hrefs = pages.map((p) => p.href).sort();
    assert.deepEqual(hrefs, ["/", "/about/", "/categories/", "/posts/"]);
    // 动态段 [...slug] 收敛成 /posts/；404 与 rss 被排除
    assert.ok(!hrefs.includes("/posts/[...slug]/"));
    // nav 里 /posts/ 叫「文章」，名字跟随 nav
    const posts = pages.find((p) => p.href === "/posts/")!;
    assert.equal(posts.label, "文章");
  } finally {
    t.cleanup();
  }
});

test("自定义页面: 四种类型新建、列表、读取、路径越界", () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    for (const type of ["about", "gallery", "text", "posts"] as const) {
      const rel = createCustomPage(t.ws, { title: `页面-${type}`, type, slug: `page-${type}` });
      assert.equal(rel, `src/content/pages/page-${type}.json`);
      const data = JSON.parse(fs.readFileSync(path.join(t.root, rel), "utf-8"));
      assert.equal(data.type, type);
      assert.equal(data.title, `页面-${type}`);
      // 新建只给空骨架：不写占位简介/占位正文，避免占位句子被当成真实内容发布出去
      assert.equal(data.description, "");
      assert.equal(data.tagline, undefined);
      assert.equal(data.body ?? "", "");
    }
    const pages = listCustomPages(t.ws);
    assert.equal(pages.length, 4);
    assert.deepEqual(pages.map((p) => p.type), ["about", "gallery", "posts", "text"]);
    const gallery = pages.find((p) => p.type === "gallery")!;
    assert.equal(gallery.href, "/p/page-gallery/");
    const detail = readCustomPage(t.ws, gallery.path);
    assert.equal(detail.type, "gallery");
    assert.ok(Array.isArray(detail.data.groups));
    // 非法 slug / 重名 slug 拒绝
    assert.throws(
      () => createCustomPage(t.ws, { title: "坏slug", type: "text", slug: "Bad_Slug" }),
      /slug|网址片段/,
    );
    assert.throws(
      () => createCustomPage(t.ws, { title: "重名", type: "text", slug: "page-text" }),
      /已存在/,
    );
    // 越界路径在触碰文件前就被拒绝
    assert.throws(() => customPagePath(t.ws, "../../outside.json"), /越界/);
  } finally {
    t.cleanup();
  }
});

test("自定义页面: 组件块与内置路由 href", () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    const rel = createCustomPage(t.ws, { title: "关于", type: "about", slug: "about" });
    const blocks: PageBlock[] = [
      { type: "paragraph", text: "第一段。" },
      { type: "heading", text: "现在在做" },
      { type: "list", items: ["第一项", "第二项"] },
      { type: "table", headers: ["方向", "内容"], rows: [["排版", "行高"]] },
    ];
    saveCustomPage(t.ws, rel, { type: "about", title: "关于", blocks, href: "/about/" });
    const detail = readCustomPage(t.ws, rel);
    assert.equal(detail.href, "/about/");
    assert.deepEqual(detail.data.blocks, blocks);
    assert.equal(detail.data.href, "/about/");
    // 菜单选项里认得 /about/，不会重复出现 /p/about/
    const opts = listSitePages(t.ws);
    assert.ok(opts.some((p) => p.href === "/about/"));
    assert.ok(!opts.some((p) => p.href === "/p/about/"));
    // 表单改不了 href，保存后仍保留
    saveCustomPage(t.ws, rel, { type: "about", title: "关于", blocks: [{ type: "paragraph", text: "新内容" }] });
    assert.equal(readCustomPage(t.ws, rel).data.href, "/about/");
    // 非法组件块拒绝
    assert.throws(
      () => saveCustomPage(t.ws, rel, { type: "about", title: "关于", blocks: [{ type: "unknown" }] as any }),
      /组件类型/,
    );
    assert.throws(
      () => saveCustomPage(t.ws, rel, { type: "about", title: "关于", href: "/evil.com/" }),
      /网址格式/,
    );
  } finally {
    t.cleanup();
  }
});

test("自定义页面: 结构化保存、分类校验、草稿不进菜单选项", () => {
  const t = tmpWorkspace(REAL_STYLE_CONFIG);
  try {
    // 关于页：填名字/简介/联系方式，保存后 JSON 原样带回
    const rel = createCustomPage(t.ws, { title: "关于我", type: "about", slug: "about" });
    readCustomPage(t.ws, rel);
    saveCustomPage(t.ws, rel, {
      type: "about",
      title: "关于我",
      description: "一段自述",
      name: "示例作者",
      body: "第一段。\n\n第二段。",
      avatar: "/images/me.webp",
      contacts: [{ label: "邮箱", value: "hello@example.com" }],
    });
    let data = readCustomPage(t.ws, rel).data;
    assert.equal(data.name, "示例作者");
    assert.equal(data.description, "一段自述");
    assert.equal(data.body, "第一段。\n\n第二段。");
    assert.equal(data.avatar, "/images/me.webp");
    assert.equal(data.contacts![0].label, "邮箱");
    assert.equal(data.slug, "about"); // slug 由文件名决定，表单改不了

    // 相册：分组 + 照片名字，保存后结构完整
    const grel = createCustomPage(t.ws, { title: "相册", type: "gallery", slug: "photos" });
    saveCustomPage(t.ws, grel, {
      type: "gallery",
      title: "相册",
      groups: [
        { name: "海边", photos: [{ name: "日落", src: "/images/a.webp" }] },
        { name: "山间", photos: [] },
      ],
    });
    const gdata = readCustomPage(t.ws, grel).data;
    assert.equal(gdata.groups![0].photos[0].name, "日落");
    assert.equal(gdata.groups![1].name, "山间");
    // 缺图的照片要拒绝
    assert.throws(
      () => saveCustomPage(t.ws, grel, { type: "gallery", title: "相册", groups: [{ name: "坏组", photos: [{ name: "无图", src: "" }] }] }),
      /缺少图片/,
    );

    // 文章列表：分类必须是站点已有的，否则构建期 zod 失败
    const prel = createCustomPage(t.ws, { title: "文章", type: "posts", slug: "arts" });
    assert.throws(
      () => saveCustomPage(t.ws, prel, { type: "posts", title: "文章", category: "不存在" }),
      /分类/,
    );
    saveCustomPage(t.ws, prel, { type: "posts", title: "文章", category: "tech" });

    // 草稿不进菜单页面选项
    saveCustomPage(t.ws, prel, { type: "posts", title: "文章", category: "tech", draft: true });
    const pages = listSitePages(t.ws);
    assert.ok(pages.some((p) => p.href === "/p/about/" && p.label === "关于我"));
    assert.ok(!pages.some((p) => p.href === "/p/arts/")); // 草稿被排除
  } finally {
    t.cleanup();
  }
});

test("文件对话框：按场景记住上次目录，互不影响且不修改原对象", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "baiyan-dlg-"));
  try {
    const repoDir = path.join(base, "repo");
    const picDir = path.join(base, "pics");
    fs.mkdirSync(repoDir);
    fs.mkdirSync(picDir);
    const dirs = { ...DEFAULT_DIALOG_DIRS };
    const first = rememberDialogDir(dirs, "workspace", repoDir)!;
    assert.equal(first.workspace, repoDir);
    assert.equal(dirs.workspace, "");
    const second = rememberDialogDir(first, "importImages", picDir)!;
    assert.equal(second.workspace, repoDir);
    assert.equal(second.importImages, picDir);
    assert.equal(second.importImage, "");
    assert.equal(dialogDefaultDir(second, "workspace", picDir), repoDir);
    assert.equal(dialogDefaultDir(second, "importImage", repoDir), repoDir);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("文件对话框：目录失效回退到 fallback，均无效返回 undefined", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "baiyan-dlg2-"));
  try {
    const valid = path.join(base, "valid");
    const gone = path.join(base, "gone");
    fs.mkdirSync(valid);
    const dirs = { ...DEFAULT_DIALOG_DIRS, workspace: gone };
    assert.equal(dialogDefaultDir(dirs, "workspace", valid), valid);
    assert.equal(dialogDefaultDir(dirs, "importImage", gone), undefined);
    assert.equal(rememberDialogDir(dirs, "workspace", gone), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("设置兼容：旧 settings.json 缺 dialogDirs 时补默认值且可持久化", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "baiyan-set-"));
  try {
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ root: "" }), "utf-8");
    assert.deepEqual(readSettings(dir).dialogDirs, DEFAULT_DIALOG_DIRS);
    writeSettings(dir, { dialogDirs: { ...DEFAULT_DIALOG_DIRS, importImage: dir } });
    assert.equal(readSettings(dir).dialogDirs.importImage, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
