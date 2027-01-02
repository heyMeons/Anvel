<p align="center">
  <img src="./assets/icons/icon.png" alt="Anvel Logo" width="96" height="96" />
</p>

<h1 align="center">Anvel</h1>

<p align="center">
  <strong>/ˈæn.vel/</strong> · 本地文件夹灵感库 × 节点式无限画布（macOS / Windows）
</p>

<p align="center">
  一款双核心纯本地视觉工作台：<strong>即便拿掉画布，它本身也是一套完整自洽的本地文件夹视觉灵感库</strong>，未来演进亦持续围绕灵感库生长；<br />
  同时架在本机已有 Agent CLI 会员之上，以零抽成的节点式无限画布驱动多图 Mix、局部精修与 4K 超分。纯黑白 22px 细点阵的低打扰界面把注意力留给画面本身。
</p>

<p align="center">
  <sub>Local-first visual inspiration vault &amp; node-based AI Mix canvas—complete on its own as a plain-folder visual library, powered by the local Agent CLI subscriptions you already own.</sub>
</p>

<p align="center">
  <strong><a href="https://github.com/heyMeons/Anvel/releases/latest">下载最新版本 (macOS / Windows)</a></strong>
  &nbsp;·&nbsp;
  <a href="#核心工作流">核心工作流</a>
  &nbsp;·&nbsp;
  <a href="#skill-扩展生态">Skill 生态</a>
  &nbsp;·&nbsp;
  <a href="#纯本地-5-大-agent-cli-一键接入">一键接入 CLI</a>
  &nbsp;·&nbsp;
  <a href="#快速开始">快速开始</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/01-hero-canvas-mix-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/01-hero-canvas-mix-light.png" />
    <img alt="Anvel 无限画布多图 Mix 工作台实机界面" src="./docs/assets/01-hero-canvas-mix-dark.png" width="100%" />
  </picture>
</p>

