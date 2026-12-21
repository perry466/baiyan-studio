/* ===== 留白 · 后台管理：真实数据驱动（经 window.studio 安全桥） ===== */
const $ = (id) => document.getElementById(id);
const S = {
  root: null, posts: [], whispers: [], cur: null, dirty: false, config: null, pages: [],
  changes: [], settings: null, version: "", usage: {}, updateVersion: "",
  sitePages: [], curPage: null, pageDirty: false, siteInfo: null,
};

/** 侧栏计数：全部跟随真实数据，增删改后即时刷新（不再硬编码） */
function renderNavCounts() {
  const set = (id, n) => { const el = $(id); if (el) el.textContent = String(n ?? 0); };
  set("navCountPosts", S.posts.length);
  set("navCountWhispers", S.whispers.length);
  set("navCountCats", (S.config && S.config.categories || []).length);
  set("navCountMenu", (S.config && S.config.nav || []).length);
  set("navCountPages", S.sitePages.length);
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
  mode: "confirm", // confirm | prompt | form
  /** 打开模态框；confirm→Promise<boolean>，prompt→Promise<string|null>，form→Promise<object|null> */
  open({ title, body, input, value, hint, danger, okText, cancelText, fields }) {
    return new Promise((resolve) => {
      modal.resolve = resolve;
      modal.mode = fields ? "form" : (input ? "prompt" : "confirm");
      $("modalTitle").textContent = title || "提示";
      $("modalBody").textContent = body || "";
      $("modalHint").textContent = hint || "";
      const field = $("modalField");
      const formBox = $("modalForm");
      field.style.display = "none";
      formBox.style.display = "none";
      formBox.innerHTML = "";
      if (fields) {
        // 多字段表单：text / textarea / select
        formBox.style.display = "block";
        formBox.innerHTML = fields.map((f, i) => {
          const id = `mf_${i}`;
          const lab = `<label>${escapeHtml(f.label)}</label>`;
          if (f.type === "select") {
            return `<div class="modal__field">${lab}<div class="select" id="${id}"><div class="select__trigger"><span class="select__value placeholder">请选择</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg></div><div class="select__menu"></div></div>${f.note ? `<div class="modal__field-note">${escapeHtml(f.note)}</div>` : ""}</div>`;
          }
          if (f.type === "textarea") {
            return `<div class="modal__field">${lab}<textarea id="${id}" rows="${f.rows || 2}" placeholder="${escapeHtml(f.placeholder || "")}">${escapeHtml(f.value || "")}</textarea>${f.note ? `<div class="modal__field-note">${escapeHtml(f.note)}</div>` : ""}</div>`;
          }
          return `<div class="modal__field">${lab}<input id="${id}" type="text" value="${escapeHtml(f.value || "")}" placeholder="${escapeHtml(f.placeholder || "")}">${f.note ? `<div class="modal__field-note">${escapeHtml(f.note)}</div>` : ""}</div>`;
        }).join("");
        fields.forEach((f, i) => {
          if (f.type === "select") bindSelect(`mf_${i}`, f.options || [], f.value || "", null);
        });
      } else if (input) {
        field.style.display = "block";
        $("modalFieldLabel").textContent = input;
        $("modalInput").value = value ?? "";
        $("modalInput").placeholder = input;
      }
      $("modalIco").classList.toggle("danger", !!danger);
      $("modalIco").innerHTML = danger
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5m0 3h.01"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/></svg>';
      $("modalOk").textContent = okText || (danger ? "确定删除" : "确定");
      $("modalCancel").textContent = cancelText || "取消";
      $("modalMask").classList.add("on");
      setTimeout(() => {
        if (fields) { const first = $("mf_0"); if (first && first.tagName === "INPUT") { first.focus(); first.select(); } }
        else if (input) { $("modalInput").focus(); $("modalInput").select(); }
      }, 60);
    });
  },
  /** 读取当前表单字段的值 */
  formValues() {
    const out = {};
    const formBox = $("modalForm");
    if (modal.mode !== "form" || !formBox) return out;
    formBox.querySelectorAll(".modal__field").forEach((wrap, i) => {
      const root = wrap.querySelector(".select");
      const el = wrap.querySelector("input, textarea");
      out[i] = root ? (root._getValue ? root._getValue() : "") : (el ? el.value : "");
    });
    return out;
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
/** 多字段表单：fields=[{label,type,value,options,note}]，返回 {0:val,1:val...} 或 null */
function uiForm(title, fields, opts = {}) {
  return modal.open({ title, body: opts.body || "", hint: opts.hint, okText: opts.okText, danger: opts.danger, fields });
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
  $("appVersion").value = "v" + (S.version || "1.0.4");
  $("appVersionBadge").textContent = "当前 v" + (S.version || "1.0.4");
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
      window.studio.version().catch(() => "1.0.4"),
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
  await Promise.all([
    loadPosts(), loadConfig(), loadWhispers(), loadStatus(), loadUsage(),
    loadSitePages(), loadSiteInfo(),
  ]);
}

async function loadPosts() {
  S.posts = await window.studio.posts.list();
  renderList();
  fillCategories();
  renderNavCounts();
}

async function loadConfig() {
  const [cfg, pages] = await Promise.all([
    window.studio.config.read(),
    window.studio.config.pages().catch(() => []),
  ]);
  S.config = cfg;
  S.pages = pages || [];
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
  const cats = (S.config && S.config.categories) || [];
  const fields = [
    { label: "文章标题", type: "text", placeholder: "例如：我的第一篇文章", note: "必填，先起个名字，正文稍后再写" },
    { label: "放到哪个栏目", type: "select", options: [
      { value: "", label: "暂不分类" },
      ...cats.map((c) => ({ value: c.slug, label: c.label || c.slug })),
    ], value: "", note: "栏目就是文章的分类，随时可以在编辑区改" },
    { label: "摘要（可留空）", type: "textarea", rows: 2, placeholder: "一两句话介绍这篇文章", note: "留空会自动填一段占位文字，发表前记得替换" },
  ];
  const r = await uiForm("新建文章", fields, {
    okText: "创建并打开",
    hint: "会先建一个空壳，标题和正文都能在打开后继续改。",
  });
  if (!r) return;
  const title = (r[0] || "").trim();
  if (!title) { toast("请先填写文章标题"); return; }
  try {
    const rel = await window.studio.posts.create({ title, category: r[1] || "", description: r[2] || "" });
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

/* ---- 自定义页面（/p/{slug}/，四类模板） ---- */
const TEMPLATE_LABELS = {
  content: "图文页面",
  posts: "文章列表",
  gallery: "相册",
  whispers: "碎碎念页",
};

async function loadSitePages() {
  S.sitePages = await window.studio.pages.list();
  renderPageList();
  renderNavCounts();
  // 菜单的页面选项依赖 config:pages（含自定义页），重新拉一次
  try { S.pages = await window.studio.config.pages(); } catch { /* 不影响页面管理 */ }
}

function renderPageList() {
  const el = $("pageList");
  if (!el) return;
  el.innerHTML = S.sitePages.map((p) => `
    <button class="post-card ${S.curPage === p.path ? "active" : ""}" data-page="${escapeHtml(p.path)}">
      <div class="post-card__top">
        <span class="cat-chip">${escapeHtml(TEMPLATE_LABELS[p.template] || p.template)}</span>
        ${p.draft ? '<span style="font-size:10px;color:var(--color-amber)">草稿</span>' : ""}
      </div>
      <div class="post-card__title">${escapeHtml(p.title || p.slug)}</div>
      <div class="post-card__meta"><span>${escapeHtml(p.href)}</span></div>
    </button>`).join("") || '<div style="padding:16px;color:var(--color-faint);font-size:var(--text-sm)">还没有页面，点「新建」开始</div>';
}

function fillPageSelects() {
  if (!S.config) return;
  const cats = S.config.categories || [];
  const root = $("pageCategorySelect");
  if (root) {
    const opts = [{ value: "", label: "全部文章" }, ...cats.map((c) => ({ value: c.slug, label: `${c.label} · ${c.slug}` }))];
    if (!root._bound) { bindSelect("pageCategorySelect", opts, "", () => markPageDirty()); root._bound = true; }
    else { const cur = root._getValue() || ""; root._setOptions(opts, cats.some((c) => c.slug === cur) ? cur : ""); }
  }
  const tpl = $("pageTemplateSelect");
  if (tpl && !tpl._bound) {
    bindSelect("pageTemplateSelect", Object.entries(TEMPLATE_LABELS).map(([value, label]) => ({ value, label })), "content", () => markPageDirty());
    tpl._bound = true;
  }
}

function markPageDirty() {
  S.pageDirty = true;
  $("pageSaveState").textContent = "未保存的改动";
}

async function openPage(rel) {
  try {
    const page = await window.studio.pages.read(rel);
    S.curPage = rel; S.pageDirty = false;
    $("pageTitleInput").value = page.fields.title || "";
    $("pageTitleEnInput").value = page.fields.titleEn || "";
    $("pageDescInput").value = page.fields.description || "";
    $("pageMdInput").value = page.body || "";
    if ($("pageTemplateSelect") && $("pageTemplateSelect")._setValue) $("pageTemplateSelect")._setValue(page.template || "content");
    fillPageSelects();
    if ($("pageCategorySelect") && $("pageCategorySelect")._setValue) $("pageCategorySelect")._setValue(page.fields.category || "");
    $("pageHrefHint").textContent = page.href;
    $("pageSaveState").textContent = "已载入 · " + rel.split("/").pop();
    renderPageList();
    renderPagePreview();
  } catch (e) { toast("打开页面失败：" + e.message, 5000); }
}

function clearPageEditor() {
  S.curPage = null; S.pageDirty = false;
  ["pageTitleInput", "pageTitleEnInput", "pageDescInput", "pageMdInput"].forEach((id) => { $(id).value = ""; });
  $("pageHrefHint").textContent = "/p/";
  $("pageSaveState").textContent = "未打开页面";
  renderPageList(); renderPagePreview();
}

function renderPagePreview() {
  const src = $("pageMdInput")?.value || "";
  const title = $("pageTitleInput")?.value || "";
  const tpl = ($("pageTemplateSelect") && $("pageTemplateSelect")._getValue && $("pageTemplateSelect")._getValue()) || "content";
  let html = `<h1>${escapeHtml(title)}</h1>`;
  const inline = (s) => escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  const lines = src.split("\n");
  let i = 0, listOpen = false, images = [];
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const code = []; let i2 = i + 1;
      while (i2 < lines.length && !lines[i2].startsWith("```")) code.push(lines[i2++]);
      html += `<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`; i = i2 + 1; continue;
    }
    if (l.startsWith("## ")) { if (listOpen) { html += "</ul>"; listOpen = false; } html += `<h2>${inline(l.slice(3))}</h2>`; i++; continue; }
    if (l.startsWith("> ")) { if (listOpen) { html += "</ul>"; listOpen = false; } html += `<blockquote>${inline(l.slice(2))}</blockquote>`; i++; continue; }
    const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(l.trim());
    if (img && tpl === "gallery") { images.push(`<figure><img src="${escapeHtml(img[2])}" alt="${escapeHtml(img[1])}"><figcaption>${escapeHtml(img[1])}</figcaption></figure>`); i++; continue; }
    if (l.startsWith("- ")) { if (!listOpen) { html += "<ul>"; listOpen = true; } html += `<li>${inline(l.slice(2))}</li>`; i++; continue; }
    if (!l.trim()) { if (listOpen) { html += "</ul>"; listOpen = false; } i++; continue; }
    if (listOpen) { html += "</ul>"; listOpen = false; }
    html += `<p>${inline(l)}</p>`; i++;
  }
  if (listOpen) html += "</ul>";
  if (images.length) html += `<div class="gallery-preview">${images.join("")}</div>`;
  if (tpl === "posts") html += `<p style="color:var(--color-faint);font-size:var(--text-sm)">（发布后这里会自动列出文章）</p>`;
  if (tpl === "whispers") html += `<p style="color:var(--color-faint);font-size:var(--text-sm)">（发布后这里会自动列出碎碎念）</p>`;
  if ($("pagePreview")) $("pagePreview").innerHTML = html;
}

async function savePage() {
  if (!S.curPage) { toast("先打开一个页面"); return; }
  const changes = {
    title: $("pageTitleInput").value.trim(),
    titleEn: $("pageTitleEnInput").value.trim(),
    description: $("pageDescInput").value.trim(),
    template: ($("pageTemplateSelect") && $("pageTemplateSelect")._getValue && $("pageTemplateSelect")._getValue()) || "content",
    category: ($("pageCategorySelect") && $("pageCategorySelect")._getValue && $("pageCategorySelect")._getValue()) || "",
  };
  if (!changes.title) { toast("请填写页面标题"); return; }
  try {
    await window.studio.pages.save(S.curPage, changes, $("pageMdInput").value);
    S.pageDirty = false;
    $("pageSaveState").textContent = "已保存";
    toast("已保存（保真写回）");
    await Promise.all([loadSitePages(), loadStatus()]);
  } catch (e) { toast("保存失败：" + e.message, 5000); }
}

async function newPage() {
  if (!S.config) { toast("请先在「设置」里选择博客仓库"); return; }
  const fields = [
    { label: "页面标题", type: "text", placeholder: "例如：友链", note: "必填，先起个名字" },
    { label: "英文名（可选）", type: "text", placeholder: "例如：Links" },
    { label: "页面类型", type: "select", options: Object.entries(TEMPLATE_LABELS).map(([value, label]) => ({ value, label })), value: "content",
      note: "图文=自由正文；文章列表/碎碎念页=正文作开场白并自动列表；相册=正文里的图片排成网格" },
    { label: "地址片段 slug", type: "text", placeholder: "例如：links", note: "只能用小写字母、数字、连字符；发布后不要改，等于页面网址" },
    { label: "简介（可留空）", type: "textarea", rows: 2, placeholder: "一两句介绍这个页面" },
  ];
  const r = await uiForm("新建页面", fields, {
    okText: "创建并打开",
    hint: "建好后在左侧「菜单」里就能选到它。新页面会生成在 src/content/pages/。",
  });
  if (!r) return;
  const title = (r[0] || "").trim();
  const slug = (r[3] || "").trim();
  if (!title) { toast("请填写页面标题"); return; }
  if (!slug) { toast("请填写地址片段 slug"); return; }
  try {
    const rel = await window.studio.pages.create({
      title, titleEn: (r[1] || "").trim(), template: r[2] || "content", slug, description: (r[4] || "").trim(),
    });
    await Promise.all([loadSitePages(), loadStatus()]);
    await openPage(rel);
    toast("已新建页面，可继续编辑并加入菜单");
  } catch (e) { toast("新建失败：" + e.message, 5000); }
}

async function deletePage() {
  if (!S.curPage) { toast("先打开要删除的页面"); return; }
  const ok = await uiConfirm("删除页面", `把「${$("pageTitleInput").value || S.curPage}」移到系统回收站？\n（可从回收站恢复；若已加入菜单，菜单链接会变成 404，记得一并删除）`, { danger: true });
  if (!ok) return;
  try {
    await window.studio.pages.delete(S.curPage);
    clearPageEditor();
    await Promise.all([loadSitePages(), loadStatus()]);
    toast("已移入回收站");
  } catch (e) { toast("删除失败：" + e.message, 5000); }
}

/* ---- 站点信息 ---- */
async function loadSiteInfo() {
  try {
    S.siteInfo = await window.studio.config.info();
    fillSiteInfoForm();
  } catch (e) { /* 站点信息读取失败不阻塞其它入口 */ }
}

function fillSiteInfoForm() {
  const i = S.siteInfo || {};
  if ($("siteNameInput")) $("siteNameInput").value = i.name || "";
  if ($("siteNameEnInput")) $("siteNameEnInput").value = i.nameEn || "";
  if ($("siteDescInput")) $("siteDescInput").value = i.description || "";
  if ($("siteAuthorInput")) $("siteAuthorInput").value = i.author || "";
  if ($("siteStartYearInput")) $("siteStartYearInput").value = i.startYear || "";
  if ($("siteBioInput")) $("siteBioInput").value = i.bio || "";
  if ($("siteLinesInput")) $("siteLinesInput").value = (i.lines || []).join("\n");
  if ($("siteCopyrightInput")) $("siteCopyrightInput").value = i.copyright || "";
  if ($("siteIcpInput")) $("siteIcpInput").value = i.icp || "";
}

async function saveSiteInfo() {
  try {
    await window.studio.config.writeInfo({
      name: $("siteNameInput").value.trim(),
      nameEn: $("siteNameEnInput").value.trim(),
      description: $("siteDescInput").value.trim(),
      author: $("siteAuthorInput").value.trim(),
      startYear: Number($("siteStartYearInput").value.trim()) || new Date().getFullYear(),
      bio: $("siteBioInput").value.trim(),
      lines: $("siteLinesInput").value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      copyright: $("siteCopyrightInput").value.trim(),
      icp: $("siteIcpInput").value.trim(),
    });
    S.siteInfo = await window.studio.config.info();
    toast("站点信息已写回（保真），发布后生效");
    await loadStatus();
  } catch (e) { toast("保存失败：" + e.message, 5000); }
}

/* ---- 菜单（增删改排序，读取 site.nav） ---- */
/** 站点页面选项：只列真实存在的页面；当前链接若不在列表里也保留，避免编辑时被改掉 */
function pageOptions(current) {
  const opts = (S.pages || []).map((p) => ({ value: p.href, label: `${p.label} · ${p.href}` }));
  if (current && !opts.some((o) => o.value === current)) {
    opts.unshift({ value: current, label: `当前链接：${current}` });
  }
  if (!opts.length) opts.push({ value: "/", label: "首页 · /" });
  return opts;
}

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
  const fields = [
    { label: "菜单名称（中文）", type: "text", value: m.label || "" },
    { label: "英文名", type: "text", value: m.labelEn || "" },
    { label: "链接到哪个页面", type: "select", options: pageOptions(m.href), value: m.href, note: "从站点已有的页面里选，避免点开是 404" },
    { label: "菜单类型", type: "select", value: m.dropdown === "categories" ? "dropdown" : "link",
      options: [{ value: "link", label: "普通页面" }, { value: "dropdown", label: "分类下拉（自动列出所有栏目）" }] },
  ];
  const r = await uiForm("编辑菜单", fields, { okText: "保存" });
  if (!r) return;
  const label = (r[0] || "").trim();
  if (!label) { toast("请填写菜单名称"); return; }
  const href = (r[2] || "").trim();
  const item = { label, labelEn: (r[1] || "").trim() || label, href };
  if (r[3] === "dropdown") item.dropdown = "categories";
  S.config.nav[i] = item;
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
/** 检查更新的即时反馈：按钮旁状态文字 + 按钮 loading，杜绝"点了没反应" */
function setCheckStatus(text, busy) {
  const el = $("checkStatus");
  if (el) el.textContent = text;
  const btn = $("btnCheckUpdate");
  if (btn) {
    btn.disabled = !!busy;
    btn.classList.toggle("is-busy", !!busy);
    btn.textContent = busy ? "检查中…" : "检查更新";
  }
}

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
      setCheckStatus(`发现新版本 ${st.version || ""}`, false);
      break;
    case "checking":
      $("updateStep").textContent = "正在检查更新…";
      setCheckStatus("正在检查更新…", true);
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
      setCheckStatus("已是最新版本", false);
      break;
    case "error":
      // 静默降级：只提示，不阻塞
      setCheckStatus("检查失败（不影响使用）", false);
      toast("检查更新失败（不影响使用）：" + st.message, 5000);
      break;
  }
}

