/* ===== 留白 · 后台管理：真实数据驱动（经 window.studio 安全桥） ===== */
const $ = (id) => document.getElementById(id);
const S = {
  root: null, posts: [], whispers: [], cur: null, dirty: false, config: null,
  changes: [], settings: null, version: "", usage: {}, updateVersion: "",
};

/** 侧栏计数：全部跟随真实数据，增删改后即时刷新（不再硬编码） */
function renderNavCounts() {
  const set = (id, n) => { const el = $(id); if (el) el.textContent = String(n ?? 0); };
  set("navCountPosts", S.posts.length);
  set("navCountWhispers", S.whispers.length);
  set("navCountCats", (S.config && S.config.categories || []).length);
  set("navCountMenu", (S.config && S.config.nav || []).length);
  set("navCountPublish", S.changes.length);
}

function toast(msg, ms = 2400) {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("on"), ms);
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

/* ---- 自写模态框：替代系统原生 confirm / prompt ---- */
const modal = {
  resolve: null,
  /** 打开模态框；返回 Promise<boolean>（confirm）或 Promise<string|null>（prompt） */
  open({ title, body, input, value, hint, danger, okText, cancelText }) {
    return new Promise((resolve) => {
      modal.resolve = resolve;
      $("modalTitle").textContent = title || "提示";
      $("modalBody").textContent = body || "";
      $("modalHint").textContent = hint || "";
      const field = $("modalField");
      if (input) {
        field.style.display = "block";
        $("modalFieldLabel").textContent = input;
        $("modalInput").value = value ?? "";
        $("modalInput").placeholder = input;
      } else {
        field.style.display = "none";
      }
      $("modalIco").classList.toggle("danger", !!danger);
      $("modalIco").innerHTML = danger
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5m0 3h.01"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/></svg>';
      $("modalOk").textContent = okText || (danger ? "确定删除" : "确定");
      $("modalCancel").textContent = cancelText || "取消";
      $("modalMask").classList.add("on");
      setTimeout(() => { if (input) { $("modalInput").focus(); $("modalInput").select(); } }, 60);
    });
  },
  close(result) {
    const mask = $("modalMask");
    if (!mask.classList.contains("on")) return;
    mask.classList.remove("on");
    const r = modal.resolve;
    modal.resolve = null;
    if (r) r(result);
  },
};
function uiConfirm(title, body, opts = {}) {
  return modal.open({ title, body, danger: opts.danger, okText: opts.okText, cancelText: opts.cancelText, hint: opts.hint });
}
function uiPrompt(title, label, value = "", opts = {}) {
  return modal.open({ title, input: label, value, hint: opts.hint, okText: opts.okText, body: opts.body || "" });
}

/* ---- 自写下拉：给 .select 容器绑定选项，value 变化时回调 ---- */
function bindSelect(id, options, current, onChange) {
  const root = $(id);
  if (!root) return;
  const trigger = root.querySelector(".select__trigger");
  const valueEl = trigger.querySelector(".select__value");
  const menu = root.querySelector(".select__menu");
  let opts = options;
  let selected = current;
  const render = () => {
    menu.innerHTML = opts.map((o) => `
      <div class="select__opt ${o.value === selected ? "on" : ""}" data-val="${escapeHtml(o.value)}">${escapeHtml(o.label)}<span class="tick">✓</span></div>`).join("");
    const cur = opts.find((o) => o.value === selected);
    valueEl.textContent = cur ? cur.label : (opts[0]?.label || "请选择");
    valueEl.classList.toggle("placeholder", !cur && !opts.length);
  };
  const close = () => { root.classList.remove("open"); document.removeEventListener("click", outside, true); };
  const outside = (e) => { if (!root.contains(e.target)) close(); };
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (root.classList.contains("open")) { close(); return; }
    // 关闭其它已展开的下拉
    document.querySelectorAll(".select.open").forEach((x) => x.classList.remove("open"));
    root.classList.add("open");
    setTimeout(() => document.addEventListener("click", outside, true), 0);
  });
  menu.addEventListener("click", (e) => {
    const opt = e.target.closest(".select__opt");
    if (!opt) return;
    selected = opt.dataset.val;
    render(); close();
    if (onChange) onChange(selected);
  });
  render();
  root._setValue = (v) => { selected = v; render(); };
  root._getValue = () => selected;
  root._setOptions = (next, cur) => { opts = next; if (cur !== undefined) selected = cur; render(); };
}

