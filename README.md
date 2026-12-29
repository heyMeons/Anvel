<p align="center">
  <img src="./assets/icons/icon.png" alt="Anvel Logo" width="96" height="96" />
</p>

<h1 align="center">Anvel</h1>

<p align="center">
  <strong>/ˈæn.vel/</strong> · 纯本地节点式 AI 图像 Mix 引擎（macOS / Windows）
</p>

<p align="center">
  不是又一个按张卖积分的云端 AI 画布——而是架在<strong>本机已有 Agent CLI 会员</strong>与<strong>明文文件夹</strong>之上的本地图像工作台。<br />
  用节点连线隔离每次生图上下文、用本地像素与超分算力为生成模型兜底；纯黑白 22px 细点阵的低打扰界面把注意力留给画面本身。
</p>

<p align="center">
  <sub>Local-first, node-based AI image Mix studio built on your existing local Agent CLI subscriptions and plain folders—no cloud markup, no bloated chat-history drift.</sub>
</p>

<p align="center">
  <strong><a href="https://github.com/heyMeons/meon-canvas/releases/latest">下载最新版本 (macOS / Windows)</a></strong>
  &nbsp;·&nbsp;
  <a href="#核心工作流">核心工作流</a>
  &nbsp;·&nbsp;
  <a href="#官方内置-skill-商店">Skill 商店</a>
  &nbsp;·&nbsp;
  <a href="#纯本地-5-大-agent-cli-免-key-路由">5 大本地 CLI</a>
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
| **macOS** | `.dmg` 安装镜像（Apple Silicon / M 系列芯片） | **[下载 macOS .dmg](https://github.com/heyMeons/meon-canvas/releases/latest)** |
| **Windows (x64)** | NSIS 安装包 `.exe` · 绿色便携版 `.exe` · 免安装 `.zip` | **[下载 Windows .exe / .zip](https://github.com/heyMeons/meon-canvas/releases/latest)** |
| **后续升级** | 跨平台轻量热更新包（`latest.json` + `.tar.gz`） | 客户端内自动检测、校验并一键重启升级（异常自动回退） |

---

## 从一张素材到 4K 终稿：完整创作闭环

高频 AI 生图与改图长期卡在四个瓶颈里：按张扣费与云端锁死、线性聊天越改越偏越拖越慢、局部改图一动全身，以及创作、精修、选片彼此割裂。在 Anvel 里，这些环节被串成一条零摩擦的本地闭环：

1. **导入素材**：拖图、`⌘/Ctrl+V` 粘贴，或直接把图片丢进项目文件夹即自动入画布。
2. **DAG 分支 Mix**：一张底图同时分叉出多条独立实验线，每条分支只读取显式连入的参考图与指令，彻底隔离历史上下文；支持 `@图N` 缩略图胶囊秒换参考图、`⌘/Ctrl+L` 多图聚合、最高 24 节点的 M×N 交叉实验矩阵，以及「主体零泄露」6 维画面属性反推（姿势、风格、线条、构图、光影、色调独立出线）。
3. **精准可控精修**：多人合影用「识别人物」插槽定向换人或调表情，三层保护确保旁人不串脸；局部瑕疵双击进全屏红圈直出，不退全屏直接拉中轴线对比。
4. **图库选片协同**：顶栏一键切换瀑布流图库，按版本打星标置顶、展开详情栏核对参数与提示词，必要时唤出原生画布 Agent 直接改流、连线并回写成片。
5. **本地去噪与 4K 超分**：右键挂接官方零依赖 Skill，秒级离线清除 GPT 迷宫纹、修正 Banana 偏粉，或用本地 GPU/CPU 引擎真实超分至 2K / 4K。
6. **明文目录归档**：多画板后台并发跑图不串台，所有画布状态、原图与成片都存为普通文件夹，拷走目录即带走整个项目。

全程零云端抽成、免配 API Key——底层直接复用你本机已登录的 5 大 Agent CLI 会员，并以确定性本地像素与超分算力为生成模型兜底。

---

## 核心工作流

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

<table>
  <tr>
    <td width="58%" valign="middle">
      <img src="./docs/assets/04-gallery-inspector.png" alt="画布与图库双视图、右侧检视器与多版本管理" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h3>画布 / 图库双视图与协同 Agent</h3>
      <p>多分支跑出数十张版本后，顶栏一键切至瀑布流图库横评，支持星标置顶、全文检索与 <code>312px</code> 右侧检视器核对像素与提示词，一键定位回画布；右下角原生 Agent 可引用节点直接改流、连线并回写成片。</p>
      <p><sub>底层机制：HEAD 零开销元数据 · 单删续号（删 v2 留 v1/v3 续 v4）与撤销防复原 · 桥接 CLI 操控</sub></p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="42%" valign="middle">
      <h3>文件夹即项目，多画板后台并发</h3>
      <p>每个画板都是本地普通文件夹，支持零拷贝挂载、拖拽整理与置顶，拷走即备份。切走画板时后台继续并发出图与分析，侧边栏树状目录以 5 态实时反馈进度与未读成片，内置跨平台一键增量热更新。</p>
      <p><sub>底层机制：按路径隔离多画板运行时与单 SSE 防串台 · Windows 免提权三层自愈移动 · 双阶段启动校验自动回退</sub></p>
    </td>
    <td width="58%" valign="middle">
      <img src="./docs/assets/07-project-hub-folders.png" alt="明文文件夹即项目工作台与多画板并发树状目录" width="100%" />
    </td>
  </tr>
</table>

---

## 官方内置 Skill 商店

右键画布即可唤出官方零依赖 Skill 节点并连线至任意图片执行——**无需安装 Python、Conda 或任何外部运行环境**。8 项能力分三轨运行：`local-script`（零 CLI 纯本地确定性算力）、`analyze-then-generate`（识图 → 跨模型重绘 → 频率分离锁色）、`prompt`（结构化参数模板）。

<p align="center">
  <img src="./docs/assets/05-skill-store-and-nodes.png" alt="Anvel 8 项官方内置零依赖 Skill 商店与节点实景" width="100%" />
</p>

| Skill 名称 | 执行模式 | 解决的真实痛点 | 核心底层机制 |
| --- | --- | --- | --- |
| **GPT 迷宫纹去噪** `v1.2.0` | `local-script` | 消除 ChatGPT/GPT 多轮生图特有的 4–10px 迷宫纹、2×2 网格、闪光斑与暗部色带 | 纯 JS 编解码 + 2×2 拉普拉斯 + `32×32` 重叠 2D Radix-2 FFT（`peakRatio > 3.6` 保护发丝与文字尖峰）+ 暗部自引导滤波 + IGN 抖动，秒级 0 变色 |
| **材质重生去噪** `v1.3.0` | `analyze-then-generate` | 重构涂抹脏感肌理，同时避免 AI 把电影滤镜洗成平淡白光 | 先识图拆解 5 模块 → 跨模型重绘洁净肌理 → 频率分离将原图低频光场与 `Cb/Cr` 滤镜色温锁回 |
| **表情调节** `v1.0.0` | `prompt` · 可连人物槽 | 精细调整人物情绪，支持多人合影单独改一人且旁人不动 | 喜/怒/哀/乐四轴 `0–100` 权重编译；挂接「识别人物」插槽时自动激活定位蒙版与像素回贴保护 |
| **高清修复** `v2.0.0` | `local-script` | 突破生图 CLI 1K 原生上限，离线真实超分至 2K / 4K | 本地 MIT Real-ESRGAN（通用写实 / 插画动漫 / 极速轻量 3 模型，MoltenVK & Vulkan GPU + 两遍 Lanczos-3）+ `<2ms` 黑图检测与 4 级自愈（含 FP32 安全模式与多核 CPU 兜底） |
| **角色三视图** `v1.1.0` | `prompt` | 单张参考角色一键生成一致性全身设定稿 | 纯白 / 浅灰 / 深灰底 × 自然站立 / A-Pose，横向并排输出正面、侧面、背面全身设定图 |
| **移除背景** `v1.0.0` | `prompt` | 剥离杂乱背景用于商品展陈或二次参考混搭 | 抠取人物或商品主体并保留发丝边缘，替换为纯白 / 浅灰 / 深灰纯色底，可选完全去背或柔和接地影 |
| **GPT 去噪洗图** `v1.1.0` | `prompt` | 按细节保真档位跨模型重绘洗图，杜绝同款 GPT 噪点复发 | 极简干净 / 均衡去噪 / 保留质感 3 档细节策略 + 默认跨模型路由 + `72` 强度颜色锁定 |
| **Banana 偏粉校色** `v1.1.0` | `local-script` | 修复 Nano Banana 多轮改图累积的偏粉色漂，不伤有意改色 | 以原底图为锚点，在 CIE LAB 空间滤除重绘区后按暗/中/亮三区拟合未改区 `(ΔL*, Δa*, Δb*)` 偏移并平滑反向中和 |

> **云端热刷新与硬安全白名单**：8 项 Skill 随包内置 100% 离线可用，并支持从 GitHub Raw / jsDelivr 双源热刷新 `skills-registry/manifest.json`，无需升级客户端即可优化提示词或上新声明式 Skill。系统硬编码 `AUDITED_LOCAL_SCRIPT_IDS = {gpt-demaze-local, banana-color-fix, hd-upscale}` 白名单，严禁远程注入未审计本地脚本或篡改内置本地引擎，且不扫描用户磁盘任意第三方目录。

---

## 纯本地 5 大 Agent CLI 免 Key 路由

Anvel 自动补齐桌面端缺失的 `PATH`（Homebrew / nvm / fnm / Volta / mise / scoop / 受管 npm）并探测本机 CLI，设置页支持一键接入与扫码/浏览器授权。**生图、画面分析、画布 Agent 三角色完全解耦**（例如「豆包 Seedream 生图 + Claude 识图编排」），分析通道支持跨 CLI 失败自动回退。

<p align="center">
  <img src="./docs/assets/06-settings-cli-routing.png" alt="Anvel 设置页 5 大本地 Agent CLI 免 Key 探测与三角色路由" width="100%" />
</p>

| CLI 引擎 | 命令 | 生图 | 识图 | 画布 Agent | 原生分辨率上限与裁剪 | 一键自动安装 | 登录授权方式 |
| --- | --- | :---: | :---: | :---: | --- | --- | --- |
| **Antigravity CLI** | `agy` | ✓ | ✓ | ✓ | `1K`（~1024–1344px） | 官方脚本（免 Node） | 浏览器 Google OAuth |
| **Codex CLI** | `codex` | ✓ | ✓ | ✓ | `1K`（订阅通道原生 1K–1.5K） | 受管 npm `@openai/codex`（需 Node） | 浏览器 ChatGPT OAuth |
| **豆包 CLI (Seedream 5.5)** | `doubao` | ✓ | — | — | `1K`（原生 ~1.5K 无水印：1:1 `1536²`、16:9 `2048×1152`） | 借内置运行时直拉官方包（用户免装 Node/npm） | 设置页内嵌 PNG 二维码，手机豆包扫码即连 |
| **Claude Code** | `claude` | — | ✓ | ✓ | — | 官方脚本（失败自动降级受管 npm） | 浏览器 Anthropic OAuth |
| **Gemini CLI** | `gemini` | — | ✓ | ✓ | — | 受管 npm `@google/gemini-cli`（需 Node） | 一键拉起终端 OAuth 授权 |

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

  subgraph L3["四态工作台"]
    CANVAS["无限画布 · 创作态"]
    LIGHTBOX["全屏标注 · 精修态"]
    GALLERY["图库检视 · 选片态"]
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
  POOL --> CANVAS
  POOL --> LIGHTBOX
  POOL --> GALLERY
  AGENT --> BRIDGE
  CANVAS <--> LIGHTBOX
  CANVAS <--> GALLERY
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

1. 当前安装包内置默认更新源 `heyMeons/meon-canvas`（见 `package.json` 的 `meonUpdate.githubRepo`）。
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