| 平台 | 安装产物 | 直达下载 |
| --- | --- | --- |
| **macOS** | `.dmg` 安装镜像（Apple Silicon / M 系列芯片） | **[下载 macOS .dmg](https://github.com/heyMeons/Anvel/releases/latest)** |
| **Windows (x64)** | NSIS 安装包 `.exe` · 绿色便携版 `.exe` · 免安装 `.zip` | **[下载 Windows .exe / .zip](https://github.com/heyMeons/Anvel/releases/latest)** |
| **后续升级** | 跨平台轻量热更新包（`latest.json` + `.tar.gz`） | 客户端内自动检测、校验并一键重启升级（异常自动回退） |

---

## 双核心架构：本地灵感库 × 节点式无限画布

视觉资产散落在聊天记录里难找回、云端画布按张计费锁死数据、线性改图越改越偏、创作与选片彼此割裂——Anvel 以同等权重的双核心在本地一次性打通：

| 核心支柱 | 独立价值与核心能力 |
| --- | --- |
| **核心一 · 本地文件夹与视觉灵感库** | **拿掉画布依然完整自洽**（也是持续演进重心）：3D 液态玻璃文件夹工作台、树状目录拖拽整理与双向置顶、图片丢进本地目录即自动同步、瀑布流选片图库、单版本星标与单删续号、属性检视器，以及多画板后台并发 5 态感知。 |
| **核心二 · 节点式无限画布与本地算力** | **零云端抽成、免配 API Key**：小白一键接入本机 5 大 Agent CLI 会员，用强类型 DAG 隔离上下文，提供多图 Mix、6 维属性反推、多人物三层防串脸、全屏红圈直出与中轴线对比，以及可持续扩展的云端热拉 Skill 与本地 2K/4K 超分。 |

**从素材入库到 4K 终稿的 6 步闭环**：
1. **入库归档**：拖图、`⌘/Ctrl+V` 粘贴或直接把图丢进本地文件夹，自动入库并保留清晰目录层级。
2. **DAG 分支 Mix**：一图分叉多条独立实验线（不带冗余历史），支持 `@图N` 胶囊换图、`⌘/Ctrl+L` 多图聚合、最高 24 节点的 M×N 交叉矩阵与「主体零泄露」6 维属性反推。
3. **精准局部精修**：合影用「识别人物」插槽定向换人或调表情，三层保护不串脸；局部瑕疵双击全屏画红圈直出，原地拉中轴线对比。
4. **图库选片协同**：一键切到瀑布流图库打星标置顶、在详情栏核对像素与提示词，随时唤出画布 Agent 直接改流连线。
5. **本地去噪与 4K 超分**：右键挂接零依赖 Skill，秒级离线清除 GPT 迷宫纹、修正 Banana 偏粉，或本地超分至 2K / 4K。
6. **并发推进与带走**：多画板后台并发不串台，拷走普通文件夹即带走全部素材、画布与成片。

---

## 核心工作流

<table>
  <tr>
    <td width="58%" valign="middle">
      <img src="./docs/assets/07-project-hub-folders.png" alt="3D 液态玻璃文件夹视觉灵感库与多画板并发树状目录" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h3>本地文件夹灵感库，多画板并发</h3>
      <p>即便不打开画布，它本身也是完整的本地视觉灵感库：3D 玻璃文件夹工作台支持零拷贝挂载、树状拖拽整理与双向置顶，图片丢进目录即自动同步。切板时后台持续并发出图与分析，侧边栏以 5 态反馈进度并内置增量热更新。</p>
      <p><sub>底层机制：明文目录隔离多画板运行时与单 SSE 防串台 · Windows 免提权三层自愈移动 · 双阶段启动回退</sub></p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="42%" valign="middle">
      <h3>画布 / 图库双视图与协同 Agent</h3>
      <p>灵感库与画布一键互切：图库以瀑布流汇总全板作品，支持单版本星标置顶、全文检索与 <code>312px</code> 右侧检视器核对像素与提示词，一键定位回画布；右下角原生 Agent 可引用节点直接改流、连线并回写成片。</p>
      <p><sub>底层机制：HEAD 零开销元数据 · 单删续号（删 v2 留 v1/v3 续 v4）与撤销防复原 · 桥接 CLI 操控</sub></p>
    </td>
    <td width="58%" valign="middle">
      <img src="./docs/assets/04-gallery-inspector.png" alt="画布与图库双视图、右侧检视器与多版本管理" width="100%" />
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="58%" valign="middle">
      <img src="./docs/assets/02-portrait-detect-slots.png" alt="多人物识别框选与插槽高亮防串改" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h3>多人物识别框选，换人不串脸</h3>
      <p>多人合影只想换其中 1–2 人或调单人表情，靠改提示词碰运气极易串脸。选中图片浮现 5 项定向预设，点「识别人物」自动框出最多 6 人并生成独立插槽，画框与插槽悬停联动高亮，连入替换图或四轴「表情调节」即重编坐标指令。</p>
      <p><sub>底层机制：512px 代理识图与缓存 · 坐标硬锁与定位蒙版 · Voronoi / 人脸硬屏蔽 / NCC 回贴</sub></p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="42%" valign="middle">
      <h3>全屏红圈直出与中轴线对比</h3>
      <p>放大审图发现穿帮、多指或局部瑕疵时，不必退回画布建节点重新连线。画布或图库双击进 <code>0.25x–8x</code> 全屏精修室，用信号红画笔圈出目标区、底栏一句话回车直出；成片落为新版本且不退全屏，自动展开中轴线前后对比。</p>
      <p><sub>底层机制：[0..1] 归一化高频采样轨迹 · 原图 @图1 + 标注指引 @图2 双图直出 · 落盘 .guides/ 防 CLI 误捕</sub></p>
    </td>
    <td width="58%" valign="middle">
      <img src="./docs/assets/03-lightbox-annotate-compare.png" alt="全屏红圈标注直出生图与中轴线前后对比" width="100%" />
    </td>
  </tr>
</table>

---

## Skill 扩展生态

右键画布即可唤出 Skill 节点并连线至任意图片。**它不止于首批内置的 8 项开箱能力，而是一套可持续生长的可插拔能力底座**——面向未来不断接入新的像素算法、超分引擎与专项工作流，全程零 Python、零手工配环境。

<p align="center">
  <img src="./docs/assets/05-skill-store-and-nodes.png" alt="Anvel Skill 扩展商店与画布节点实景" width="100%" />
</p>

- **不止内置 8 项，持续扩展的三轨能力底座**：首批能力涵盖 `local-script`（离线 2K/4K Real-ESRGAN 超分、GPT 频域去迷宫纹、Banana CIE LAB 偏粉校色）、`analyze-then-generate`（识图重构肌理并频率分离锁回原图滤镜）与 `prompt`（可挂人物插槽的四轴表情调节、角色三视图、三色纯底移除背景、跨模型洗图，完整清单见 [`skills-registry/manifest.json`](./skills-registry/manifest.json)），后续无需改架构即可持续扩充更多边界工具。
- **免客户端发版的云端热拉与安全白名单**：基线能力 100% 离线可用；客户端同时支持从 GitHub Raw / jsDelivr 双源热拉最新清单，免升级客户端即可优化指令或上新声明式 Skill。系统硬编码 `AUDITED_LOCAL_SCRIPT_IDS` 安全白名单，严禁远程注入未审计本地脚本，且不扫描用户磁盘任意目录。
- **重型依赖按需自动加载与自愈**：首次调用本地 2K/4K 超分等重型能力时，客户端自主下载、校验并缓存对应 MIT 运行时（完成后永久离线零额度），并内置 `<2ms` 黑图检测与 4 级自愈（自动降级 FP32 安全模式或多核 CPU 兜底）。

---

## 纯本地 5 大 Agent CLI 一键接入

无需复制 API Key，也无需背诵复杂终端命令——**非开发小白同样可以零门槛上手**。打开设置页，Anvel 自动修复桌面端缺失的 `PATH`（Homebrew / nvm / fnm / Volta / mise / scoop / 受管 npm）并探测本机状态；点一次**「一键接入」**即可自动完成安装与授权（**豆包 CLI 借内置运行时免装 Node/npm 直装，并在设置页内嵌高清二维码手机扫码即连**，其余引擎自动安装并拉起浏览器或终端完成 OAuth）。**生图、识图、画布 Agent 三角色独立路由并自动择优**，分析通道支持跨 CLI 失败自动回退。

<p align="center">
  <img src="./docs/assets/06-settings-cli-routing.png" alt="Anvel 设置页 5 大本地 Agent CLI 一键接入与三角色路由" width="100%" />
</p>

| CLI 引擎 | 命令 | 生图 | 识图 | 画布 Agent | 原生分辨率上限 | 小白一键接入与登录 |
| --- | --- | :---: | :---: | :---: | --- | --- |
| **豆包 CLI (Seedream 5.5)** | `doubao` | ✓ | — | — | `1K`（原生 ~1.5K 无水印：1:1 `1536²`、16:9 `2048×1152`） | 借内置运行时直装（用户免装 Node/npm）→ **设置页内嵌二维码扫码即连** |
| **Antigravity CLI** | `agy` | ✓ | ✓ | ✓ | `1K`（~1024–1344px） | 官方脚本自动安装（免 Node）→ 拉起浏览器 Google OAuth |
| **Codex CLI** | `codex` | ✓ | ✓ | ✓ | `1K`（订阅通道原生 1K–1.5K） | 受管 npm 自动安装（需 Node）→ 拉起浏览器 ChatGPT OAuth |
| **Claude Code** | `claude` | — | ✓ | ✓ | — | 官方脚本自动安装（失败降级 npm）→ 拉起浏览器 Anthropic OAuth |
| **Gemini CLI** | `gemini` | — | ✓ | ✓ | — | 受管 npm 自动安装（需 Node）→ 一键拉起终端 OAuth 授权 |

**关键工程优化**：
- **消除编程向 CLI 废话延迟（极速透传 + Early-Capture）**：AGY 禁止多余读文件与总结，每 `250ms` 监控产物稳定即截断中止；Codex 降档 `model_reasoning_effort="low"` 并屏蔽无关 MCP，参考图走 `-i` 直传加并发防抢图；豆包以 `seed-lite-7b` 透传生图，仅从聚合完整流提取下载链接、过滤参考图并后台自动清会话。
- **分辨率真话机制**：前后端共享 `PROVIDER_SPECS.supportedResolutions`，UI 自动隐藏模型不支持的 2K/4K 档位并在服务端二次裁剪，真 2K/4K 统一交给本地「高清修复」超分。
- **Windows 零 `cmd.exe` 提示词损毁**：静态解析 Windows `.cmd/.bat` shim，直接以内置 Node（`ELECTRON_RUN_AS_NODE=1`）或目标 `.exe` 拉起子进程，彻底避免中文、多行与引号提示词被批处理外壳破坏。

---

## 系统架构与模块咬合

```mermaid
flowchart TB
  subgraph L1["底层燃料"]
    CLI["5 大本地 CLI 路由"]
    PIXEL["纯 JS 像素修复引擎"]
    ESRGAN["本地 GPU / CPU 超分"]
  end

  subgraph L2["核心引擎与并发服务"]
    DAG["DAG 上下文与 6 维反推"]
    POOL["多画板隔离运行时池"]
    BRIDGE["画布桥接 CLI"]
  end

  subgraph L3["双核心工作台 · 本地灵感库 × 无限画布"]
    VAULT["3D 文件夹灵感库"]
    GALLERY["图库选片与检视器"]
    CANVAS["节点式无限画布"]
    LIGHTBOX["全屏标注与对比"]
    AGENT["原生协同 Agent"]
  end

  subgraph L4["本地存储与桌面外壳"]
    FS["明文项目目录"]
    OTA["双阶段热更新外壳"]
  end

  CLI --> DAG
  PIXEL --> DAG
  ESRGAN --> DAG
  DAG --> POOL
  CLI --> BRIDGE
  BRIDGE --> POOL
  POOL --> VAULT
  POOL --> GALLERY
  POOL --> CANVAS
  POOL --> LIGHTBOX
  AGENT --> BRIDGE
  VAULT <--> GALLERY
  GALLERY <--> CANVAS
  CANVAS <--> LIGHTBOX
  POOL <--> FS
  OTA -.-> POOL
```

> 本地服务仅监听 `127.0.0.1` 随机端口并校验 48-hex Token，`boardRuntimes` 按画板路径隔离运行（LRU 24 空闲上限，活跃画板永不驱逐），单一 `/api/events` SSE 绑定 `boardPath` 广播；外部 Agent 通过 `asarUnpack` 解包的 `canvas-bridge-cli.mjs` 实时读写画布。

### 明文目录结构（拷走即带走全部资产）

```text
<任意本地工作区>/
├── config.json                  # CLI 接入状态与「生图 / 识图 / Agent」三角色路由
├── projects.json                # 顶级项目目录挂载与置顶注册表
└── <项目或嵌套文件夹>/
    └── <画板文件夹>/
        ├── canvas.json          # 节点拓扑、连线、版本续号与 dismissedFiles
        ├── uploads/             # 上传原图（散落根目录图片也会自动同步入画布）
        ├── outputs/             # 生图与 Skill 产出成片（PNG / JPEG）
        └── .meon/               # 隐藏元数据：subject-cache.json / jobs/.guides / chats / logs
```

### 代码仓库结构

```text
assets/          主 Logo 原图与全平台应用图标 (icon.png / icon.icns / icon.ico)
desktop/         Electron 防变砖启动器 (boot.mjs)、主进程 (main.mjs)、热更新引擎 (updater.mjs) 与预加载桥接
src/             React 19 + @xyflow/react + Zustand 无限画布前端、全屏标注室、图库检视器与 WebGL2 开屏动效
server/          零第三方运行时依赖的 Node.js 本地服务、多画板并发池、5 大 CLI 适配器、纯 JS 像素与超分引擎
skills-registry/ 官方声明式 Skill 清单源 (manifest.json)，供离线内置与云端白名单热刷新
docs/assets/     README 实机演示截图资源（含深浅双模 Hero 与核心流程实拍）
site/            独立静态产品官网（零构建依赖，可直接静态托管或本地打开）
scripts/         图标生成、超分运行时补丁、热更新包构建与 GitHub Release 发布脚本
tests/           node --test 自动化单元测试与集成测试套件（6 套件 63 条用例）
```

---

## 快速开始

源码本地开发与构建需要 **Node.js 22+**：

```bash
npm install
npm run dev:desktop
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run icons` | 从 `assets/icons/logo-source.jpg` 一键生成全平台图标与前端徽标 |
| `npm run build` | TypeScript 类型检查（`tsc --noEmit`）+ Vite 单文件打包（`dist/app.html`） |
| `npm test` | 运行全套自动化测试（`node --test tests/*.test.mjs`，实测 **63/63** 全通过） |
| `npm run server` | 独立启动本地 HTTP/SSE 服务（适合浏览器联调） |
| `npm run desktop` | 构建并启动标准桌面端 |
| `npm run dev:desktop` | 构建并以开发模式（`MEON_DEV=1`）启动 Electron 桌面端 |
| `npm run dev:live` | 启动前端热监听 + 桌面端联调环境 |
| `npm run dist:mac` | 打包 macOS `.app` 与 `.dmg` |
| `npm run dist:win:zip` | 打包 Windows x64 免安装 `.zip`（支持在 macOS 跨平台打包） |
| `npm run dist:win` | 打包 Windows x64 NSIS 安装包、绿色便携版与 `.zip` |
| `npm run dist:update` | 构建跨平台轻量热更新包（`release/updates/latest.json` + `.tar.gz`） |
| `npm run release:publish` | 构建并发布至 GitHub Releases（支持 `--repo owner/repo`、`--dry-run`） |

### 测试基线（63 / 63 全通过）

| 测试套件 | 用例数 | 核心验证范围 |
| --- | :---: | --- |
| `tests/analysis.test.mjs` | 6 | 6 维主体零泄露识图指令、流式 JSON 提取、通道隔离与引擎优先级 |
| `tests/dag.test.mjs` | 11 | DAG 环检测、拓扑分层并发、自动布局、多插槽排序与分辨率透传裁剪 |
| `tests/desktop-server.test.mjs` | 12 | 明文目录与 `projects.json` 挂载、多画板隔离、拖拽移动、星标、`moveDirSafeSync` 免提权自愈、`HEAD /api/board/asset` 与单删续号 |
| `tests/providers.test.mjs` | 12 | 5 大 CLI 探测/接入、AGY/Codex 早捕获、豆包扫码与流防截断、分析容错回退 |
| `tests/skills.test.mjs` | 16 | 纯 JS 编解码、GPT 频域去噪、锁色、Banana LAB 校色、云端白名单、5 人单槽回贴与四轴表情、超分 2K/4K 与黑图自愈 |
| `tests/updater.test.mjs` | 6 | Semver/URL 校验、POSIX ustar 防穿越、SHA-256 校验、双阶段启动回退与更新日志 |

### 推送新版本（GitHub Releases 自动热更新）

1. 当前安装包内置默认更新源 `heyMeons/Anvel`（见 `package.json` 的 `meonUpdate.githubRepo`）。
2. 迭代发版时同步更新 `package.json` 的 `version`，并在根目录 `release-notes.json` 顶部追加面向用户的版本简介（含 `version / date / title / summary / highlights`），随后推送 `v*` 标签：
   ```bash
   git tag v1.20.0
   git push origin v1.20.0
   ```
   GitHub Actions（`.github/workflows/build-release.yml`）会在 Ubuntu / Windows / macOS 三端执行全套测试，自动发布跨平台热更新包（`latest.json` + `.tar.gz`）及新版 macOS `.dmg` 与 Windows `.exe / .zip`。
3. 已安装客户端检测到新版本后右下角弹出提示，点击 **「立即更新」** 即可经 SHA-256 校验、原子切换并重启升级；若新包未能就绪启动，自动拉黑并回退至上一可用版本或内置基线。

---

## 当前限制与前提

以下是当前版本的真实前提与边界：

1. **依赖本机已购/已登录的 CLI 账号**：Anvel 不提供云端算力或免费额度。生图至少需接入 `agy`、`codex`、`doubao` 之一；`claude` 与 `gemini` 暂不支持直接生图，`doubao` 暂不支持识图与画布 Agent。
2. **生图 CLI 原生分辨率上限**：3 款生图 CLI 原生输出均在 1K–1.5K 区间，真正 2K（2048px）/ 4K（4096px）输出需通过内置「高清修复」本地超分完成。
3. **首次超分需联网拉取运行时**：首次运行「高清修复」会从 GitHub Releases 自动下载约 44–49MB 的 MIT 超分运行时并校验完整性，缓存后永久离线可用；若无可用 Vulkan 显卡降级多核 CPU，4K 耗时显著高于 GPU。
4. **运行环境、平台与开源签名**：一键安装 Codex / Gemini CLI 依赖本机已装 Node.js/npm（豆包、AGY、Claude 免用户自装 Node）；源码开发需 Node.js 22+；目前提供 macOS `.dmg` 与 Windows x64 `.exe / .zip`（暂无 Linux 桌面包）；开源 CI 产物未购买商业签名或 Apple 公证（macOS 为 ad-hoc 签名），首次打开可能需在系统安全提示中手动放行。
5. **像素引擎与单图规格边界**：纯 JS 像素修复与锁色当前仅支持 **PNG / JPEG**（不支持直接对 WebP 做像素修复）；「移除背景」为替换为纯白 / 浅灰 / 深灰纯色底，不直出 Alpha 透明 PNG；单图读写上限 **25MB**；涉及 Electron 桌面外壳升级（`minShellVersion` 变更）时需手动覆盖安装新版完整包。
6. **重型 CLI 首次探测耗时**：若本机装有体积较大的内嵌 CLI（如 300MB+ ChatGPT 内嵌 `codex`），首次冷启动探测版本可能需要数秒，重试或系统文件缓存预热后即恢复秒级响应。

---

<details>
<summary><strong>为什么叫 Anvel？（Angel × Devil 的品牌故事、双角入环与创意 Mix 哲学）</strong></summary>

<br />

**Anvel**（读音 `/ˈæn.vel/`）是由 **Angel（天使）** 与 **Devil（恶魔）** 提炼重组的 5 字母原创品牌词。它不只是一个名字，也准确映射了无限画布的底层气质——**把两种截然不同的基因融合重组，生出第三种自带张力的新形态**。

### 1. 拼写与图标同构的「空间嵌套」

- **双词根凝练重组**：提取 `Angel` 与 `Devil` 的核心音节，摒弃生硬拼接，压缩为一个浑然一体的 5 字母新词。
- **与图形同构的字母逻辑**：将 `Devil` 中最具辨识度与锐度的字母 **`v`**，精准嵌入 `Angel` 的首尾结构之中（**`An` + `v` + `el`**）——在文字层面直接呼应标志中 **「恶魔双角嵌入天使光环」** 的互锁构成。
- **去字面化的克制感**：尾音从 `-vil` 微调为 `-vel`，既巧妙避开 `evil`（邪恶）的直白负面联想与 `anvil`（铁砧）的既定词义，又保留西方天使命名中经典的神圣后缀 `-el`（如 Michael、Gabriel），克制、留白而耐人寻味。

### 2. 天使 × 恶魔：无限画布的「创意 Mix」哲学

| 维度 | 品牌意象 | 在 Anvel 无限画布中的映射 |
| --- | --- | --- |
| **Angel（天使）** | 秩序、光亮、理性与守护 | 纯本地明文存储、零云端锁死、节点级上下文隔离、守护原图构图与光影滤镜，以及复用已有会员避免重复付费的克制理性 |
| **Devil（恶魔）** | 直觉、锋芒、叛逆与突破 | 打破线性对话框的束缚，用自由节点连线把不同图像、角色、风格与 Skill 大胆碰撞混搭，释放跳出常规的视觉张力 |
| **An + v + el（融合）** | 尖角嵌入光环、对立共生 | **创意 Mix 的本质**：把 A 图的骨架秩序与 B 图的锋芒灵感连在一起，让「控制」与「破界」在同一块画布上无缝共生，混合生成前所未有的新画面 |

### 3. 品牌落点与舞台灵感

| 维度 | 特点 |
| --- | --- |
| **黄金字长** | 5 个字母紧凑平衡，无论是桌面图标下方还是独立字标（Wordmark），视觉重心都非常稳定 |
| **视觉通感** | 字母 `v` 位于视觉中心自带尖角转折，整体线条流畅平滑，与深底流光、双角入环的视觉体系高度契合 |
| **发音干脆** | 读音 `/ˈæn.vel/`，短促顺滑、无生僻音节，兼具现代科技感与国际化听感 |

> **舞台灵感注脚**：Anvel 的部分美学意象亦源于 [【TF家族】2026新年音乐会「荣耀」：《来自天堂的魔鬼》纯享版（DAY2）](https://www.bilibili.com/video/BV1h1kcBfEuJ/)（`BV1h1kcBfEuJ`）——舞台以暗调光影、阶梯钢琴与黑白双色编排演绎「来自天堂的魔鬼」，呼应 Anvel（Angel × Devil）对立共生的创作精神。

</details>

---

## License

[MIT](./LICENSE)（内置调用的本地 Real-ESRGAN v2 运行时同为 MIT 许可）。

Made by Meon · [meon.uno](https://meon.uno)
---

Made by **[Meon (吴迪)](https://meon.uno/)** · [Meon Lab](https://meon.uno/lab/) · [Clients](https://meon.uno/clients/)
