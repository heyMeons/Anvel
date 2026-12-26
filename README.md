# Meon Canvas

纯本地桌面端节点式 AI 图像创作无限画布（支持 macOS 与 Windows）。

> Local-first, node-based infinite canvas for AI image workflows, powered by your local Agent CLIs. Zero cloud lock-in, folder-as-project storage, and cross-platform one-click updates via GitHub Releases.

## 核心特性

- **文件夹即项目（Local-First）**：所有画板、原图资产、生成版本、画面分析与对话记录均以明文文件保存在你指定的本地目录，不依赖任何云端账号或数据库。
- **节点式无限画布**：支持图片节点、提示词节点、多图参考连线、预设改图插槽（替换人物 / 衣服 / 发型 / 动作 / 滤镜 / 高清修复 / 三视图）、自动整理布局与全屏滚轮缩放/拖拽预览。
- **纯本地多 Agent CLI 接入**：自动探测本机已安装的 Antigravity (`agy`)、Codex (`codex`)、Claude Code (`claude`)、Gemini CLI (`gemini`)，无需复制 API Key，按角色自由路由生图、画面分析与画布 Agent。
- **双端跨平台一键热更新**：基于 GitHub Releases 分发约 `300 KB` 的轻量更新包（`latest.json` + `.tar.gz`），支持 SHA-256 校验、外部目录原子切换、双阶段启动防变砖回退与右下角通知弹窗一键升级（macOS 与 Windows 通用，不破坏应用签名）。

## 快速开始

需要 Node.js 22+：

```bash
npm install
npm run dev:desktop
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run build` | TypeScript 类型检查 + Vite 单文件打包 (`dist/app.html`) |
| `npm test` | 运行全套自动化测试 (`node --test`) |
| `npm run server` | 独立启动本地 HTTP/SSE 服务（适合浏览器联调） |
| `npm run dist:mac` | 打包 macOS `.app` 与 `.dmg` |
| `npm run dist:win:zip` | 打包 Windows 免安装 `.zip`（支持在 macOS 跨平台打包） |
| `npm run dist:win` | 打包 Windows NSIS 安装包、便携版与 `.zip` |
| `npm run dist:update` | 构建跨平台轻量热更新包 (`release/updates/latest.json` + `.tar.gz`) |
| `npm run release:publish` | 构建并发布至 GitHub Releases（支持 `--repo owner/repo`、`--dry-run`） |

## 推送新版本（GitHub Releases 自动更新）

1. 在 `package.json` 的 `meonUpdate.githubRepo` 中填写你的公开仓库（如 `yourname/meon-canvas`），然后打一次初始桌面包分发给 macOS / Windows 端。
2. 后续迭代更新时，只需更新 `package.json` 的 `version` 并推送 tag：
   ```bash
   git tag v1.15.0
   git push origin v1.15.0
   ```
   GitHub Actions 会自动在 ~1 分钟内生成并发布 `latest.json` 与 `meon-canvas-bundle-1.15.0.tar.gz`，同时附加新版 macOS `.dmg` 与 Windows 安装包。
3. 远端已安装的 macOS / Windows 客户端检测到新版本后，右下角自动弹出更新提示，点击 **「立即更新」** 即可下载校验、解压并自动重启升级。

> 注：也可在应用内「设置 → 目录与服务 → 软件更新 → 更新源」中手动填写任意 GitHub 仓库（`owner/repo`）或自定义 `latest.json` 地址。

## 项目结构

```text
desktop/    Electron 防变砖启动器 (boot.mjs)、主进程 (main.mjs)、更新引擎 (updater.mjs) 与预加载桥接
src/        React 19 + @xyflow/react + Zustand 无限画布前端
server/     零第三方依赖 Node.js 本地 HTTP/SSE 服务与纯文件存储引擎
scripts/    图标生成、热更新包构建与 GitHub Release 发布脚本
tests/      自动化单元测试与集成测试
```

## License

[MIT](./LICENSE)