/* ---- 极简 Markdown 预览（与博客排版近似） ---- */
function renderPreview() {
  const src = $("mdInput")?.value || "";
  const title = $("titleInput")?.value || "";
  let html = `<h1>${escapeHtml(title)}</h1>`;
  const lines = src.split("\n");
  let i = 0, listOpen = false;
  const inline = (s) => escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const code = [];
      let i2 = i + 1;
      while (i2 < lines.length && !lines[i2].startsWith("```")) code.push(lines[i2++]);
      html += `<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`;
      i = i2 + 1;
      continue;
    }
    if (l.startsWith("## ")) { if (listOpen) { html += "</ul>"; listOpen = false; } html += `<h2>${inline(l.slice(3))}</h2>`; i++; continue; }
    if (l.startsWith("> ")) { if (listOpen) { html += "</ul>"; listOpen = false; } html += `<blockquote>${inline(l.slice(2))}</blockquote>`; i++; continue; }
    if (l.startsWith("- ")) { if (!listOpen) { html += "<ul>"; listOpen = true; } html += `<li>${inline(l.slice(2))}</li>`; i++; continue; }
    if (!l.trim()) { if (listOpen) { html += "</ul>"; listOpen = false; } i++; continue; }
    if (listOpen) { html += "</ul>"; listOpen = false; }
    html += `<p>${inline(l)}</p>`;
    i++;
  }
  if (listOpen) html += "</ul>";
  if ($("preview")) $("preview").innerHTML = html;
}

/* ---- 设置 ---- */
function fillSettingsForm() {
  const s = S.settings || {};
  $("rootInput").value = S.root || s.root || "";
  $("buildCheckInput").value = s.buildCheckCmd ?? "pnpm check";
  $("previewCmdInput").value = s.previewCmd ?? "pnpm dev";
  $("hooksInput").value = (s.prePublishHooks || []).join("\n");
  $("autoCheckInput").checked = s.autoCheckUpdate !== false;
  if ($("closeToTrayInput")) $("closeToTrayInput").checked = s.closeToTray !== false;
  $("updateRepoInput").value = s.updateRepo || "";
  $("appVersion").value = "v" + (S.version || "1.0.3");
  $("appVersionBadge").textContent = "当前 v" + (S.version || "1.0.3");
  updateSourceSub();
}

function updateSourceSub() {
  const repo = $("updateRepoInput").value.trim();
  $("updateSourceSub").textContent = repo
    ? `升级源：GitHub Releases · ${repo}`
    : "升级源：GitHub Releases（未配置，填 owner/repo 后启用）";
}

async function saveSettings() {
  const patch = {
    autoCheckUpdate: $("autoCheckInput").checked,
    closeToTray: $("closeToTrayInput") ? $("closeToTrayInput").checked : true,
    updateRepo: $("updateRepoInput").value.trim(),
    buildCheckCmd: $("buildCheckInput").value.trim() || "pnpm check",
    previewCmd: $("previewCmdInput").value.trim() || "pnpm dev",
    prePublishHooks: $("hooksInput").value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
  };
  try {
    S.settings = await window.studio.settings.set(patch);
    updateSourceSub();
    toast("设置已保存到本机");
  } catch (e) { toast("保存设置失败：" + e.message, 5000); }
}

/* ---- 工作区 ---- */
async function pickRoot() {
  try {
    const picked = await window.studio.workspace.pick();
    if (!picked) return;
    const v = await window.studio.workspace.validate(picked);
    if (!v.ok) { toast(v.error || "目录不合法", 5000); return; }
    await window.studio.workspace.set(picked);
    S.root = picked;
    $("rootInput").value = picked;
    toast("仓库已连接，正在载入…");
    await loadAll();
  } catch (e) { toast("选择目录失败：" + e.message, 5000); }
}

async function boot() {
  try {
    const [settings, version, root] = await Promise.all([
      window.studio.settings.get().catch(() => null),
      window.studio.version().catch(() => "1.0.3"),
      window.studio.workspace.get().catch(() => null),
    ]);
    S.settings = settings || {};
    S.version = version;
    S.root = root || S.settings.root || null;
    fillSettingsForm();
    if (S.root) {
      try { await loadAll(); } catch (e) { toast("载入失败：" + e.message, 5000); }
    } else {
      toast("请先在「设置」里选择博客仓库目录", 5000);
    }
  } catch (e) { toast("初始化失败：" + e.message, 5000); }
}