async function checkUpdate() {
  if ($("btnCheckUpdate") && $("btnCheckUpdate").disabled) return; // 防重复点击
  setCheckStatus("正在检查更新…", true);
  try {
    const st = await window.studio.update.check();
    applyUpdateState(st);
    if (st.status === "idle") toast("已是最新版本");
  } catch (e) {
    setCheckStatus("检查失败", false);
    toast("检查更新失败：" + e.message, 5000);
  }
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
    const names = { posts: "文章", whispers: "碎碎念", categories: "分类", pages: "页面", site: "站点信息", menu: "菜单", publish: "发布", settings: "设置" };
    $("crumb").innerHTML = `后台管理 / <b>${names[v]}</b>`;
    if (v === "publish") loadStatus();
    if (v === "pages") { fillPageSelects(); if (S.curPage) renderPagePreview(); }
    if (v === "site") fillSiteInfoForm();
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

  // 页面管理
  $("btnNewPage").onclick = newPage;
  $("btnSavePage").onclick = savePage;
  $("btnDeletePage").onclick = deletePage;
  $("pageList").addEventListener("click", (e) => {
    const card = e.target.closest(".post-card[data-page]");
    if (card) openPage(card.dataset.page);
  });
  ["pageTitleInput", "pageTitleEnInput", "pageDescInput", "pageMdInput"].forEach((id) => {
    $(id).addEventListener("input", () => { markPageDirty(); if (id === "pageMdInput" || id === "pageTitleInput") renderPagePreview(); });
  });
  $("pageModeTabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    document.querySelectorAll("#pageModeTabs button").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    const mode = b.dataset.mode;
    $("pageEditPane").style.display = mode === "preview" ? "none" : "flex";
    $("pagePreviewPane").style.display = mode === "edit" ? "none" : "flex";
  });

  // 站点信息
  $("btnSaveSite").onclick = saveSiteInfo;

  $("btnAddMenu").onclick = async () => {
    if (!S.config) { toast("请先在「设置」里选择博客仓库"); return; }
    if (!(S.pages || []).length) { toast("没读取到站点页面，请到「设置」确认仓库路径后重试"); return; }
    const fields = [
      { label: "菜单名称（中文）", type: "text", placeholder: "例如：读书笔记" },
      { label: "英文名", type: "text", placeholder: "例如：Reading" },
      { label: "链接到哪个页面", type: "select", options: pageOptions(""), value: S.pages[0].href,
        note: "只能选站点里已有的页面，点开才不会是 404" },
      { label: "菜单类型", type: "select", value: "link",
        options: [{ value: "link", label: "普通页面" }, { value: "dropdown", label: "分类下拉（自动列出所有栏目）" }],
        note: "「分类下拉」不用选页面，会自动列出所有栏目" },
    ];
    const r = await uiForm("新增菜单", fields, {
      okText: "添加菜单",
      hint: "菜单链接从站点已有页面里选。想链接到新页面（如友链页），先在博客里建好那个页面并发布，再回来添加即可。",
    });
    if (!r) return;
    const label = (r[0] || "").trim();
    if (!label) { toast("请填写菜单名称"); return; }
    const href = (r[2] || "").trim();
    const item = { label, labelEn: (r[1] || "").trim() || label, href };
    if (r[3] === "dropdown") item.dropdown = "categories";
    S.config.nav.push(item);
    renderMenu();
    await saveNav();
    if (r[3] === "dropdown") toast("已添加分类下拉菜单");
    else if (href && !(S.pages || []).some((p) => p.href === href)) toast("已添加，但该链接不在站点页面里，发布后点开可能是 404", 5000);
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
  const cancelValue = () => modal.mode === "form" ? null : (modal.mode === "prompt" ? null : false);
  const okValue = () => modal.mode === "form" ? modal.formValues() : (modal.mode === "prompt" ? $("modalInput").value : true);
  $("modalOk").onclick = () => modal.close(okValue());
  $("modalCancel").onclick = () => modal.close(cancelValue());
  $("modalMask").addEventListener("click", (e) => {
    if (e.target === $("modalMask")) modal.close(cancelValue());
  });
  $("modalInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && modal.mode === "prompt") { e.preventDefault(); $("modalOk").click(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("modalMask").classList.contains("on")) modal.close(cancelValue());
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
