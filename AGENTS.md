# Meon Canvas (`meon-canvas`)

纯本地桌面端节点式无限画布应用（支持 macOS 与 Windows），基于极简浏览器外壳（Electron）托管本地 Node.js HTTP/SSE 服务与 React 无限画布前端，数据全部明文落盘在用户本地项目文件夹中。

## 核心设计原则

1. **极简外壳**：Electron 窗口不提供任何地址栏、前进后退或冗余浏览器工具栏，仅保留「全屏 / 非全屏」窗口控制。
2. **启动即唤醒**：打开 App 先进入「启动服务」启动页，点击后拉起本地 127.0.0.1 服务并进入项目管理页；运行期间再次唤醒窗口保持已连接状态。
3. **文件夹即项目（删了即如新）**：每个项目都是本地工作空间下的一个真实文件夹，内含多张画布、上传与生成的原图资产、任务与对话记录；删掉本地目录或配置文件，软件重启即还原为全新状态。
4. **纯空白画布起点**：新建项目与新建子画布均为 0 节点、0 连线空白画布；空白态居中展示 3 个快捷操作（上传图片 / 空白图片节点 / 输入提示词），与底部工具栏前 3 项完全一致。
5. **纯本地 Agent CLI 接入**：跨平台（macOS / Windows）自动探测本机已安装的 Agent CLI（Antigravity `agy`、Codex `codex`、Claude Code `claude`、Gemini CLI `gemini`），由用户在配置中心自主一键接入、断开、测试或自定义路径；单接任意一个 CLI 均可正常使用对应能力。

## 目录结构约定

- `desktop/` — Electron 主进程 (`main.mjs`) 与安全预加载桥接 (`preload.cjs`)。
- `app.html` & `src/` — React 19 + `@xyflow/react` + Zustand 单文件前端界面，经 Vite 打包至 `dist/app.html`。
  - `src/components/ServiceLauncher.tsx` — 启动服务页。
  - `src/components/ProjectHub.tsx` — 项目管理页（新建/打开/管理本地文件夹项目）。
  - `src/components/CanvasWorkspace.tsx` — 节点式无限画布与空白画布 3 快捷入口。
  - `src/components/Toolbar.tsx` — 顶部项目/多画布导航与底部工具栏。
  - `src/components/SettingsModal.tsx` — 本机 Agent CLI 扫描接入与本地存储/服务配置。
  - `src/components/AgentChatPanel.tsx` — 画布右侧创作 Agent 面板（适配任意已接入 CLI）。
- `server/` — 本地 Node.js 服务与纯文件存储引擎。
  - `server/config-store.mjs` — 全局配置 `config.json`（工作空间目录、已接入 CLI 配置、偏好）。
  - `server/project-manager.mjs` — 本地项目文件夹管理（新建、扫描、导入、重命名、删除、封面提取）。
  - `server/storage.mjs` — 单项目内的多画布、资产、任务与对话原子落盘读写。
  - `server/desktop-server.mjs` — 桌面端本地 HTTP/SSE 服务主入口（支持 Electron 内嵌启动与独立 CLI 启动）。
  - `server/providers/` — 跨平台（macOS / Windows）本地 Agent CLI 探测与执行适配（`antigravity-cli`, `codex-cli`, `claude-cli`, `gemini-cli`）。
  - `server/job-runner.mjs` / `server/analysis.mjs` / `server/agent-chat.mjs` / `server/dag.mjs` — 生图、画面分析、对话与 DAG 计算核心。
- `assets/icons/` — 应用图标（`icon.svg`、`icon.png`、`icon.icns`、`icon.ico`）。
- `scripts/` — 图标生成脚本（`generate-icons.mjs`）等构建辅助脚本。
- `tests/` — 自动化测试套件（`node --test`）。
- `dist/` — 前端编译输出（git 忽略，可随时重新构建）。
- `release/` — Electron 桌面端打包输出（git 忽略，清理时可直接删除重建）。

## 常用命令