async function loadAll() {
  await Promise.all([loadPosts(), loadConfig(), loadWhispers(), loadStatus(), loadUsage()]);
}

async function loadPosts() {
  S.posts = await window.studio.posts.list();
  renderList();
  fillCategories();
  renderNavCounts();
}

async function loadConfig() {
  S.config = await window.studio.config.read();
  renderMenu();
  renderCats();
  fillCategories();
  renderNavCounts();
}

async function loadWhispers() {
  S.whispers = await window.studio.whispers.list();
  renderWhispers(S.whispers);
  renderNavCounts();
}

async function loadUsage() {
  try { S.usage = await window.studio.config.categoryUsage(); renderCats(); }
  catch { /* 统计失败不影响主流程 */ }
}

async function loadStatus() {
  try {
    S.changes = await window.studio.git.status();
    renderChanges();
    renderNavCounts();
  } catch (e) {
    $("changeList").innerHTML = `<div style="color:var(--color-muted);font-size:var(--text-sm)">读取 git 状态失败：${escapeHtml(e.message)}</div>`;
  }
}

/* ---- 文章列表与编辑 ---- */
function renderList() {
  const el = $("postList");
  if (!el) return;
  el.innerHTML = S.posts.map((p) => `
    <button class="post-card ${S.cur === p.path ? "active" : ""}" data-path="${escapeHtml(p.path)}">
      <div class="post-card__top">
        <span class="cat-chip" data-cat="${escapeHtml(p.category)}">${escapeHtml(p.category || "未分类")}</span>
        ${p.lang ? `<span style="font-size:10px;color:var(--color-faint)">${escapeHtml(p.lang)}</span>` : ""}
        <span class="dot-status ${p.draft ? "draft" : ""}" style="margin-left:auto"></span>
      </div>
      <div class="post-card__title">${escapeHtml(p.title || "(无标题)")}</div>
      <div class="post-card__meta"><span>${escapeHtml((p.date || "").slice(0, 10))}</span><span>${p.draft ? "草稿" : "已发布"}${p.pinned ? " · 置顶" : ""}</span></div>
    </button>`).join("") || '<div style="padding:16px;color:var(--color-faint);font-size:var(--text-sm)">暂无文章</div>';
}

