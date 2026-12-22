# 白砚

留白博客的内容管理后台，一个可安装、可在线升级的桌面客户端。

- 文章、碎碎念、分类、菜单的可视化管理，写入站点时保真（不改注释与其它字段）。
- 站点信息可视化编辑：站点名、署名、个人简介、首页打字机句子、版权、ICP 等。
- 页面管理：新建时只填名字 + 选类型 + 网址片段，四种类型各有专门表单——关于页（头像/名字/简介/正文/联系方式）、相册（相册名 + 照片分组，照片可写名字；前台按分组轮播展示，点中间大图放大，后台预览与前台同款）；关于页与图文页用组件拼装（段落/小标题/列表/表格，可增删排序），可编辑博客内置「关于」页、图文页（标题+正文）、文章列表（标题+简介+分类筛选）。生成 `/p/{slug}/`，发布后自动出现在菜单可选项里，不再 404。
- 只提交勾选文件的发布流程；发布前可跑构建校验与自定义钩子。
- 系统托盘常驻，关闭窗口默认最小化到托盘。
- 从 GitHub Releases 检查并在线升级；检查更新按钮有即时 loading 与状态回显。

## 开发

```bash
npm install
npm run dev        # 开发模式（需先 npx electron . 或配置好 electron）
npm run build:ts   # 编译 TypeScript + 复制静态资源
npm test           # 运行测试
```

> Windows 下若在集成终端里 `ELECTRON_RUN_AS_NODE=1` 导致 Electron 启动异常，
> 用 `env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .` 启动。

## 打包

```bash
npm run dist:installer   # NSIS 安装版（可选安装目录）
npm run dist:portable    # 绿色版
```

产物在 `release/`（或打包时指定的输出目录）。安装包与 `latest.yml` 发布到
GitHub Releases 后，客户端即可在线升级。

## 目录

- `src/main/` — Electron 主进程（窗口、托盘、IPC、自动更新）
- `src/main/core/` — 业务逻辑（front matter 保真、站点配置、文章、自定义页面、发布等）
- `src/preload/` — 安全桥（`window.studio`）
- `src/renderer/` — 界面（与博客同款 UI，自写弹窗/下拉）
- `tests/` — 核心逻辑测试