- 安装依赖：`npm install`
- 生成全平台图标：`npm run icons`
- 前端类型检查与打包：`npm run build`
- 运行自动化测试：`npm test`
- 开发模式启动桌面端：`npm run dev:desktop`
- 独立启动本地 Web 服务（用于浏览器联调/QA）：`npm run server`
- 打包 macOS 版本（`.app` / `.dmg`）：`npm run dist:mac`
- 打包 Windows 免安装版（`.zip`，可在 macOS 跨平台生成）：`npm run dist:win:zip`
- 打包 Windows 安装包（NSIS `.exe` + 绿色版，在 Windows 或 CI 运行）：`npm run dist:win`

## UI 与几何设计规范（强制遵守）

> 完整设计体系见根目录 **[DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md)**，以下为高频核心红线摘要：

- **悬浮胶囊工具栏四边等距铁律（Uniform Capsule Inset Rule）**：所有圆角悬浮胶囊工具栏一律使用单值四边等距内边距（标准 `--nc-capsule-inset: 4px`，紧凑 `--nc-capsule-inset-sm: 3px`），严禁左右内边距大于上下内边距（如 `4px 6px` / `4px 5px`）；容器高度遵循 `H_item + 2*inset + 2*border`（或 `height: auto`），确保内部所有按钮 Hover/Active 背景到外框上下左右四边留白 100% 一致（详见 [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) 第 1 节）。
- **衔接容器切直角铁律（Joined Container Flush Seam）**：当卡片、画板或容器在下方（或上方、左右任意一侧）拼接附属插槽、折叠面板或子抽屉时，**相接一侧的外壳容器、内层媒体舞台、图片、空态区及所有遮罩层（如 `.nc-busy-overlay` 加载遮罩、Dropzone、错误遮罩）必须同步将贴合侧圆角清零（`0px`）**；内层遮罩优先使用 `border-radius: inherit` 且不得叠加重复内边框，严禁在直缝上方露出圆弧拐角或双层边。
- **输入框与选择框垂直居中**：所有单行输入框、下拉选择框与组合控件内的文字与图标必须光学垂直居中（优先用 Flex 自定义控件如 `BrandSelect`，避免 Chromium 原生 `<select>` 偏顶）。
- **模型品牌矢量图标**：全站所有选择或展示模型/CLI 的入口均须在左侧前置对应品牌矢量图标（`ModelBrandIcon`）。
- **纯黑白中性灰阶与统一细点阵**：深浅两套主题均采用纯中性黑白灰阶（深色 `#0a0a0a` / `#141414`，浅色 `#fafafa` / `#ffffff`，禁止冷蓝偏色），画布与项目管理桌面统一使用单层 `22px` 均匀细点阵。
- **Windows 中文输入法保护**：所有节点内与画布相关文本输入必须使用组合态安全的 `<ImeInput />` / `<ImeTextarea />` 并附加 `nodrag nopan nokey`，禁止在 `composition` 期间同步改写全局 `nodes`。

## 工程规范与清理约定

- 前端构建产物 `dist/app.html` 必须保持零外部 CDN 依赖（纯离线可用）。
- 所有 React Flow 节点内部的交互控件必须包含 `nodrag nowheel`。
- `server/canvas-bridge-cli.mjs` 必须在 `electron-builder` 的 `asarUnpack` 中解包，保证外部 CLI 子进程可直接通过 `node` 调用。
- 本地验证完成后，临时测试数据统一放系统临时目录，不污染用户真实 `~/Documents/MeonCanvas`。
- 每次实质性修改后，在 `CHANGES.md` 按时间倒序记录变更。
- 每次发版或递增版本号时，必须在根目录 `release-notes.json` 顶部同步追加面向用户的版本更新简介（含 `version`、`date`、`title`、`summary`、`highlights`），构建更新包（`npm run dist:update`）会自动将该简介与历史版本日志写入 `latest.json` 并传递至客户端「设置 → 关于」与更新通知弹窗。
- 禁止改动同级目录下的其他参考项目或用户全局插件目录。