async function openPost(rel) {
  try {
    const post = await window.studio.posts.read(rel);
    S.cur = rel;
    S.dirty = false;
    $("titleInput").value = post.fields.title || "";
    $("descInput").value = post.fields.description || "";
    $("dateInput").value = post.fields.pubDate || "";
    if ($("langSelect") && $("langSelect")._setValue) $("langSelect")._setValue(post.fields.lang || "zh");
    $("draftInput").checked = post.fields.draft === "true";
    $("pinnedInput").checked = post.fields.pinned === "true";
    const tags = post.fields.tags || "";
    $("tagsInput").value = Array.isArray(tags) ? tags.join(", ") : tags.replace(/^\[|\]$/g, "").replace(/"/g, "");
    $("mdInput").value = post.body || "";
    if ($("categorySelect") && $("categorySelect")._setValue) $("categorySelect")._setValue(post.fields.category || "");
    $("saveStateText").textContent = "已载入 · " + rel.split("/").pop();
    renderList();
    renderPreview();
  } catch (e) { toast("打开失败：" + e.message, 5000); }
}

function clearEditor() {
  S.cur = null; S.dirty = false;
  ["titleInput", "descInput", "dateInput", "tagsInput", "mdInput"].forEach((id) => { $(id).value = ""; });
  $("draftInput").checked = false; $("pinnedInput").checked = false;
  $("saveStateText").textContent = "未打开文章";
  renderList(); renderPreview();
}

function fillCategories() {
  if (!S.config) return;
  const cats = S.config.categories || [];
  const opts = cats.map((c) => ({ value: c.slug, label: `${c.label} · ${c.slug}` }));
  const root = $("categorySelect");
  if (!root) return;
  if (!root._bound) {
    bindSelect("categorySelect", opts, "", () => markDirty());
    root._bound = true;
  } else {
    const cur = root._getValue();
    root._setOptions(opts, cur && cats.some((c) => c.slug === cur) ? cur : "");
  }
}

function markDirty() {
  S.dirty = true;
  $("saveStateText").textContent = "未保存的改动";
}

async function saveCurrent() {
  if (!S.cur) { toast("先打开一篇文章"); return; }
  const changes = {
    title: $("titleInput").value.trim(),
    description: $("descInput").value.trim(),
    category: ($("categorySelect") && $("categorySelect")._getValue()) || "",
    lang: ($("langSelect") && $("langSelect")._getValue()) || "zh",
    pubDate: $("dateInput").value.trim(),
    draft: $("draftInput").checked,
    pinned: $("pinnedInput").checked,
    tags: $("tagsInput").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
  };
  try {
    await window.studio.posts.save(S.cur, changes, $("mdInput").value);
    S.dirty = false;
    $("saveStateText").textContent = "已保存";
    toast("已保存（保真写回）");
    await Promise.all([loadPosts(), loadStatus()]);
  } catch (e) { toast("保存失败：" + e.message, 5000); }
}

async function newPost() {
  const title = await uiPrompt("新建文章", "标题（必填，≤60 字）", "", { hint: "先建骨架，摘要和正文稍后补齐" });
  if (title === null || !title.trim()) return;
  const cats = (S.config && S.config.categories) || [];
  let cat = "";
  if (cats.length) {
    cat = await uiPrompt("新建文章", `分类 slug（可选：${cats.map((c) => c.slug).join(" / ")}）`, cats[0].slug);
    if (cat === null) return;
  }
  const desc = await uiPrompt("新建文章", "摘要（≥20 字，留空则生成占位文案）", "");
  if (desc === null) return;
  try {
    const rel = await window.studio.posts.create({ title: title.trim(), category: cat || "", description: desc });
    await Promise.all([loadPosts(), loadStatus()]);
    await openPost(rel);
    toast("已新建文章，可继续编辑");
  } catch (e) { toast("新建失败：" + e.message, 5000); }
}

async function deleteCurrent() {
  if (!S.cur) { toast("先打开要删除的文章"); return; }
  const ok = await uiConfirm("删除文章", `把「${$("titleInput").value || S.cur}」移到系统回收站？\n（可从回收站恢复）`, { danger: true });
  if (!ok) return;
  try {
    await window.studio.posts.delete(S.cur);
    clearEditor();
    await Promise.all([loadPosts(), loadStatus()]);
    toast("已移入回收站");
  } catch (e) { toast("删除失败：" + e.message, 5000); }
}

async function insertImage() {
  try {
    const url = await window.studio.posts.importImage();
    if (!url) return;
    const ta = $("mdInput");
    const pos = ta.selectionStart ?? ta.value.length;
    const snippet = `![](${url})`;
    ta.value = ta.value.slice(0, pos) + snippet + ta.value.slice(pos);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = pos + snippet.length;
    markDirty(); renderPreview();
    toast("图片已放入 public/images 并插入正文");
  } catch (e) { toast("插图失败：" + e.message, 5000); }
}

/* ---- 分类（可增删改，保真写回 site.config.ts） ---- */
function renderCats() {
  const el = $("catGrid");
  if (!el || !S.config) return;
  const counts = S.usage && Object.keys(S.usage).length ? S.usage : (() => {
    const c = {}; S.posts.forEach((p) => { c[p.category || ""] = (c[p.category || ""] || 0) + 1; }); return c;
  })();
  el.innerHTML = S.config.categories.map((c, i) => `
    <div class="cat-card">
      <div class="cat-card__top"><div class="cat-card__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg></div>
        <span class="cat-card__name">${escapeHtml(c.label)}</span><span class="cat-card__count">${counts[c.slug] || 0} 篇</span></div>
      <p class="cat-card__desc">${escapeHtml(c.description || "")}</p>
      <div class="cat-card__foot"><span>slug: ${escapeHtml(c.slug)}</span>
        <span style="margin-left:auto;display:flex;gap:6px;align-items:center">
          <span style="color:var(--color-accent)">${escapeHtml(c.labelEn)}</span>
          <button class="mini-btn" data-cat-edit="${i}">编辑</button>
          <button class="mini-btn" data-cat-del="${i}">删除</button>
        </span></div>
    </div>`).join("") || '<div style="color:var(--color-faint);font-size:var(--text-sm)">还没有分类</div>';
  renderNavCounts();
}

async function saveCategories() {
  try {
    await window.studio.config.writeCategories(S.config.categories);
    toast("分类已写回 site.config.ts（保真）");
    await Promise.all([loadStatus(), loadUsage()]);
  } catch (e) { toast("写回失败：" + e.message, 5000); }
}

async function editCategory(i) {
  const c = S.config.categories[i];
  const label = await uiPrompt("编辑分类 · 名称", "分类名称（中文）", c.label);
  if (label === null) return;
  const labelEn = await uiPrompt("编辑分类 · 英文名", "英文名", c.labelEn);
  if (labelEn === null) return;
  const slug = await uiPrompt("编辑分类 · slug", "slug（小写字母、数字、连字符；改动会影响已有文章）", c.slug);
  if (slug === null) return;
  const description = await uiPrompt("编辑分类 · 描述", "描述", c.description || "");
  if (description === null) return;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) { toast("slug 格式不合法", 4000); return; }
  S.config.categories[i] = { slug: slug.trim(), label: label.trim(), labelEn: labelEn.trim(), description: description.trim() };
  renderCats(); fillCategories();
  return saveCategories();
}

