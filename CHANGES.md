# 变更记录 (CHANGES.md)

## 2026-12-25 12:04 — Meon Canvas 1.0：续接完成纯本地跨平台桌面端、热更新外壳与双端打包
- **改动步骤**：
  1. 从 OpenCode 停顿点（仅复制 `meon-canvas` 及 5 个顶层文件）接续，初始化本地 Git 仓库（`main` 分支，基线 `2da8774`）并安装全部依赖（402 包）。
  2. 新增零依赖矢量/SDF 图标生成脚本，产出 `icon.svg`、`icon.png`（1024×1024，平滑内高光描边）、`icon.ico`（多尺寸）与 `icon.icns`。
  3. 重构服务端为纯本地多项目管理与跨平台多 CLI 架构：新建 `config-store.mjs`、`project-manager.mjs`、`desktop-server.mjs`、`claude-cli.mjs`、`gemini-cli.mjs`，改造 `providers/` 兼容 macOS/Windows（含 `.cmd/.bat` shim 直调与路径扫描）及用户自主一键接入；清空默认节点使新建项目与新建子画布均为 0 节点空白画布；删除不再需要的 MCP 入口 `server/index.mjs` 与 `src/lib/mcp-client.ts`。
  4. 构建极简 Electron 外壳（`desktop/main.mjs`、`desktop/preload.cjs`）：无地址栏/前进后退，仅保留全屏/非全屏（`F11` / `⌃⌘F` + 顶部按钮）；使用 `utilityProcess.fork` 内嵌启动本地服务且关窗保活唤醒；新增本机免重装热更新机制（`npm run dev:live` Vite HMR、`config.json` 绑定本机源码目录后监听 `dist/app.html` 自动刷新及服务代码热重启提示，换机或删配置自动回退内置包）。
  5. 重构前端三阶段工作流并全面更名 Meon Canvas：新增 `ServiceLauncher`、`ProjectHub`、`MeonMark`、`desktop-client.ts`，重构 `CanvasWorkspace`（0 节点居中 3 快捷按钮）、`Toolbar`（返回项目 + 多画布切换 + 全屏切换 + 底部前 3 项统一为「上传图片 / 空白图片节点 / 输入提示词」）、`SettingsModal`（4 CLI 卡片一键接入/测试/目录与热更新配置）、`AgentChatPanel` 与 `GenerateNode`（自动路由任意已接入 CLI）；修复真机走查发现的 3 处体验细节（面板展开时隐藏 Orb Tooltip、未安装 CLI 禁用一键接入、限制模型列表高度并加深浅色次要文字对比度）。
  6. 自主假设：`integrative` 按 OpenCode 已确认决策对接 Antigravity CLI（`agy`）；Windows 在 macOS 下产出免安装绿色版 `.zip`（含 `Meon Canvas.exe`），另配 `.github/workflows/build-release.yml` 供 Windows Runner 一键打 NSIS `.exe` 安装向导。
- **涉及范围**：`package.json`、`package-lock.json`、`app.html`、`vite.config.ts`、`.github/workflows/build-release.yml`、`scripts/generate-icons.mjs`、`scripts/dev-live.mjs`、`assets/icons/*`、`desktop/*`、`server/*`（删除 `server/index.mjs`）、`src/*`（删除 `src/lib/mcp-client.ts`）、`tests/*`（删除 `tests/mcp-server.test.mjs`，新增 `tests/desktop-server.test.mjs`）；未修改隔壁 `node-canvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `2da8774`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build`（`tsc --noEmit && vite build`）：通过，`dist/app.html` 676.96 kB（gzip 194.39 kB），零外部 CDN 资源依赖。
  - `npm test`：17/17 全部通过（含项目管理、0 节点空白画布、多画布、图片上传封面、SSE、`canvas-bridge-cli.mjs`、CLI 一键接入与删配置重置）。
  - 浏览器真机走查（1280×800）：启动服务页 / 项目空态 / 0 节点画布与工具栏前 3 项顺序 / 设置弹窗自动探测 `agy v1.6.4`、`codex v0.180.0-alpha.5.1`、`claude v2.1.138` 并接入测试通过 / 深浅主题无溢出、零控制台报错。
  - 打包与冒烟：`release/Meon Canvas-1.0.0-arm64.dmg`（107M）、`release/mac-arm64/Meon Canvas.app`（实机启动存活且 `app.asar` ESM 服务健康检查返回 200）、`release/Meon Canvas-1.0.0-win.zip`（116M，含 `Meon Canvas.exe`）；两包均正确解包 `server/canvas-bridge-cli.mjs`。
  - 环境洁净：`~/Documents/MeonCanvas` 未被测试数据污染；临时目录已清理。
