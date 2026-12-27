<p align="center">
  <img src="./assets/icons/icon.png" alt="Anvel Logo" width="128" height="128" />
</p>

<h1 align="center">Anvel</h1>

<p align="center">
  <strong>/ˈæn.vel/</strong> · 纯本地桌面端节点式 AI 图像创作无限画布（macOS / Windows）
</p>

<p align="center">
  复用你已有的本地 Agent 会员账号免费畅用无限画布，告别上下文臃肿与高昂按张计费，以所见即所得的节点连线感受图像 Mix 的创作张力。
</p>

> Local-first, node-based infinite canvas for AI image workflows. Reuse the local Agent CLI subscriptions you already pay for—eliminate bloated chat-history latency, visually mix images node-to-node, and keep every project as plain local folders.

---

## 为什么做 Anvel？

1. **打破生图额度门槛，大幅降低创作成本**
   市面上绝大多数节点式 AI 画布采用按张计费或高额积分订阅，让许多想体验无限画布工作流的创作者望而却步。Anvel 不收平台抽成、不强制另购 API 额度，直接调用你**自己已经购买的本地 Agent CLI 会员账号**（Antigravity、Codex、Claude Code、Gemini CLI）及其内置生图模型，让有额度焦虑的用户也能低成本畅用无限画布。
2. **上下文精准隔离，解决越改越慢的顽疾**
   在传统线性对话框里反复改图，每一轮都会把整段历史对话和旧图塞进上下文——不仅容易互相干扰、越改越偏，更会导致每次生图的等待时间越拖越长。Anvel 以无限画布作为载体，将每次生成拆解为独立节点与显式连线：发给模型的只有当前直连的参考图与指令，彻底卸下冗余历史上下文包袱，让每一次出图都更轻快、更可控。
3. **所见即所得的“Mix 混搭”创作体验**
   把一张图的场景氛围和另一张图的人物、服装、发型、动作或风格直接连线融合，所有参考关系、分支实验与前后对照都在画布上一目了然，让你从视觉上直观感受到多图 Mix、碰撞出新作品的创作感。

---

## 为什么叫 Anvel？

**Anvel**（读音 `/ˈæn.vel/`）是由 **Angel（天使）** 与 **Devil（恶魔）** 提炼重组的 5 字母原创品牌词。它不只是一个名字，也准确映射了我们无限画布的底层气质——**把两种截然不同的基因融合重组，生出第三种自带张力的新形态**。

### 1. 拼写与标志同构的「空间嵌套」

- **双词根凝练重组**：提取 `Angel` 与 `Devil` 的核心音节，摒弃生硬拼接，压缩为一个浑然一体的 5 字母新词。
- **与图形同构的字母逻辑**：将 `Devil` 中最具辨识度与锐度的字母 **`v`**，精准嵌入 `Angel` 的首尾结构之中（**`An` + `v` + `el`**）——在文字层面直接呼应了标志中 **「恶魔之角嵌入天使光环」** 的互锁视觉构成。
- **去字面化的克制感**：尾音从 `-vil` 微调为 `-vel`，既巧妙避开了 `evil`（邪恶）的直白负面联想与 `anvil`（铁砧）的既定词义，又保留了西方天使命名中经典的神圣后缀 `-el`（如 Michael、Gabriel），克制、留白而耐人寻味。

### 2. 天使 × 恶魔：无限画布的「创意 Mix」哲学

| 维度 | 品牌意象 | 在 Anvel 无限画布中的映射 |
| --- | --- | --- |
| **Angel（天使）** | 秩序、光亮、理性与守护 | 纯本地明文文件夹存储、零云端锁死、节点级上下文隔离、守护原图构图/光影/滤镜氛围，以及复用已有会员避免重复付费的克制理性 |
| **Devil（恶魔）** | 直觉、锋芒、叛逆与突破 | 打破线性对话框的束缚，用自由节点连线把不同图像、角色、风格与 Skill 大胆碰撞混搭，释放跳出常规的视觉张力 |
| **An + v + el（融合）** | 尖角嵌入光环、对立共生 | **创意 Mix 的本质**：正如把 A 图的骨架秩序与 B 图的锋芒灵感连在一起，Anvel 让“控制”与“破界”在同一块画布上无缝共生，混合生成前所未有的新画面 |

### 3. 品牌落点特征