async function addCategory() {
  const slug = await uiPrompt("新增分类 · slug", "新分类 slug（小写字母、数字、连字符）", "");
  if (!slug || !slug.trim()) return;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) { toast("slug 格式不合法", 4000); return; }
  if (S.config.categories.some((c) => c.slug === slug.trim())) { toast("这个 slug 已存在", 4000); return; }
  const label = await uiPrompt("新增分类 · 名称", "分类名称（中文）", slug.trim());
  if (label === null) return;
  const labelEn = await uiPrompt("新增分类 · 英文名", "英文名", slug.trim());
  if (labelEn === null) return;
  const description = await uiPrompt("新增分类 · 描述", "描述（可留空）", "");
  if (description === null) return;
  S.config.categories.push({ slug: slug.trim(), label: label.trim(), labelEn: labelEn.trim() || slug.trim(), description: description.trim() });
  renderCats(); fillCategories();
  return saveCategories();
}

async function deleteCategory(i) {
  const c = S.config.categories[i];
  const used = S.usage[c.slug] || S.posts.filter((p) => p.category === c.slug).length;
  const body = `删除分类「${c.label}」（${c.slug}）？${used ? `\n\n注意：还有 ${used} 篇文章在用这个分类，删掉后构建会因 z.enum 校验失败。建议先改这些文章的分类。` : ""}`;
  const ok = await uiConfirm("删除分类", body, { danger: true });
  if (!ok) return;
  S.config.categories.splice(i, 1);
  renderCats(); fillCategories();
  await saveCategories();
}

/* ---- 菜单（增删改排序，读取 site.nav） ---- */
function renderMenu() {
  const el = $("menuList");
  if (!el || !S.config) return;
  const nav = S.config.nav || [];
  $("navCount").textContent = `site.nav · ${nav.length} 项`;
  el.innerHTML = nav.map((m, i) => `
    <div class="menu-row" data-idx="${i}">
      <span class="menu-row__grip">⠿</span>
      <div class="menu-row__main">
        <span class="menu-row__label">${escapeHtml(m.label)}</span>
        <span class="menu-row__en">${escapeHtml(m.labelEn)}</span>
        ${m.dropdown ? '<span class="menu-row__drop">下拉·分类</span>' : ""}
        <span class="menu-row__href">${escapeHtml(m.href)}</span>
      </div>
      <button class="menu-row__btn" data-act="edit" data-i="${i}" title="编辑">✎</button>
      <button class="menu-row__btn" data-act="up" data-i="${i}" title="上移">↑</button>
      <button class="menu-row__btn" data-act="down" data-i="${i}" title="下移">↓</button>
      <button class="menu-row__btn" data-act="del" data-i="${i}" title="删除">✕</button>
    </div>`).join("") || '<div style="color:var(--color-faint);font-size:var(--text-sm)">还没有菜单</div>';
  renderNavCounts();
}

async function saveNav() {
  try {
    await window.studio.config.writeNav(S.config.nav);
    toast("菜单已写回 site.config.ts（保真）");
    await loadStatus();
  } catch (e) { toast("写回失败：" + e.message, 5000); }
}

async function editMenuItem(i) {
  const m = S.config.nav[i];
  const label = await uiPrompt("编辑菜单 · 名称", "菜单名称（中文）", m.label);
  if (label === null) return;
  const labelEn = await uiPrompt("编辑菜单 · 英文名", "英文名", m.labelEn);
  if (labelEn === null) return;
  const href = await uiPrompt("编辑菜单 · 链接", "链接（如 /friends/）", m.href);
  if (href === null) return;
  const dropdown = await uiConfirm("菜单下拉", "把这个菜单设为「分类」下拉？（选项由站点分类自动生成）", { okText: "设为下拉", cancelText: "保持原样" }) ? "categories" : undefined;
  S.config.nav[i] = { label: label.trim(), labelEn: labelEn.trim(), href: href.trim(), ...(dropdown ? { dropdown } : {}) };
  renderMenu();
  return saveNav();
}

function renderWhispers(items) {
  const el = $("timeline");
  if (!el) return;
  el.innerHTML = items.map((w) => `
    <div class="whisper">
      <div class="whisper__head"><span class="whisper__date">${w.draft ? "[草稿] " : ""}${new Date(w.mtime).toLocaleDateString("zh-CN")}</span>
        <span class="whisper__actions"><button class="mini-btn" data-wdel="${escapeHtml(w.name)}">删除</button></span>
      </div>
      <div class="whisper__body">${escapeHtml(w.preview)}</div>
    </div>`).join("") || '<div style="color:var(--color-faint);font-size:var(--text-sm)">还没有碎碎念</div>';
}

/* ---- 发布 ---- */
function renderChanges() {
  const el = $("changeList");
  if (!el) return;
  const kind = (s) => s.includes("?") || s.startsWith("A") ? "add" : s.startsWith("D") ? "del" : "mod";
  const label = (s) => kind(s) === "add" ? "新增" : kind(s) === "del" ? "删除" : "修改";
  $("changeTitle").textContent = `待提交的变更（${S.changes.length}）`;
  $("topPublishCount").textContent = S.changes.length;
  el.innerHTML = S.changes.map((c, i) => `
    <label class="change-row"><input type="checkbox" checked data-chg="${i}">
      <span class="kind ${kind(c.status)}">${label(c.status)}</span><code>${escapeHtml(c.path)}</code></label>`).join("")
    || '<div style="color:var(--color-faint);font-size:var(--text-sm)">工作区干净，没有待提交的变更</div>';
}

async function doPublish() {
  const picked = [...document.querySelectorAll("[data-chg]:checked")].map((el) => S.changes[+el.dataset.chg].path);
  if (!picked.length) { toast("没有勾选任何文件"); return; }
  const btn = $("btnPublish");
  const prog = $("publishProgress");
  btn.disabled = true; btn.textContent = "发布中…";
  prog.classList.remove("is-done");
  prog.classList.add("on");
  $("publishStep").textContent = "准备中…";
  try {
    const r = await window.studio.git.publish(picked, $("commitMsg").value.trim(), {
      runCheck: $("runCheck").checked,
      checkCmd: (S.settings && S.settings.buildCheckCmd) || "pnpm check",
      hooks: (S.settings && S.settings.prePublishHooks) || [],
    });
    $("publishStep").textContent = (r.ok ? "✓ " : "✗ ") + r.message;
    toast(r.message || (r.ok ? "发布完成" : "发布失败"), 8000);
    // 校验/上线检测失败时，推送可能已经成功，仍需刷新变更列表
    await loadStatus().catch(() => {});
  } catch (e) {
    $("publishStep").textContent = "✗ " + e.message;
    toast("发布失败：" + e.message, 6000);
  } finally {
    prog.classList.add("is-done");
    btn.disabled = false; btn.textContent = "确认发布";
  }
}

/* ---- 更新（真实 IPC） ---- */
function applyUpdateState(st) {
  const banner = $("updateBanner");
  if (!banner) return;
  switch (st.status) {
    case "available":
      S.updateVersion = st.version || "";
      $("updateVersion").textContent = st.version || "新版本";
      $("updateNotes").textContent = (st.notes || "有新版本可用，建议更新。").replace(/<[^>]+>/g, "").slice(0, 160);
      $("updateStep").textContent = "点击「立即更新」开始在线升级";
      $("updateProgress").style.width = "0%";
      $("btnUpdateNow").textContent = "立即更新";
      $("btnUpdateNow").disabled = false;
      banner.classList.add("on");
      break;
    case "checking":
      $("updateStep").textContent = "正在检查更新…";
      break;
    case "downloading":
      banner.classList.add("on");
      $("updateProgress").style.width = (st.percent || 0) + "%";
      $("updateStep").textContent = `下载中… ${st.percent || 0}%`;
      break;
    case "ready":
      $("updateProgress").style.width = "100%";
      $("updateStep").textContent = "已下载并校验完成，点击安装并重启";
      $("btnUpdateNow").textContent = "安装并重启";
      $("btnUpdateNow").disabled = false;
      break;
    case "idle":
      banner.classList.remove("on");
      break;
    case "error":
      // 静默降级：只提示，不阻塞
      toast("检查更新失败（不影响使用）：" + st.message, 5000);
      break;
  }
}