| 维度 | 特点 |
| --- | --- |
| **黄金字长** | 5 个字母紧凑平衡，无论是桌面图标下方还是独立字标（Wordmark），视觉重心都非常稳定 |
| **视觉通感** | 字母 `v` 位于视觉中心自带尖角转折，整体线条流畅平滑，与深底流光、光环双角互锁的视觉体系高度契合 |
| **发音干脆** | 读音 `/ˈæn.vel/`，短促顺滑、无生僻音节，兼具现代科技感与国际化听感 |

---

## 核心特性

- **文件夹即项目（Local-First）**：所有画板、原图资产、生成版本、画面分析与对话记录均以明文文件保存在你指定的本地目录，不依赖任何云端账号或数据库，拷走目录即带走整个项目。
- **节点式无限画布与精准改图**：
  - 支持图片节点、提示词节点、多图参考连线、自动整理布局、节点右下角锁比例自由缩放，以及全屏滚轮缩放/拖拽与中轴线前后对比预览。
  - 输入框内 `@图1` / `@图2` 支持直接点击弹出切换器，秒换引用参考图。
  - 内置「替换人物 / 替换衣服 / 替换发型 / 替换动作 / 复刻滤镜」预设流；其中「替换人物」支持自动识别多人物并框选人脸/人形，连线插槽实时高亮对应目标，自带画板级缓存与极速直传通道。
- **官方内置零依赖 Skill 商店**：右键画布即可唤出 Skill 节点并连线至任意图片执行——内置 **ChatGPT 去噪（材质重绘 / 频域去纹）**、**Banana 偏色修复**、**高清修复**、**角色三视图** 等校验通过的原生能力，纯本地算法与模型协同，无需用户额外配 Python 或外部依赖。
- **纯本地多 Agent CLI 自动接入**：自动探测本机已安装的 Antigravity (`agy`)、Codex (`codex`)、Claude Code (`claude`)、Gemini CLI (`gemini`)，无需复制 API Key，按角色自由路由生图、画面分析与右侧画布 Agent。
- **双端跨平台一键热更新**：基于 GitHub Releases 分发轻量更新包（`latest.json` + `.tar.gz`），支持 SHA-256 校验、外部目录原子切换、双阶段启动防变砖回退与右下角通知弹窗一键升级（macOS / Windows 通用，不破坏应用签名）。

---

## 快速开始

需要 Node.js 22+：

```bash
npm install
npm run dev:desktop
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run icons` | 从 `assets/icons/logo-source.jpg` 一键生成全平台图标与前端徽标 |
| `npm run build` | TypeScript 类型检查 + Vite 单文件打包 (`dist/app.html`) |
| `npm test` | 运行全套自动化测试 (`node --test`) |
| `npm run server` | 独立启动本地 HTTP/SSE 服务（适合浏览器联调） |
| `npm run dist:mac` | 打包 macOS `.app` 与 `.dmg` |
| `npm run dist:win:zip` | 打包 Windows 免安装 `.zip`（支持在 macOS 跨平台打包） |
| `npm run dist:win` | 打包 Windows NSIS 安装包、便携版与 `.zip` |
| `npm run dist:update` | 构建跨平台轻量热更新包 (`release/updates/latest.json` + `.tar.gz`) |
| `npm run release:publish` | 构建并发布至 GitHub Releases（支持 `--repo owner/repo`、`--dry-run`） |

## 推送新版本（GitHub Releases 自动更新）

1. 当前安装包内置默认更新源 `heyMeons/meon-canvas`（见 `package.json` 的 `meonUpdate.githubRepo`）。
2. 后续迭代更新时，更新 `package.json` 的 `version` 并推送 tag：
   ```bash
   git tag v1.16.0
   git push origin v1.16.0
   ```
   GitHub Actions 会自动生成并发布 `latest.json` 与增量更新包，同时附加新版 macOS `.dmg` 与 Windows 安装包。
3. 远端已安装的 macOS / Windows 客户端检测到新版本后，右下角自动弹出更新提示，点击 **「立即更新」** 即可下载校验、解压并自动重启升级（也可在「设置 → 目录与更新」中手动检查更新）。

## 项目结构

```text
assets/     主 Logo 原图与全平台应用图标 (icon.png / icon.icns / icon.ico)
desktop/    Electron 防变砖启动器 (boot.mjs)、主进程 (main.mjs)、更新引擎 (updater.mjs) 与预加载桥接
src/        React 19 + @xyflow/react + Zustand 无限画布前端与 WebGL2 液态开屏动效
server/     零第三方依赖 Node.js 本地 HTTP/SSE 服务、纯文件存储引擎与纯 JS 像素修复引擎
scripts/    图标生成、热更新包构建与 GitHub Release 发布脚本
tests/      自动化单元测试与集成测试
```

## License

[MIT](./LICENSE)