async function checkUpdate() {
  try {
    const st = await window.studio.update.check();
    applyUpdateState(st);
    if (st.status === "idle") toast("已是最新版本");
  } catch (e) { toast("检查更新失败：" + e.message, 5000); }
}

async function laterUpdate() {
  $("updateBanner").classList.remove("on");
  try {
    if (S.updateVersion) await window.studio.update.ignore(S.updateVersion);
    toast("已跳过此版本，下次有新版本再提醒");
  } catch { /* 忽略失败，不影响关闭 */ }
}

/* ---- 事件绑定 ---- */
function bind() {
  document.getElementById("nav").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-item");
    if (!btn) return;
    document.querySelectorAll(".nav-item").forEach((x) => x.classList.remove("active"));
    btn.classList.add("active");
    const v = btn.dataset.view;
    document.querySelectorAll(".view").forEach((x) => x.classList.remove("active"));
    $("view-" + v).classList.add("active");
    const names = { posts: "文章", whispers: "碎碎念", categories: "分类", menu: "菜单", publish: "发布", settings: "设置" };
    $("crumb").innerHTML = `后台管理 / <b>${names[v]}</b>`;
    if (v === "publish") loadStatus();
  });

  // 语言下拉必须绑定后才会有 _setValue / _getValue；博客 schema 仅允许 zh / en
  bindSelect("langSelect", [
    { value: "zh", label: "中文 · zh" },
    { value: "en", label: "English · en" },
  ], "zh", () => markDirty());

  $("railToggle").onclick = () => document.querySelector(".app").classList.toggle("rail-collapsed");
  $("searchbox").onclick = function () {
    if (this.classList.contains("collapsed")) { this.classList.remove("collapsed"); $("search").focus(); }
  };
  $("themeToggle").onclick = () => {
    const h = document.documentElement;
    h.dataset.theme = h.dataset.theme === "dark" ? "light" : "dark";
  };
  $("topPublish").onclick = () => document.querySelector('[data-view="publish"]').click();

  $("modeTabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    document.querySelectorAll("#modeTabs button").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    const mode = b.dataset.mode;
    $("editPane").style.display = mode === "preview" ? "none" : "flex";
    $("previewPane").style.display = mode === "edit" ? "none" : "flex";
  });

  $("postList").addEventListener("click", (e) => {
    const card = e.target.closest(".post-card");
    if (card) openPost(card.dataset.path);
  });
  ["titleInput", "descInput", "mdInput", "tagsInput", "dateInput"].forEach((id) => {
    $(id).addEventListener("input", () => { markDirty(); if (id === "mdInput" || id === "titleInput") renderPreview(); });
  });
  $("btnSavePost").onclick = saveCurrent;
  $("btnNewPost").onclick = newPost;
  $("btnDeletePost").onclick = deleteCurrent;
  $("btnInsertImage").onclick = insertImage;

  $("btnAddWhisper").onclick = async () => {
    const text = $("whisperInput").value.trim();
    if (!text) { toast("写点什么再记下来"); return; }
    try {
      await window.studio.whispers.create(text, $("whisperDraft").checked);
      $("whisperInput").value = "";
      toast("已保存，去「发布」上线");
      await Promise.all([loadWhispers(), loadStatus()]);
    } catch (e) { toast("保存失败：" + e.message, 5000); }
  };
  $("timeline").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-wdel]");
    if (!btn) return;
    if (!await uiConfirm("删除碎碎念", "把这条碎碎念移到系统回收站？\n（在 Windows 桌面「回收站」，可右键还原）", { danger: true })) return;
    try {
      await window.studio.whispers.delete(btn.dataset.wdel);
      toast("已移到系统回收站（桌面「回收站」可还原）", 4000);
      await Promise.all([loadWhispers(), loadStatus()]);
    } catch (err) { toast("删除失败：" + err.message, 5000); }
  });

  $("btnAddMenu").onclick = async () => {
    if (!S.config) { toast("请先在「设置」里选择博客仓库"); return; }
    const label = await uiPrompt("新增菜单 · 名称", "菜单名称（中文）", "");
    if (label === null || !label.trim()) return;
    const labelEn = await uiPrompt("新增菜单 · 英文名", "英文名", label.trim());
    if (labelEn === null) return;
    const href = await uiPrompt("新增菜单 · 链接", "链接（如 /friends/）", "/" + (labelEn.trim() || label.trim()).toLowerCase() + "/");
    if (href === null || !href.trim()) return;
    S.config.nav.push({ label: label.trim(), labelEn: labelEn.trim() || label.trim(), href: href.trim() });
    renderMenu();
    await saveNav();
  };
  $("menuList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const i = +btn.dataset.i;
    const act = btn.dataset.act;
    if (act === "edit") { await editMenuItem(i); return; }
    if (act === "up" && i > 0) [S.config.nav[i - 1], S.config.nav[i]] = [S.config.nav[i], S.config.nav[i - 1]];
    else if (act === "down" && i < S.config.nav.length - 1) [S.config.nav[i + 1], S.config.nav[i]] = [S.config.nav[i], S.config.nav[i + 1]];
    else if (act === "del") {
      if (!await uiConfirm("删除菜单", `删除菜单「${S.config.nav[i].label}」？`, { danger: true })) return;
      S.config.nav.splice(i, 1);
    }
    renderMenu();
    await saveNav();
  });

  $("btnAddCat").onclick = () => { if (!S.config) { toast("请先在「设置」里选择博客仓库"); return; } addCategory(); };
  $("catGrid").addEventListener("click", async (e) => {
    if (!S.config) return;
    const edit = e.target.closest("[data-cat-edit]");
    if (edit) { await editCategory(+edit.dataset.catEdit); return; }
    const del = e.target.closest("[data-cat-del]");
    if (del) await deleteCategory(+del.dataset.catDel);
  });

  $("btnRefreshStatus").onclick = loadStatus;
  $("btnPublish").onclick = doPublish;

  $("btnPickRoot").onclick = pickRoot;
  $("btnSaveSettings").onclick = saveSettings;
  $("updateRepoInput").addEventListener("input", updateSourceSub);
  $("btnCheckUpdate").onclick = checkUpdate;
  $("btnLaterUpdate").onclick = laterUpdate;
  $("btnUpdateNow").onclick = async () => {
    const btn = $("btnUpdateNow");
    try {
      if (btn.textContent.includes("安装")) {
        const r = await window.studio.update.install();
        if (!r.ok) toast("安装失败：" + r.message, 5000);
        return;
      }
      btn.disabled = true;
      btn.textContent = "更新中…";
      let st = await window.studio.update.getState();
      if (!st || st.status === "idle" || st.status === "error" || st.status === "checking") {
        await checkUpdate();
        st = await window.studio.update.getState();
      }
      if (st?.status === "downloading" || st?.status === "ready") {
        applyUpdateState(st);
      } else if (st?.status !== "available") {
        toast("暂无可用更新");
      } else {
        const r = await window.studio.update.download();
        if (!r || !r.ok) toast("下载失败：" + (r?.message || "请确认更新源已发布 Release"), 6000);
      }
    } catch (e) { toast("更新失败：" + e.message, 5000); }
    btn.disabled = false;
    if (btn.textContent === "更新中…") btn.textContent = "立即更新";
  };

  // 监听主进程推送的更新状态
  window.studio.update.onState(applyUpdateState);

  // 自写模态框按钮
  $("modalOk").onclick = () => {
    modal.close($("modalField").style.display !== "none" ? $("modalInput").value : true);
  };
  $("modalCancel").onclick = () => modal.close($("modalField").style.display !== "none" ? null : false);
  $("modalMask").addEventListener("click", (e) => {
    if (e.target === $("modalMask")) modal.close($("modalField").style.display !== "none" ? null : false);
  });
  $("modalInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("modalOk").click(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("modalMask").classList.contains("on")) {
      modal.close($("modalField").style.display !== "none" ? null : false);
    }
  });

  // 发布进度：长任务时明确反馈，消除「卡住了？」的疑虑
  window.studio.git.onProgress((msg) => {
    $("publishProgress").classList.add("on");
    $("publishStep").textContent = msg;
  });
}

bind();
renderPreview();
boot();
