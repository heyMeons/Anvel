# 变更记录 (CHANGES.md)

## 2027-01-02 17:23 — 发布 Anvel `v1.19.4`（更新版本日志并推送 `main` 与发版标签）
- **改动步骤**：① 同步递增 `package.json` 与 `package-lock.json` 版本号至 `1.19.4`；② 在 `release-notes.json` 顶部追加 `1.19.4` 更新说明（Foldap 3 画板毛玻璃文件夹、动态三封面、画板内设封面全入口与末尾原地新建）；③ 构建测试通过后提交并推送 `origin/main` 与标签 `v1.19.4`，触发 GitHub Actions 跨平台安装包与热更新包构建。
- **涉及范围**：`package.json`、`package-lock.json`、`release-notes.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `953e3a0`；发版标签 `v1.19.4`（发版提交见最新 `git log -n 1`）。
- **验证结果**：`npm run build`、`npm test`（含 `release-notes.json` 嵌入校验）与 `git ls-remote` 远端核验通过后推送。

## 2027-01-02 17:19 — 重构「新建文件夹」卡片位置与 Foldap 原地表单视觉（移至末尾、去噪与连续虚实轮廓）
- **改动步骤**：
  1. `src/components/ProjectHub.tsx`：将 `FolderCreateCard` 移至所有文件夹末尾（位于 `regularFolders.map(...)` 之后），移除 `allowPickBaseDir`/`defaultBaseDir` 传参，占位符精简为「文件夹名称」。
  2. `src/components/FolderCreateCard.tsx`：彻底移除顶部「输入名称后回车创建」引导文案、右上角溢出的「默认目录」标签及静息态副文案；静息态还原 `+` 垂直叠于「新建文件夹」上方；将轮廓拆分至底层填充/实边 SVG（`z-index: 1`）与顶层连续虚线轮廓 SVG（`z-index: 7; pointer-events: none`），根治展开态半虚半实断层。
  3. `src/styles/app.css`：重写 `.mc-fold-create-*` 样式（前袋 `min-height: 58%` 与相邻文件夹齐平、`42px` 无边框柔灰凹槽输入框、`40px` 等宽圆角双按钮、`22px/14px/12px` 同心圆角、浅色禁用态 `#C8C8C8` 配白字、输入后虚线淡出并点亮纯黑/纯白主按钮）。
- **涉及范围**：`src/components/ProjectHub.tsx`、`src/components/FolderCreateCard.tsx`、`src/styles/app.css`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `223b43e`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 通过（0 报错，`dist/app.html` 1,504.42 kB）；临时 `os.tmpdir()` 工作区 `1440×900` 实拍浅色末尾静息、浅色空输入连续虚线（前袋占比 `58.00%`、无溢出/引导文案）、浅色与深色已输入态全部目视通过；随后重新打包并重启本地 `release/mac-arm64/Anvel.app`。

## 2027-01-02 17:08 — 重构 Anvel 文件夹管理页（Foldap 3 画板扇形封面、原地新建与画板封面全入口）
- **改动步骤**：
  1. 后端升级 `.meon-folder.json` 为 `version: 2` 的 `coverBoards: string[]`（最多 3 个子画板、兼容旧版 `cover.board`）；取消文件夹独立封面（`coverUrl: null`），改为动态解析画板当前封面图，未设满 3 个时按最新更新时间自动补足 3 张画板/文件封面；`/api/fs/set-folder-cover` 支持 `toggle / add / remove / promote` 与 FIFO 轮换，并在重命名/移动/删除时同步清理。
  2. 重做 `GlassFolderCard.tsx` 为 Foldap 纯黑白中性灰阶 3 画板扇形毛玻璃文件夹（0/1/2/3 张排布、Hover 动子层不动父框），新增 `FolderCreateCard.tsx` 实现虚线→实线、内置 `<ImeInput>` 防中文误提交、键盘 `Enter/Esc` 与等宽双按钮的原地丝滑新建。
  3. 焕新 `ProjectHub.tsx` 与 `src/styles/app.css`：画板支持 `封面 1/2/3` 角标与快捷切换/置首；补齐 `ImageNode`、`GenerateNode`、`LightboxModal`（严守四边等距胶囊 `28px` 按钮）与 `CanvasWorkspace` 画板内设封面全入口。
  4. 依据无源码隔离子代理盲审 Top 3 意见完成 1 轮精修：顶栏统一固定唯一主按钮「新建画板」并对齐 `32px` 工具栏高度、去重根目录重复废路径、虚线卡文案与相邻标题基线齐平、展开新建态统一实线外框并补引导文案、增强浅色白图与禁用按钮对比度、明确 Lightbox「画板封面」作用域。
- **涉及范围**：`server/{workspace-fs,desktop-server}.mjs`、`src/{types.ts,store/canvas-store.ts,styles/app.css}`、`src/components/{GlassFolderCard,FolderCreateCard,ProjectHub,CanvasWorkspace,LightboxModal}.tsx`、`src/components/nodes/{ImageNode,GenerateNode}.tsx`、`tests/desktop-server.test.mjs`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `5b6e81c`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 通过（0 TS 错误，`dist/app.html` 1,505.61 kB）；`npm test` 全部 **66/66** 通过（`providers.test.mjs` 首次并发跑偶发超时，单独重跑 12/12 通过）；临时 `os.tmpdir()` 工作区完成深浅双主题、原地新建、3 画板封面切换与 Lightbox 像素量测 + 无源码盲审闭环（零控制台报错、零溢出、顶栏/卡片高度齐平误差 ≤ 1px）。

## 2026-12-31 19:27 — 设计规范对齐与独立官网 `site/` 无损 UX 精修（DS-027/029、SPEC-011、UX-023–027）
- **改动步骤**：1) `src/styles/app.css`（DS-027/029）：`.nc-board-media.is-generating` 紫色外阴影改为中性微白光 `rgba(255,255,255,0.07)`、`.nc-busy-timer` 淡紫字改为高对比中性灰白 `rgba(255,255,255,0.78)`、`.nc-btn-active` 冷天蓝描边改为仓内中性 Token `var(--nc-board-border-hover)`（仓内无 `--nc-border-strong` 变量）；`.nc-board-media.has-analysis-panel` 下 4 个内层遮罩改用 `border-radius: inherit` 并保留底边直角（`border-bottom-left/right-radius: 0`）。2) `DESIGN_SYSTEM.md`（SPEC-011）：顶部补充作用域说明，明确纯黑白铁律仅约束桌面应用 `src/`，官网 `site/`（`anvel.meon.uno`）独立采用暖金复古影院风。3) `site/styles.css` & `site/index.html`（UX-023–027，保留暖金复古风与 `#preloader`/`#orbs-canvas`）：将 `prefers-reduced-motion` 的 `0.01ms !important` 改为真降级（禁位移/浮动/脉冲/缩放，留 `140ms` 透明与颜色渐变）；移除 6 处 Hover 父框 `translateY(-…)` 抖动；将 10 处站内放大/展开/弹窗控件的 `↗` 修正为 `⤢`/`+`（7 处真外链保留 `↗`）；移除 2 处静态指标的 `.pulse-dot-sage` 发光点改为纯静态 `.status-dot-sage`、`.manifesto-line-warm` 渐变字改为清晰实色 `#F9DEC0`；功能表提示改触控友好「点一下看实机界面 · 支持全屏放大细看」；补齐 `html { scrollbar-gutter: stable; caret-color: var(--sun-gold); }` 与暖金 `::selection`。
- **涉及范围**：`src/styles/app.css`、`DESIGN_SYSTEM.md`、`site/index.html`、`site/styles.css`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `09a7742`（工作区未提交/未 `git push`，仅限上述 5 个文件）。
- **验证结果**：`node --check site/engine.js` 通过；`npm run build`（`tsc --noEmit && vite build`）通过（0 错，`dist/app.html` 1,506.27 kB）；`esbuild site/styles.css` 零报错；全量扫描 `site/index.html` 23/23 本地资源存在（0 断链）、0 版本号回流、`#preloader` 与 `#orbs-canvas` 保留完好、剩余 7 处 `↗` 全为真外链、目标违规模式 0 残留。

## 2026-12-31 18:45 — 独立官网 `site/` 去版本号、全量资产无损瘦身（-79.3%）、图片懒加载与 SEO 补齐
- **改动步骤**：1) 移除 `site/index.html` Hero（L142）与 Footer（L1010）主下载按钮中的 ` · v1.19.2`，与顶栏统一为 `下载 Anvel`；2) 核验零引用后删除 2 张冗余图片（`01-hero-canvas-mix-light.png` 1.49 MB、`anvel-icon.png` 679 KB），使用 `sharp` 将 7 张 2880×1800 实机截图 PNG 转为视觉无损高画质 WebP（`q=90, smartSubsample=false`，同步更新 `index.html` 全部 `src`/`data-lightbox-src`/`data-preview-img` 引用并移除旧 PNG）、无损压缩 `anvel-emblem.png`（-79.9%）、以 mozjpeg `q=84` 渐进式重压缩 16 张 JPG 舞台与封面图，全站资产总重由 `17.27 MB` 降至 `3.41 MB`（`-80.3%`，整站由 `17.48 MB` 降至 `3.62 MB`）；3) 为 `index.html` 中 34 张非首屏 `<img>` 补齐 `loading="lazy" decoding="async"`，首屏 3 张补 `decoding="async"`（主画布加 `fetchpriority="high"`）；4) 将 `og:image` 修正为绝对路径 `https://anvel.meon.uno/assets/stage-hero-duality.jpg`，补全 `og:site_name` 与 `twitter:*` 卡片标签，并新增 `site/robots.txt` 与 `site/sitemap.xml`。
- **涉及范围**：`site/index.html`、`site/assets/*`（删除 2 张死图与 7 张旧 PNG，新增 7 张对应 `.webp`，重压缩 17 张既有图）、`site/robots.txt`（新增）、`site/sitemap.xml`（新增）、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `5b6e81c`（未 `git push`）。
- **验证结果**：`node --check site/engine.js` 通过；全量扫描 0 版本号残留、0 断链、0 冗余资产、37/37 图片含 `decoding="async"`（34 懒加载）；已实图目视核验 `01-hero-canvas-mix-dark.webp` 画质锐利无损。

## 2026-12-31 02:15 — 发布 Anvel `v1.19.3`（更新版本日志并推送 `main` 与发版标签）
- **改动步骤**：① 同步递增 `package.json` 与 `package-lock.json` 版本号至 `1.19.3`；② 在 `release-notes.json` 顶部追加 `1.19.3` 更新说明（聚焦新增「反推提示词」Skill、`image-to-prompt` 模式与长文本节点体验优化）；③ 构建测试通过后提交并推送 `origin/main` 与标签 `v1.19.3`，触发 GitHub Actions 构建跨平台热更新包与安装包。
- **涉及范围**：`package.json`、`package-lock.json`、`release-notes.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `b1df737`；发布标签 `v1.19.3`（发版提交见最新 `git log -n 1`）。
- **验证结果**：见下方本次构建、`npm test` 66/66 与 `git ls-remote` 远端核验记录。

## 2026-12-31 02:13 — 新增第 9 项官方内置 Skill「反推提示词」（`image-to-prompt` 模式）
- **改动步骤**：
  1. 在 `skills-registry/manifest.json`（升至 `2026.12.31.1`）与 `server/skills.mjs` 注册第 9 项内置 Skill `reverse-prompt`（`mode: 'image-to-prompt'`，支持中/英语言与「穷尽全细节 / 分段精炼」两档），编写涵盖 7 大穷尽检查项（精确人数/主体与细节、前中后景、构图占比留白、镜头焦段机位景深、主/辅/点缀完整配色与色温明暗、光影氛围、画风媒介与材质）的反推指令与 JSON/纯文本双解析器（过滤 CLI 错误）。
  2. 在 `server/analysis.mjs` 的 `AnalysisRunner` 中复用 `runVisionInstructionOnImage` 新增 `startReversePrompt` / `cancelReversePrompt`（自动接入多画板活动态与关窗保护）；在 `server/desktop-server.mjs` 新增 `POST /api/skill/reverse-prompt` 与 `/cancel`；在 `server/storage.mjs` 的 `reconcileInterruptedState` 中补充中断态清理；在 `server/dag.mjs` 与 `src/lib/dag.ts` 新增 `isImageToPromptSkillNode`（放行 `image -> skill -> prompt` 并防重复拼接、防混入 `attachedSkills`）。
  3. 前端更新 `src/types.ts`、`src/store/canvas-store.ts`（连入图片或给已连线空图上传时自动在右侧新建 `prompt` 节点并触发反推）、`SkillNode.tsx`（左 `image-in` + 右 `skill-out`、源图预览、进度/取消/中文报错重试/定位文本）、`SkillStoreModal.tsx`（`ScanText` 图标与「识图反推」）、`PromptNode.tsx`（补齐左 `prompt-in`、生成骨架条、保留 `<ImeInput>/<ImeTextarea>` 并做长文本自适应撑高/滚读）、`CanvasWorkspace.tsx`、`GenerateNode.tsx` 与纯黑白中性灰阶样式。
- **涉及范围**：`skills-registry/manifest.json`、`server/{skills,analysis,dag,desktop-server,storage,graph-mutations}.mjs`、`src/{types.ts,lib/dag.ts,store/canvas-store.ts,styles/app.css}`、`src/components/{SkillStoreModal,CanvasWorkspace}.tsx`、`src/components/nodes/{SkillNode,PromptNode,GenerateNode}.tsx`、`tests/skills.test.mjs`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `baf1c4f`（本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 通过（0 TS 错误，`dist/app.html` 1,504.91 kB）；`npm test` **66/66** 全通过（含 3 条新增 `reverse-prompt` 单元/DAG/运行器/HTTP 路由集成测试）；临时目录真实调用 `AGY / gemini-helium-xhigh` 反推样图 `asset-f3f3a250-1ad.jpg`，1m55s 输出 **815 字**完整中文提示词（含精确人数/载具、文字贴纸、构图占比、机位焦段、完整主/辅/点缀配色与光影材质），未污染 `~/Documents/MeonCanvas`；未进行桌面端 UI 截图复检。

## 2026-12-30 15:00 — GitHub 仓库正式更名为 `heyMeons/Anvel` 并同步更新本地远端与全仓 7 处引用
- **改动步骤**：
  1. 通过 GitHub Web 仓库设置页将远端仓库正式由 `heyMeons/meon-canvas` 更名为 **`heyMeons/Anvel`**（`https://github.com/heyMeons/Anvel`），并通过截图与 `git ls-remote git@github.com:heyMeons/Anvel.git HEAD` 双重核验生效。
  2. 将本地 `origin` 远端切换为 `git@github.com:heyMeons/Anvel.git`，并一次性同步更新全仓 7 个文件中的 21 处仓库地址（含客户端更新源、Skill jsDelivr 云端清单、本地超分运行时源、官网全部下载与源码入口、README 与单测）。
  - **自主假设**：严格保留 `~/Documents/MeonCanvas`、`com.meon.canvas`、`meon-canvas-bundle-*.tar.gz` 与本地文件夹名不变以确保存量客户端升级与数据路径 100% 向后兼容；仅创建本地检查点提交，未自动 `git push` 触发远端变动。
- **涉及范围**：`.git/config`、`package.json`、`README.md`、`site/index.html`、`src/components/SettingsModal.tsx`、`server/local-upscaler.mjs`、`server/skills.mjs`、`tests/updater.test.mjs`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `7deffb4`（本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：全仓 `rg "heyMeons/meon-canvas"`（除历史变更日志外）**0 残留**；TypeScript 类型检查与 `npm test` **63/63** 全通过。

## 2026-12-30 14:54 — V4.1 扩充 12 张零重复舞台素材、舒展首屏跨屏承接与全新编辑部尾屏重设计
- **改动步骤**：
  1. **补齐 7 张全新不重复舞台二创图（总计 12/12 零重复）**：基于《来自天堂的魔鬼》舞台风格补充生成 7 张不重复画面——`stage-duet-silhouette.jpg`、`stage-crimson-mirror.jpg`、`stage-angel-wing-back.jpg`、`stage-devil-shadow-hand.jpg`、`stage-crystal-bow.jpg`、`stage-ivory-curtain.jpg`、`stage-candle-score.jpg`（豆包触发 7 天免费上限后自动无缝切换内置生图与本机 Codex CLI 完成），凑齐 12 张唯一舞台素材；升级 `site/engine.js` 为 `1:1` 映射（Act 02 七球 7/7 零重复，Footer 十二球 12/12 零重复）并重构 Act 05 为 15 张零重复电影长廊。
  2. **重构首屏 Hero 节奏与跨屏 APP 承接**：移除页面最顶部的「来自天堂的魔鬼」眉标与旧 Slogan「一面安静收藏，一面放手混搭。」；将双核心说明提炼放大为舒展两行主标题（「拿掉画布，它是完整的本地灵感库。 / 展开画布，它是自由混搭的 AI 工作台。」）并全面放宽标题、按钮与平台真话间距；解除实机 APP 画布硬限高，在 `1440×900` 首屏露出约 **`74.1%`（约 3/4）** 并平滑向下延伸承接第二屏。
  3. **彻底推倒重设计 Act 08 最后一屏（Footer）并置底原视频**：废弃旧 Elva 居中挤叠布局与圆角按钮盒，改为非对称双栏编辑部收官——左栏开放排布标题、下载主次按钮与 Angel/Devil 极简注记，右栏 `#footer-orb-anchor` 舒展承载 12 颗零重复水晶球（球间最小净距 `>= 14px`，零文字遮挡）；下段细线分隔后将 B 站原舞台视频卡（`inspiration-video-cover.jpg` + `BV1h1kcBfEuJ`）直接展示于页面最底部作为灵感来源，并修正右下角尾栏换行孤点。
  - **自主假设**：继续保留 `heyMeons/meon-canvas` 有效链接待 GitHub 远端改名 `Anvel` 后统一切换，保留 `anvel.meon.uno` 元信息预设；仅创建本地检查点提交，未 `git push`。
- **涉及范围**：`site/index.html`、`site/styles.css`、`site/engine.js`、`site/assets/stage-{duet-silhouette,crimson-mirror,angel-wing-back,devil-shadow-hand,crystal-bow,ivory-curtain,candle-score}.jpg`（新增 7 张）、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `3cbd792`（本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`node --check site/engine.js` 0 语法错误；`npm test` **63/63** 全通过；无头 Chrome 双端（`1440×900` & `390×844`）复检 **37/37 `<img>` + 12/12 水晶球精灵全部就绪、0 破图、0 报错、0 404、0 横向溢出**，首屏 APP 实测露幅 `74.1%`，12 球星环与置底视频卡均目视确认无重叠。

## 2026-12-30 14:32 — V4《来自天堂的魔鬼》光暗双翼舞台美学重构、首屏直出实机画布与全站去 AI 味人话文案改写
- **改动步骤**：
  1. **实勘原灵感舞台并二创 6 张光暗主题舞台图 + 对比图**：实看 B 站原灵感视频 `BV1h1kcBfEuJ`（《来自天堂的魔鬼》），提炼黑西装红玫瑰暗翼 vs 白蕾丝水晶提琴暖金白翼、象棋桌对峙、发光天梯与琴键玫瑰白羽 6 组核心意象，借本机 `doubao` CLI（Seedream 5.5 无水印）生成 6 张高一致性舞台二创图（`site/assets/stage-*.jpg`）及冷灰排练原片→暖金精修对比组（`stage-compare-{before,after}.jpg`，同步至 `docs/assets/03-compare-{before,after}.jpg`），清理全部旧版 `life-*.jpg`。
  2. **隔离重拍 6 张舞台光暗主题 `Anvel v1.19.2` 实机界面（`docs/assets/` & `site/assets/`）**：主画布展示「黑绒红玫瑰 + 白羽水晶提琴 + 暖光天梯 → 混搭产出光暗双翼全景」（与首屏背景形成戏中戏呼应），合影锁脸采用双人棋桌对峙实拍精准框选人物 1/2 插槽，全屏精修室换装水晶小提琴冷暖中轴对比 + 红圈标注，图库与 3D 玻璃文件夹同步换装 6 张舞台主题项目并字节级同步双目录。
  3. **首屏彻底重构（左暗右明半身模糊背景 + 直接呈现实际画布）**：删除 `#hero-view-toggle`（「暖阳灵感 | 实机画布」切换器）；背景分置左右双翼浅景深模糊半身（左边缘黑衣红玫瑰暗翼、右边缘白蕾丝暖金白翼，`blur(5.5px)` 轻视差），前景一屏（`1440×900`）直接托起 Slogan、主次下载按钮（直链 `releases/latest`）与完整无遮挡的实机画布玻璃框。
  4. **全站彻底清除 AI 味文案与生硬英文眉标 + 细节终修**：移除 `小白零门槛接入`、`底层逻辑全透明`、`可生长 Skill 底座`、`ZERO-FRICTION ONBOARDING`、`PILLAR 01/02`、`舞台注脚` 等 AI 套话与生硬英文标签，全部改写为直白自然的中文（如 `装好就能用`、`点一下就接好，不用折腾配置。`、`无脑上手`、`无脑接 5 大本地 CLI`、`随时加新技能`、`不用等更新`、`缺啥自己装`、`有话直说`）；并完成 4 项目视精修（Hero 左右半身构图坐标外移避免被画布遮挡、移除水晶球空镜雾图、修复快速跳步文案模糊滞后、移动端标题补 `nowrap` 防 `接 / 好` 断词）。
  - **自主假设**：GitHub 远端改名 `heyMeons/Anvel` 仍受 `api.github.com` 代理证书阻塞待你手动点击 Rename，因此本轮保持有效 `heyMeons/meon-canvas` 链接避免 404，保留 `https://anvel.meon.uno/` canonical/OG 预设；仅创建本地检查点提交，未 `git push`。
- **涉及范围**：`site/index.html`、`site/styles.css`、`site/engine.js`、`site/assets/stage-*.jpg`（新增 8 张，删除旧 `life-*.jpg` 与多余 `03-compare-*.jpg`）、`docs/assets/{01*,02*,03*,04*,07*}` 与 `site/assets/{01*,02*,03*,04*,07*}`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `b65c146`（本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`node --check site/engine.js` 0 语法错误；`npm test` **63/63** 全通过；禁用词/旧图正则审计 0 命中；无头 Chrome 桌面 `1440×900` 与移动 `390×844` 全幕实测 **33/33 图片 0 破图、0 控制台/页面报错、0 404、0 横向溢出**，并完成双轮目视验收终修。

## 2026-12-30 13:56 — V3 温暖人文电影质感全面重塑独立官网与实机资产（彻底清零 AI 霓虹荧光、换装黄金时段人文摄影、玻璃球收敛为 2 处克制点睛）
- **改动步骤**：
  1. **实勘 `elvalabs.ai` 首屏真实光影并替换全部冷调商业样图**：精选并优化 6 张 Unsplash 免费授权的黄金时段人文实拍图（逆光微笑人像、清晨阳光木桌与可颂鲜花、林间欢笑、暖阳双人好友、希腊金色日落海面、暖橙夕阳大丽花，落盘为 `site/assets/life-*.jpg` 并基于纯 JS 像素引擎生成冷/暖对照原图，移除旧冷调 `orb-*.jpg`）。
  2. **隔离重拍 6 张温暖版 `Anvel v1.19.2` 实机界面（`docs/assets/` & `site/assets/`）**：以温暖人文实拍图重建隔离演示工作区（`Sunday Light` / `Morning Desk` / `Summer Coast` / `Golden Portraits`），重拍 `01-hero-canvas-mix-dark/light.png`、`02-portrait-detect-slots.png`（双人暖阳好友精准框选）、`03-lightbox-annotate-compare.png`、`04-gallery-inspector.png` 与 `07-project-hub-folders.png`，双目录字节级同步并清空临时区。
  3. **彻底清零 AI 霓虹并重构 8 幕温暖克制官网（`site/index.html`、`site/styles.css`、`site/engine.js`）**：全量清除蓝紫霓虹荧光（`#0989D8 / #5E46F6 / #850DEE`）与前景遮字球画布，改用温润炭褐暗房渐变 + 暖香槟金/清透日光柔晕 + 极细纯暖白玻璃高光边 + 无色偏柔白模糊背景字；玻璃球收敛为单一背景通透水晶球画布 `#orbs-canvas`（仅在 Act 02 右侧开放区 7 颗与 Act 08 Footer 中心 12 颗静谧点睛，Hero 与中段工作台 100% 零漂浮球）；Hero 致敬 `elvalabs.ai` 光学玻璃视窗并支持框外底部切钮无缝切换「暖阳灵感 ⇄ 实机画布」；保留 `https://anvel.meon.uno/` 元信息预设与全站 `https://github.com/heyMeons/meon-canvas/releases/latest` 下载直达。
  - **自主假设**：GitHub 远端改名 `heyMeons/Anvel` 仍待你在设置页点 Rename（`gh` 通道持续受 `api.github.com` x509 代理证书阻塞），因此本轮继续维持有效 `heyMeons/meon-canvas` 链接避免 404，待改名生效后一次全仓切换；仅打本地检查点提交，未 `git push`。
- **涉及范围**：`site/index.html`、`site/styles.css`、`site/engine.js`、`site/assets/life-*.jpg`（新增，移除旧 `orb-*.jpg`）、`docs/assets/{01*,02*,03*,04*,07*}` 与 `site/assets/{01*,02*,03*,04*,07*}`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `5894e2e`（本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`node --check site/engine.js` 0 语法错误；零 AI 霓虹色值正则审计 0 命中；全站 **34/34** `<img>` 磁盘核验 0 破图；`npm test` **63/63** 全通过；无头 Chrome 全 8 幕（`1440×900` & `390×844`）目视验收 0 报错、0 横向溢出，并完成 Hero 切钮外移、Step 4 红圈避让手柄与滚动显影兜底终修。

## 2026-12-29 23:08 — 对标 Elva Labs 推倒重构 Anvel 9 幕动态独立产品官网（双核心「灵感库 × 无限画布」、Skill 扩展热拉、小白一键接入与 `anvel.meon.uno` 域名预设）
- **改动步骤**：
  1. **逆向实勘 `https://elvalabs.ai/` 并重构双核心产品蓝图**：通过浏览器实勘提取暗房纵向渐变噪点、双层 3D 色散玻璃球群、超紧致 `7vw–8.5vw` 失焦显影排印、48px 磨砂顶栏与 SVG 蓝紫流光描边（`btn-draw`）、右侧 `1/4→4/4` SVG 进度环、3D 弧形视差画廊与巨字 2D 弹簧预览窗等核心设计语言；同步将产品定位升级为「**本地文件夹灵感库 × 节点式无限画布**」双核心（强调拿掉画布亦是完整本地视觉灵感库）。
  2. **双路并行重建 `site/`（删除旧 `site/app.js`）**：`site/index.html` + `site/styles.css` 实现 9 幕纯暗房电影体验（Preloader → Hero 3D 光学玻璃视窗与流光连线 → 双核心 3D 球阵切换 → 前后穿插失焦痛点巨字 → 7 球奇点脉冲 → 4 幕固定活态舞台与 1/4–4/4 进度环 → 3 列 3D 倾斜画廊 → 5 大能力巨字弹簧预览 → 暗玻璃 3 Tab 底座 → 对标 Elva 巨字星团 Footer）；`site/engine.js` 以零外部依赖纯原生 ES Module + 离屏 256² 色散球体精灵驱动 60fps 物理引擎（0 `getImageData`，兼容 `http://` 与 `file://`）。
  3. **落实 Skill 精简可扩展叙事、小白一键接入与域名预设**：Skill 模块去 8 项长清单化，聚焦「可持续扩展生态 + 免发版云端热拉 + 重型依赖按需自动下载校验缓存」与 2 组可交互演练；本地 CLI 聚焦小白一键接入（自动补 PATH、豆包免 Node 直装与内嵌二维码扫码登录、三角色自动路由）；在 `site/index.html` 预设 `https://anvel.meon.uno` canonical/OG 元信息与底栏标识（备案未完不配 DNS），所有主下载按钮直链 `https://github.com/heyMeons/meon-canvas/releases/latest`。
  4. **同步升级 `README.md` 与终修微调**：同步 `README.md` 为双核心架构并精炼 Skill/CLI 章节；实拍检视后收口 Act 02 球阵底距、Act 04 奇点宣言时机、Act 05 进度环净距与同步胶囊位置及移动端防孤点。
  - **自主假设**：遵循 Elva 暗房光学电影质感取消单调浅色切换；将 6 张高质感摄影样图同步落盘为 `site/assets/orb-*.jpg` 实现零外链自包含；`anvel.meon.uno` 在备案通过前仅写入元信息与静态文本，不作为跳转死链亦不触碰 DNS；仅做本地检查点提交，不自动 `git push`。
- **涉及范围**：`site/index.html`、`site/styles.css`、`site/engine.js`（新增，移除旧 `site/app.js`）、`site/assets/orb-*.jpg`（新增 6 张自包含球体与画廊资产）、`README.md`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `7b93be1`（本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`node --check site/engine.js` 0 语法错误；`npm test` **63/63** 全通过（业务源码零修改）；无头 Chrome 逐幕核验全部 9 幕（`1440×900` 与 `390×844`），**37/37 图片 0 破图、0 控制台报错、0 横向溢出**，并通过终修收口细节。

## 2026-12-29 17:08 — 蜂群体系梳理 Anvel v1.19.2 产品内核、重构图文并排 README 与搭建独立静态产品官网（含 GitHub 下载入口）
- **改动步骤**：
  1. **全量源码深挖与视觉体系确立**：基于 `v1.19.2` 源码审计画布 DAG 隔离引擎、多人物 3 层像素防串改、全屏红圈标注对比、画布/图库双视图 + `312px` 检视器、5 大本地 CLI 角色解耦与分辨率真话裁剪、8 项官方零依赖内置 Skill（含本地 Real-ESRGAN 2K/4K 4 级自愈与云端安全白名单）以及多画板并发本地底座；提炼出独立于 `meon.uno` 的 Anvel 专属暗房曜石/展廊纯白产品官网视觉语言。
  2. **隔离实机拍摄 10 组高清界面素材（`docs/assets/` & `site/assets/`）**：在完全隔离的临时工作区运行真实 `Anvel v1.19.2` 服务与无版权样图，采集 `2880×1800 @2x` 深浅双模 Hero、多人物框选插槽、全屏红圈中轴对比、图库瀑布流 + 检视器、8 项 Skill 商店、5 大 CLI 设置页与 3D 玻璃文件夹工作台共 8 组真机截图及前后对比原图（脱敏零私人路径，拍后彻底清理临时目录）。
  3. **多轮精修图文并排 `README.md`**：围绕「从素材到 4K 终稿的 6 步创作闭环」与 4 组 GitHub 安全 `58% / 42%` Z-Pattern 图文表格重构文档，配双模 `<picture>` Hero、macOS/Windows 直达下载表（`releases/latest`）、8 项 Skill 与 5 大 CLI 实证表、Mermaid 架构图、63/63 测试基线、6 条诚实前提边界及底部可折叠 `An + v + el` 品牌由来。
  4. **构建零依赖自包含独立静态官网（`site/`）**：交付 `site/index.html`、`site/styles.css`、`site/app.js` 与完整自包含 `site/assets/`；在首屏 Hero、滚动悬浮顶栏与页尾落位三处高辨识度主下载按钮直链 `https://github.com/heyMeons/meon-canvas/releases/latest`（附 `GitHub 源码` 与 `Made by Meon · meon.uno` 克制落款），内置「线性对话 vs 节点 DAG 对照台」「全屏红圈 + 中轴线前后对比滑块」「8 项 Skill 实时可调节点速览器」三处原生产品互动，并经无源码独立视觉盲审完成 6 项终修闭环。
  - **自主假设**：独立产品官网落盘于仓库根目录 `site/`（不在 `package.json` `files` 打包列表内，不影响客户端包体与热更新），下载按钮统一指向 evergreen 链接 `https://github.com/heyMeons/meon-canvas/releases/latest` 以免后续发版断链；仅做本地检查点提交，不自动 `git push`。
- **涉及范围**：`README.md`、`docs/assets/*`（新增 10 个素材）、`site/index.html`、`site/styles.css`、`site/app.js`、`site/assets/*`（新增独立静态官网与全量资产）、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `d6cf835`（`v1.19.2`；本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm test` **63/63** 全通过（业务源码 0 修改）；无头 Chrome 实机验证 `site/` 深色/浅色 `1440×900` 与移动端 `390×844` 全屏渲染，实测 `15/15` 图片 0 破图、0 控制台报错、0 横向溢出、全页 40px 胶囊四边精确 `4.0px`、Skill 双栏等高 `565px == 565px`，并通过无源码独立视觉盲审终修闭环。

## 2026-12-28 19:35 — Anvel 1.19.2（增补）：图库右侧详情侧边栏与多版本单指定版本删除（单调续号）
- **改动步骤**：
  1. **后端零开销 `HEAD` 元数据查询与单调版本号分配（`server/desktop-server.mjs`、`server/graph-mutations.mjs`、`server/job-runner.mjs`、`server/storage.mjs`）**：为 `/api/board/asset` 增加 `HEAD` 支持（返回 `Content-Length` / `X-Asset-Size` / `Content-Type`，零响应体）；新增 `appendVersionWithNumber` 统一维护 `GeneratedVersion.versionNumber` 与 `GenerateNodeData.nextVersionNumber`，确保删除任意中间或末尾版本后其余版本序号绝不重排，后续新生成严格续接最大序号 +1（如 V1/V2/V3 删 V2 保留 V1/V3，下次生成 V4）。
  2. **多版本单删 Store 动作与全端联动（`src/lib/versions.ts`、`src/types.ts`、`src/store/canvas-store.ts`、`src/components/LightboxModal.tsx`、`src/components/nodes/GenerateNode.tsx`）**：新增 `deleteNodeVersion(nodeId, versionId)`（删除前先压入撤销栈支持 `⌘Z` / `Ctrl+Z` 恢复，同步将已删版本文件写入 `dismissedFiles` 防止重新打开画板时被自动复原为新节点，自动切换至相邻存活版本并持久化 `nextVersionNumber`）；双击全屏预览顶栏、画布展开全部版本卡及图库详情栏均支持一键删除指定版本并准确显示真实序号。
  3. **图库右侧详情侧边栏与居中联动（`src/components/GalleryInspector.tsx`、`src/components/BoardGalleryView.tsx`、`src/styles/app.css`）**：图库选中任意图片后右侧平滑展开 `312px` 详情栏（含大图预览、多版本切换与设为画布当前版、内联重命名、星标/预览/定位画布/设封面/下载/删当前版本快捷操作、真实像素尺寸/分辨率档位/文件大小/格式参数网格、来源模型与生成时间及可一键复制的提示词）；同步支持 `Esc` 关闭与 `←/→` 键盘切换，并在展开右侧栏时自动将顶部「画布 / 图库」切换胶囊平滑居中至主图库区域避免边界重叠。
  - **自主假设**：沿用尚未远端推送的 `1.19.2` 版本号汇总发布并同步更新 `release-notes.json`；仅做本地检查点提交，未推送远端。
- **涉及范围**：`server/desktop-server.mjs`、`server/graph-mutations.mjs`、`server/job-runner.mjs`、`server/storage.mjs`、`src/lib/versions.ts`（新增）、`src/components/GalleryInspector.tsx`（新增）、`src/types.ts`、`src/store/canvas-store.ts`、`src/components/LightboxModal.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/BoardGalleryView.tsx`、`src/styles/app.css`、`tests/desktop-server.test.mjs`、`release-notes.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，改动前基线 Commit `6c0f79d`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build`（单文件 `dist/app.html` 编译通过）与全量 `npm test` **63/63** 通过（含 `HEAD /api/board/asset` 与 V1/V2/V3 删 V2→V4/V5 单调续号单测）；真实 Chromium 浏览器实拍核验深浅双色图库详情栏（含真实像素尺寸、文件大小、重命名与顶部胶囊零重叠居中）以及全屏预览删除 V2 后严格保留 V1/V3 全流程，全程 0 报错。

## 2026-12-28 18:32 — Anvel 1.19.2：修复 Windows 移动画板/文件夹误报 EPERM 权限错误与跨平台权限提示文案
- **改动步骤**：
  1. **定位根因**：Windows 下 `serveAsset` 原先以 `fs.createReadStream` 长持图片句柄且 `moveDirSync` 仅兜底 `EXDEV`、不处理只读属性与 Windows `EPERM`/`EBUSY` 目录重命名锁；同时 `server/fs-utils.mjs` 将所有 `EPERM`/`EACCES` 一刀切翻译为写死的 macOS「系统设置 → 隐私与安全性 → 文件与文件夹」文案，导致 Windows 用户移动文件时误触权限报错并看到 macOS 文案。
  2. **免提权三层自愈目录移动与句柄即时释放（`server/fs-utils.mjs`、`server/workspace-fs.mjs`、`server/desktop-server.mjs`）**：将 `serveAsset` 常规图片（≤32MB）改为 `fs.promises.readFile` 读取即刻关闭 OS 文件句柄（超大文件流补齐 `res.on('close')` 销毁）；新增 `clearReadOnlyRecursive`、`renameDirWithRetrySync`、`removeDirSafeSync` 与 `moveDirSafeSync`（短退避重试 + 自动清除只读位 + 遇 `EPERM`/`EBUSY`/`EACCES`/`EXDEV` 自动无提权走「复制 → 校验 → 清理源目录」兜底，失败自动回滚不产生重复目录）；同步加固 `renameEntry`、`deleteEntry`、`atomicWriteJson` 与 `safeRealpathSync`（兼容 Windows OneDrive 重解析点）。
  3. **按系统区分精准提示文案（`server/fs-utils.mjs`）**：`isReadablePermissionError(err, platform)` 改为按 `win32` / `darwin` / 其他系统分别输出对应提示（Windows 指向文件占用或「安全中心 → 勒索软件防护（受控文件夹访问）」，不再出现 macOS 文案）。
  - **自主假设**：因 `v1.19.1` 已推送远端发布，本次修复递增版本号至 `1.19.2` 并同步更新 `release-notes.json`；仅做本地检查点提交，待确认后再推送远端发版。
- **涉及范围**：`server/fs-utils.mjs`、`server/workspace-fs.mjs`、`server/desktop-server.mjs`、`tests/desktop-server.test.mjs`、`package.json`、`release-notes.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，改动前基线 Commit `8882cea`（`v1.19.1`；本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 与全量 `npm test` **62/62** 通过（含模拟 Windows 瞬时/持续 `EPERM` + 只读文件免提权兜底移动单测，及 `win32` / `darwin` / `linux` 三平台文案严格断言）。

## 2026-12-28 18:16 — Anvel 1.19.1（增补）：画板图片多版本独立星标收藏与图库星标置顶/独立分类筛选
- **改动步骤**：
  1. **多版本独立星标持久化（`src/types.ts`、`src/store/canvas-store.ts`）**：为 `GeneratedVersion` 与 `ImageNodeData` 扩展 `starred` / `starredAt`（随 `canvas.json` 原生原子保存与水合），新增 `toggleNodeStar(nodeId, versionId?)` 支持生图节点各版本与单图节点独立切换星标。
  2. **无线画布默认星标展示与悬停操作（`src/components/nodes/ImageNode.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/styles/app.css`）**：在图片/生图节点左上角接入圆形磨砂玻璃星标按钮——当前版本或单图已星标时默认静息常显金色星标，未星标时悬停左上角显示并一键标星；多版本生图节点在其他版本已星标时静息展示 `★ N` 提示，展开全部版本平铺卡中每个版本亦可独立标星。
  3. **双击全屏预览星标与版本联动（`src/components/LightboxModal.tsx`）**：在顶栏右侧胶囊加入「星标 / 已星标」按钮、在顶栏左侧版本切换胶囊（`v1 / v2 / v3`）中为已星标版本附加星标小图标，并修复双击指定历史版本打开预览时直接定位到对应版本。
  4. **图库星标置顶与「星标」独立分类（`src/components/BoardGalleryView.tsx`）**：在筛选栏新增「星标」分类标签（默认聚合展示全画板所有独立星标版本并附 `vN` 角标，无需先开「全部版本」），同时在「全部 / 生成图 / 原图」视图中自动将已星标图片优先排在最前，并在图库卡片左上角静息显示星标徽标、右上角悬停栏支持快捷星标。
  - **自主假设**：图库同时启用「已星标优先置顶 + 独立『星标』分类标签」双机制，并同步更新 `release-notes.json` 中 `1.19.1` 简介；仅打本地检查点提交，未推送远端。
- **涉及范围**：`src/types.ts`、`src/store/canvas-store.ts`、`src/components/nodes/ImageNode.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/LightboxModal.tsx`、`src/components/BoardGalleryView.tsx`、`src/styles/app.css`、`tests/desktop-server.test.mjs`、`release-notes.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，改动前基线 Commit `607fed9`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build`（单文件 `dist/app.html` 编译通过）与全量 `npm test` **60/60** 通过（含多版本与单图星标落盘持久化单测）；真实 Chromium 浏览器完成画布静息星标、悬停标星、多版本独立星标（`v1` 星标 / `v3` 未星标）、全屏预览顶栏按钮与版本角标、图库置顶与「星标」独立分类筛选及整页刷新持久化全流程实拍验收，全程 0 报错。

## 2026-12-28 18:06 — Anvel 1.19.1：侧边栏目录树与完整文件夹管理页拖拽移动画板/文件夹（含面包屑回拖与「移动到…」选择器）
- **改动步骤**：
  1. **后端目录移动引擎与运行中保护（`server/workspace-fs.mjs`、`server/desktop-server.mjs`）**：新增 `WorkspaceFs.moveEntry` 与 `POST /api/fs/move`，打通「嵌套项↔任意文件夹」「顶级根项→文件夹」「嵌套项→根目录（自动登记 `projects.json`）」与「文件夹整目录嵌套移动」全路径；内置逻辑与物理 `realpath` 防自循环校验、重名自动消歧（`-2`）、跨卷 `EXDEV` 拷贝回退、原父文件夹封面指针清理及后台运行中任务 409 冲突保护。
  2. **前端拖拽校验模块、Store 路径同步与通用选择器（`src/lib/entry-dnd.ts`、`src/store/canvas-store.ts`、`src/components/MoveEntryModal.tsx`）**：新增 `application/x-anvel-entry` 跨组件拖拽状态与合法性校验；在 Store 新增 `moveEntry`（无缝重映射 `activeBoard`、已展开目录、未读产出标记与活动状态，并在调用 `openBoard` 时支持 `skipFlush` 消除移动/重命名当前画板瞬间的旧路径 404 自动保存竞态）；新增可复用 `<MoveEntryModal />` 目录树弹窗。
  3. **侧边栏目录树与完整文件夹页拖拽交互（`src/components/WorkspaceSidebar.tsx`、`src/components/GlassFolderCard.tsx`、`src/components/ProjectHub.tsx`、`src/components/CanvasWorkspace.tsx`、`src/styles/app.css`）**：侧边栏所有画板与文件夹行支持拖入任意目录（悬停折叠目录 520ms 自动弹簧展开、拖出嵌套项时显示根目录落点条、空目录与同级子项均平滑承接）；完整文件夹页支持画板/文件夹卡片拖入 3D 玻璃文件夹（悬停倾开前板并浮现「松开移入」提示）与拖至顶部祖先面包屑移回上级/根目录；两侧菜单均新增「移动到…」入口，画布拖拽监听排除工作区条目拖拽防误触。
  - **自主假设**：遵循项目版本号管理规范，因 `v1.19.0` 已推送远端发布，本次新增能力本地递增至 `1.19.1` 并同步写入 `release-notes.json`；仅打本地检查点提交，未推送远端或发布新标签。
- **涉及范围**：`server/workspace-fs.mjs`、`server/desktop-server.mjs`、`src/lib/entry-dnd.ts`（新增）、`src/components/MoveEntryModal.tsx`（新增）、`src/store/canvas-store.ts`、`src/components/WorkspaceSidebar.tsx`、`src/components/GlassFolderCard.tsx`、`src/components/ProjectHub.tsx`、`src/components/CanvasWorkspace.tsx`、`src/styles/app.css`、`tests/desktop-server.test.mjs`、`package.json`、`release-notes.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，改动前基线 Commit `97dd8f8`（`v1.19.0`；本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build`（0 TS 错误，`dist/app.html` 单文件构建通过）与全量 `npm test` **59/59** 通过（含 `POST /api/fs/move` 跨目录、根目录升降级、重名消歧、资源重水合与防环单测）；真实 Chromium 浏览器实测 ProjectHub 卡片拖入文件夹、面包屑回拖根目录、文件夹拖入文件夹、侧边栏画板/当前打开画板跨项目拖拽及「移动到…」弹窗全程 0 控制台报错。

## 2026-12-28 17:30 — Anvel 1.19.0：左侧可折叠拖宽树状目录、多画板并发工作引擎、画布/图库双视图、首页与侧边栏同步置顶及左右双栏设置页（含关于页）
- **改动步骤**：
  1. **后端多画板并发引擎、目录树与置顶持久化（`server/workspace-fs.mjs`、`server/desktop-server.mjs`、`server/analysis.mjs`、`server/agent-chat.mjs`）**：在 `projects.json` 顶级项目条目持久化 `pinned` / `pinnedAt`，新增 `GET /api/fs/tree` 与 `POST /api/fs/toggle-pin`；将服务端单活跃画板重构为 `boardRuntimes` 隔离运行时池（切换画板不再中止其他画板正在执行的生图、画面分析与 Agent 对话，按 `boardPath` 隔离全部 API 与 SSE 广播，新增 `boards:activity` / `workspace:updated` 实时推送，`GET /api/activity` 汇总全部后台画板）。
  2. **全局常连 SSE 与左侧树状目录侧边栏（`src/store/canvas-store.ts`、`src/components/WorkspaceSidebar.tsx`、`src/components/Toolbar.tsx`、`src/components/CanvasWorkspace.tsx`）**：SSE 改为全局常连并按 `boardPath` 严格防串台；新增可折叠（`⌘\`）与自由拖宽（`216–360px`）左侧目录栏，含「动态 / 置顶（带 SOOTY 式迷你叠图预览）/ 完整树状目录」与「工作中 / 新产出待查看 / 需处理 / 保存中 / 空白」五态实时感知；右上角设置、明暗主题与全屏收编至侧边栏底部，画布展开侧边栏时隐藏左上角重复标题胶囊（收起时才露出），「同步文件夹图片」收入画布左下角折叠胶囊。
  3. **画布 / 图库顶部双 Tab 与自适应瀑布流预览（`src/components/BoardGalleryView.tsx`、`src/App.tsx`）**：右侧顶部居中新增严格四边 `4px` 等距的 `[ 画布 | 图库 ]` 切换胶囊（切离再切回保留 React Flow 完整视口与节点状态）；图库采用「独立标题行 + 左筛选/全部版本与右搜索/布局/上传两端对齐控制行」与最短列均衡自适应瀑布流（展开 3 列 ↔ 收起 4 列），带多版本叠图角标，双击卡片直开既有 `LightboxModal` 全屏预览与画圈标注精修，支持一键定位回画布节点。
  4. **首页文件夹卡片同步置顶（`src/components/GlassFolderCard.tsx`、`src/components/ProjectHub.tsx`）**：顶级文件夹卡片与独立画板卡片右上角新增悬停浮现圆形置顶按钮（已置顶柔和常驻），根目录动态生成「已置顶」分区并实时扣除下方计数，与侧边栏顶部置顶区双向同源同步。
  5. **左右双栏设置页重构与版本更新说明链路（`src/components/SettingsModal.tsx`、`release-notes.json`、`scripts/build-update-bundle.mjs`、`desktop/updater.mjs`）**：参照原生 macOS 双栏重构设置弹窗（左侧栏顶部纯文本「设置」，品牌图标下移至底部 `Anvel v1.19.0` 前），合并模型设置与 CLI 接入为「模型与引擎」、工作空间升级为「通用」（外观/侧边栏开关/存储/本地服务）；新增「关于」页面，右上角提供一键跳 GitHub 项目说明按钮、更新栏文案内嵌 `GitHub Releases ↗` 外链且右侧仅保留「检查更新」，下方承载可展开历次版本更新说明时间线、产品介绍与灵感来源（含 `An + v + el` 命名解析、定制「天使光环 / 恶魔双角」SVG 图标及底部 B 站《来自天堂的魔鬼》视频灵感卡片 `BV1h1kcBfEuJ`）；热更新包自动打包 `release-notes.json` 并将 `notes` 与 `releaseHistory` 经 `latest.json` 下发客户端。
  - **自主假设**：右侧顶部双 Tab 命名为「画布 / 图库」（避免与左侧树实体词「画板」重名且比「内容」更直观指向图像瀑布流，如需改回「画板 / 内容」仅需改两处按钮文案）；版本号升至 `1.19.0`，仅本地提交检查点，未推送远端或公开发布。
- **涉及范围**：`server/workspace-fs.mjs`、`server/desktop-server.mjs`、`server/analysis.mjs`、`server/agent-chat.mjs`、`desktop/updater.mjs`、`scripts/build-update-bundle.mjs`、`release-notes.json`（新增）、`src/assets/inspiration-video-cover.jpg`（新增）、`src/types.ts`、`src/store/canvas-store.ts`、`src/App.tsx`、`src/components/WorkspaceSidebar.tsx`（新增）、`src/components/BoardGalleryView.tsx`（新增）、`src/components/Toolbar.tsx`、`src/components/CanvasWorkspace.tsx`、`src/components/GlassFolderCard.tsx`、`src/components/ProjectHub.tsx`、`src/components/SettingsModal.tsx`、`src/styles/app.css`、`tests/desktop-server.test.mjs`、`tests/updater.test.mjs`、`package.json`、`tsconfig.json`、`DESIGN_SYSTEM.md`、`AGENTS.md`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，改动前基线 Commit `0b688c0`（`v1.18.0`；本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build`（0 TS 错误，`dist/app.html` 单文件打包通过）与全量 `npm test` **58/58** 通过（含目录树/置顶持久化、多画板并发隔离与 `release-notes.json` 热更新传递单测）；真实 Chromium 浏览器完成首页置顶分区、双栏目录树、顶部胶囊 `4.0px` 四边等距、3 列↔4 列最短列均衡瀑布流、双击直开全屏标注预览、画布左上角隐现与左下角同步按钮，以及深浅双色左右分栏设置页全流程 0 报错实拍验收，并通过无源码独立设计总监盲审完成一轮终修闭环。

## 2026-12-28 04:25 — Anvel 1.18.0：豆包 CLI（Seedream 5.5）免 Key 生图 + 全 CLI 一键自动安装与扫码登录 + 本地超分四级防黑屏自愈与下载进度胶囊
- **改动步骤**：
  1. **新增豆包 CLI 生图引擎（[server/providers/doubao-cli.mjs](./server/providers/doubao-cli.mjs)）**：优先命中官方原生二进制，支持 `seedream_5.5` / `seedream_5.0_pro` / `seedream_5.0_flash` / `seedream_4.5` 四档内置模型；固定以 `--model seed-lite-7b --effort low` 极速透传调用云端 `image_gen` 与 `FileBatchUpload` + `image_edit`（支持多图融合与主体锁定），防分片截断提取 `aka.doubaocdn.com` 短链并 `GET` 直下约 1.5K（2.36M，1536×1536 / 2048×1152）无水印原图，后台异步清理云端临时会话。
  2. **全内置 CLI「一键接入」自动下载与扫码/浏览器登录（[server/providers/setup-manager.mjs](./server/providers/setup-manager.mjs)）**：统一补齐 5 大 CLI 登录态探测与自动化安装/认证状态机——`豆包 / Antigravity / Claude` 免 Node.js 自动下载，`Codex / Gemini` 免 sudo 装入 `~/.meon-canvas/cli-tools/npm`；**豆包 CLI** 在设置弹窗内嵌纯白高对比 PNG 二维码（手机豆包 App 扫码确认后自动接入并清空缓存），其余 CLI 自动拉起浏览器 OAuth 或一键拉起终端并验证接入；新增 `/api/providers/setup/{status,start,cancel,verify,open-terminal}`、`provider:setup` SSE 与新用户零 CLI 空态引导。
  3. **本地超分引擎防黑屏四级自愈（2026 ncnn + FP32 + CPU 兜底）**：新增 [scripts/patch-realesrgan-src.mjs](./scripts/patch-realesrgan-src.mjs) 与 [.github/workflows/build-upscaler-runtime.yml](./.github/workflows/build-upscaler-runtime.yml)（基于 MIT 源码 + `ncnn 20261020` 补齐 `-p` FP32 与 `-g -1` 多核 CPU 模式）；在 [server/local-upscaler.mjs](./server/local-upscaler.mjs) 增加 `< 2ms` 黑图/坍缩检测与「默认 GPU → FP32 / 轮换显卡 → 多核 CPU」四级自愈，下载源优先拉取 `upscaler-runtime-v2` 并平滑回退 `v0.2.5.0`。
  4. **右上角本地模型下载进度胶囊与防抢跑护栏**：在 `server/desktop-server.mjs` 新增 `/api/runtimes` 系列接口与 `runtime:updated` SSE；在 `Toolbar.tsx`、`SkillNode.tsx`、`GenerateNode.tsx`、`canvas-store.ts` 与 `job-runner.mjs` 新增右上角严格四边 `4px` 等距 `40px` 环形下载进度胶囊、高不透明度进度浮层与前后端未就绪禁用护栏。
- **涉及范围**：`server/providers/doubao-cli.mjs`、`server/providers/setup-manager.mjs`、`server/providers/utils.mjs`、`server/providers/index.mjs`、`server/config-store.mjs`、`server/local-upscaler.mjs`、`server/desktop-server.mjs`、`server/job-runner.mjs`、`scripts/patch-realesrgan-src.mjs`、`.github/workflows/build-upscaler-runtime.yml`、`src/types.ts`、`src/lib/desktop-client.ts`、`src/store/canvas-store.ts`、`src/components/ModelBrandIcon.tsx`、`src/components/ProjectHub.tsx`、`src/components/SettingsModal.tsx`、`src/components/Toolbar.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/nodes/SkillNode.tsx`、`src/styles/app.css`、`DESIGN_SYSTEM.md`、`tests/providers.test.mjs`、`tests/skills.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `be5975b`（`v1.17.1`；本次已合并提交并推送 `main`、`v1.18.0` 及 `upscaler-runtime-v2` 标签触发双端与超分运行库自动构建）。
- **验证结果**：`npm run build`、`npm test`（**56/56** 全通过，覆盖豆包防分片 URL/扫码接入与超分 Intel Arc 黑图四级自愈）及 `npm run dist:update` 全通过；真机 `generateWithDoubaoCli`（`seedream_5.5`）28.1s 直出 1536×1536 无水印 PNG；真实浏览器实机截图核验新用户空态、5 个 CLI 一键接入/豆包接入及右上角 `40px` 下载胶囊与禁用护栏均零报错。

## 2026-12-28 03:41 — Anvel 1.17.1：本地 Real-ESRGAN 2K/4K 超分「高清修复」、Skill 商店卡片信息架构重构与生图节点工具栏精简
- **改动步骤**：
  1. **内置「高清修复」升级为真本地 GPU 神经网络超分（2K / 4K）**：新增 [server/local-upscaler.mjs](./server/local-upscaler.mjs)，基于 MIT 开源协议的官方 `xinntao/Real-ESRGAN`（`realesrgan-ncnn-vulkan` v0.2.5.0，macOS 通用 arm64/x64 Metal + Windows x64 Vulkan 自带运行库）实现零 Python / 零外部依赖本地超分；首次使用自动流式下载并执行 SHA-256 校验与纯 Node 防越界 ZIP 解压，缓存于应用数据目录 `runtimes/` 后永久离线运行；支持 `2K (2048px)` / `4K (4096px)` 两档目标分辨率与 `通用写实 / 插画动漫 / 极速轻量` 三套模型，并配合纯 JS 可分离 Lanczos-3 超采样定标与 4K 零解码直通快路径；同步在 `server/skills.mjs` 加入版本号/模式降级保护防止旧缓存覆盖新本地引擎。
  2. **Skill 商店卡片信息架构重构**：统一重构 [SkillStoreModal.tsx](./src/components/SkillStoreModal.tsx)、[app.css](./src/styles/app.css)、[server/skills.mjs](./server/skills.mjs) 与 [skills-registry/manifest.json](./skills-registry/manifest.json)（升至 `2026.12.28.2`）——① 全部内置 Skill 描述精炼至 42–47 字（卡片内恒为 2–3 行完整展示，零截断）；② 版本号剥离胶囊改为右上角静默等宽纯文字（`v2.0.0`）；③ 副标行严格统一为「来源 · 执行方式」二段格式（`官方 · 本地 GPU 超分 / 本地像素引擎 / 识图重绘 / 指令生成`）；④ 每卡标签从 5 枚瘦身至最多 2 枚高信噪比短词，与右侧 `+ 添加` 按钮同行排布。
  3. **生图节点底部工具栏重构、模型真实分辨率裁剪与默认纯图标态**：移除「配色」「上传图片」，收窄模型选框（`94px`），右侧依次排布「张数 → 比例 → 分辨率 → 生成」；实测接入的 `antigravity-cli` / `codex-cli` 原生上限为 `1K` 并挂载 `supportedResolutions` 能力声明自动隐藏不支持的 `2K/4K`；默认态（`1张 / 自动 / 自动`）三项按钮收敛为 `28×28` 无文字不激活纯图标，仅切换非默认参数时亮出文字与轻量玻璃描边。
- **涉及范围**：`server/local-upscaler.mjs`、`server/skills.mjs`、`skills-registry/manifest.json`、`server/providers/index.mjs`、`server/dag.mjs`、`server/job-runner.mjs`、`server/providers/antigravity-cli.mjs`、`server/providers/codex-cli.mjs`、`src/types.ts`、`src/store/canvas-store.ts`、`src/components/nodes/GenerateNode.tsx`、`src/components/nodes/SkillNode.tsx`、`src/components/SkillStoreModal.tsx`、`src/styles/app.css`、`tests/dag.test.mjs`、`tests/skills.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `f96b15c`（`v1.17.0`；本次已推送 `main` 与标签 `v1.17.1` 触发双端发布）。
- **验证结果**：`npm run build` 与 `npm test` **53/53** 全通过（含本地超分 2K/4K 规划、Lanczos-3 定标、ZIP 越界防护、`JobRunner` 端到端及 8 项 Skill 卡片精简字数/标签数断言）；Apple M1 Pro 真机 GPU 实跑官方包下载+SHA-256 校验+`512→2048×2048` 仅 17s 并预热离线缓存；真实 Chromium 浏览器核验全部 8 卡 2 行零截断、`hd-upscale` 节点切换及工具栏默认纯图标/能力隐藏；已重打 `v1.17.1` 热更新包与签名版 `Anvel.app` 重启生效并推送发布。

## 2026-12-28 01:12 — Anvel 1.17.0：全屏预览图上画圈标注直出生图 + 全局胶囊四边等距设计规范（`DESIGN_SYSTEM.md`）+ 官方内置「移除背景」Skill
- **改动步骤**：
  1. **全屏预览升级为图上画圈标注 + 单行精修工作台**：重构 `src/components/LightboxModal.tsx` 并新增 `src/lib/annotation-canvas.ts`，将原跳转式 Agent 入口替换为沉浸式双层悬浮控台——上层为精简胶囊工具栏（「标注」自由画圈/笔触粗细/撤销/清空 + 右侧缩放百分比 `- 100% +`），下层为 `44px` 单行精修输入框（左：内联红点标注徽章 + 单行输入；右：CLI/模型切换 + 圆形发送/停止按钮）。画布叠加层与图片共享归一化 `[0..1]` 坐标系，缩放至任意倍率仍 `< 0.001px` 贴合；支持不关闭预览实时挂载新版本并自动展开中轴线前后对比。
  2. **双图视觉标注直出生图后端与指引图输出防误捕**：在 `server/job-runner.mjs`、`server/pixel-repair.mjs` 与 `server/desktop-server.mjs` 新增 `POST /api/board/annotated-edit` 与 `runAnnotatedEdit`（发送 `@图1` 纯净原图 + `@图2` 红线标注指引图 + 归一化区域坐标 + 强防红线残留负向词，支持无标注纯对话精修及 `compositeAnnotationStrokesRgba` 像素级擦除保护）；同步将所有输入指引图（`annotated-guide.png`、`target-mask-guide-*.png`）移至 `jobs/.guides/` 并在 `server/providers/{utils,antigravity-cli,codex-cli}.mjs` 全链路扫描中透传 `excludePaths`，根绝 CLI 误把输入指引图截获为输出图的隐患。
  3. **建立全局胶囊四边等距设计规范并全仓拉齐**：新建根目录 [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) 并在 `AGENTS.md` 强制关联，定义 `--nc-capsule-inset: 4px` / `--nc-capsule-inset-sm: 3px` 与高度公式 `H = H_item + 2*inset + 2*border`；全量排查并统一 `.nc-lb-tool-capsule`、`.nc-lb-top-actions`、`.nc-lightbox-info-pill`、`.nc-lb-composer`、`.mc-image-action-bar`、`.nc-bottom-dock`、`.nc-hud-top-left/right`、`.nc-bottom-left`、`.nc-corner-group`、`.mc-shell-inline-controls` 与 `.nc-media-hover-pill` 四边等距；将 `.nc-lightbox-stage` 改为相对 `.mc-shell-body` 的 `position: absolute; inset: 0`，使预览顶栏左右边距 `16px === 16px` 严格对称并自然避让 macOS 红绿灯。
  4. **新增官方内置「移除背景」Skill（`remove-background`）**：在 `server/skills.mjs`、`skills-registry/manifest.json`（升至 `2026.12.28.1`）、`SkillNode.tsx` 与 `SkillStoreModal.tsx` 新增「移除背景」Skill（支持纯白/浅灰/深灰底色与完全去背/柔和接地影选项，官方内置 Skill 扩展至 8 项）。
- **涉及范围**：`DESIGN_SYSTEM.md`、`AGENTS.md`、`skills-registry/manifest.json`、`server/pixel-repair.mjs`、`server/job-runner.mjs`、`server/desktop-server.mjs`、`server/skills.mjs`、`server/providers/utils.mjs`、`server/providers/antigravity-cli.mjs`、`server/providers/codex-cli.mjs`、`src/lib/annotation-canvas.ts`、`src/store/canvas-store.ts`、`src/components/LightboxModal.tsx`、`src/components/SkillStoreModal.tsx`、`src/components/nodes/SkillNode.tsx`、`src/styles/app.css`、`tests/skills.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `29768d2`（`v1.16.2`；本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 与 `npm test` **51/51** 全通过；真实 Chromium 浏览器完成红圈标注→双图发送→`v3 ✦` 自动切换与 75% 中轴线前后对比（右侧干净无红圈无水印）、6 类胶囊四边内边距精确 `4.0px`（`5px` 含 1px 描边，误差 `0.0px`）、顶栏左右边距精确 `16px === 16px` 及 Skill 商店 8 项含「移除背景」实机验收；已重打 `v1.17.0` 热更新包与签名版 `Anvel.app` 并重启生效。

## 2026-12-27 22:42 — Anvel 1.16.2：多人单插槽定向保护（零串改）+ Skill 商店在线热刷新 + 喜怒哀乐四轴「表情调节」Skill + 工具栏更名「识别人物」
- **改动步骤**：
  1. **多人合影局部替换/调表情三层精准锁定防串改**：在 `src/lib/image-presets.ts` 强化定向提示词（精确列出人物总数、目标坐标与其余未连入人物逐一禁止修改清单），并把工具栏与节点预设名由「替换人物」统一更名为「识别人物」；在 `server/dag.mjs` 导出 `targetedCharacterReplace`（支持人形 `body` / 表情 `face` 模式）；在 `server/pixel-repair.mjs` 与 `server/job-runner.mjs` 新增生图前黑白定位蒙版参考图（`@图N`）+ 生图后纯 JS 像素级回贴保护（`compositeTargetedRegionsRgba`：Voronoi 边界划分、未选人脸硬屏蔽、NCC 构图对齐校验与羽化边缘曝光匹配，未连入人物区域 100% 比特级锁定为 `@图1` 原像素）；同步在 `src/store/canvas-store.ts` 补齐断线/删点/改参时自动刷新提示词。
  2. **Skill 商店声明式云端在线热刷新（免升级客户端）**：新增仓库根目录官方清单 `skills-registry/manifest.json`（含 7 项已校验 Skill）；在 `server/skills.mjs` 实现 HTTPS 拉取（GitHub Raw 主源 + jsDelivr 回退）、严格 Schema 白名单清洗（禁止远程注入未审计 `local-script` 执行引擎，保证零远程代码执行风险）、磁盘缓存（`skills-registry-cache.json`）与即时内存生效；在 `server/desktop-server.mjs` 新增 `GET /api/skills?refresh=1` 与 `POST /api/skills/refresh`（支持 `skillsCachePath` 测试隔离），在 `SkillStoreModal.tsx` 增加右上角「在线刷新」按钮、每卡版本号与底部同步状态提示。
  3. **新增「表情调节」四轴 Skill 及指定人物插槽直连**：在 `server/skills.mjs`、`skills-registry/manifest.json` 与 `src/components/nodes/SkillNode.tsx` 内置 `expression-adjust`（喜/怒/哀/乐 0–100 四轴滑块、实时情绪徽章、一键「归零」）；扩展 `server/dag.mjs`、`src/lib/dag.ts`、`InputSlotPanel.tsx` 与 `GenerateNode.tsx`，允许 `supportsPersonSlot` Skill 既连普通图片节点主输入口，也直连「识别人物」指定人物插槽（`slot-in-character-1..N`），自动高亮该人物框（4 人以上紧凑序号防遮挡）、实时同步提示词并在生图时以 `face` 模式像素锁定其余人物。
  4. **交互与排版细节修复**：在 `src/styles/app.css` 为 `.nc-busy-overlay` / `.nc-busy-content` / `.nc-busy-label` / `.nc-busy-timer` 与 `.nc-fail-layer` 显式恢复行高（`1.3–1.4`），彻底解决有图卡片 `.nc-media-stage.has-image`（`line-height: 0`）导致「图片生成中」与计时器垂直重叠的问题；在 `src/components/CanvasWorkspace.tsx` 为 `<ReactFlow>` 显式关闭 `zoomOnDoubleClick={false}` 与 `autoPanOnConnect={false}`，消除连线时意外触发画板聚焦放大或自动平移的打断感，并支持将「表情调节」Skill 直接拖放到人物插槽整行完成连接。
- **涉及范围**：`skills-registry/manifest.json`、`server/pixel-repair.mjs`、`server/dag.mjs`、`server/job-runner.mjs`、`server/skills.mjs`、`server/desktop-server.mjs`、`src/types.ts`、`src/lib/dag.ts`、`src/lib/image-presets.ts`、`src/store/canvas-store.ts`、`src/components/CanvasWorkspace.tsx`、`src/components/SkillStoreModal.tsx`、`src/components/nodes/SkillNode.tsx`、`src/components/nodes/InputSlotPanel.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/styles/app.css`、`tests/skills.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `8e09c24`（`v1.16.1`；本次已推送 `main` 与标签 `v1.16.2` 触发 GitHub Release 自动构建）。
- **验证结果**：`npm run build` 与 `npm test` **50/50** 全通过（含 5 人合影仅连 1 槽模拟全员串脸后的像素级 `maxDiff === 0` 锁定单测、四轴表情插槽联动端到端测试、云端清单热更新与防恶意 `local-script` 测试及 `/api/skills` HTTP 回归）；真实 Chromium 浏览器实机验收「识别人物」工具栏、Skill 商店首次打开/在线刷新、四轴表情直连人物 #2 插槽、有图生成态「图片生成中」与计时器 `+7.2px` 零重叠间距及连线/双击全程画布视口零缩放零漂移；已重打 `v1.16.2` 热更新包与签名版 `Anvel.app` 重启生效并推送发布。

## 2026-12-27 22:13 — Anvel 1.16.1：根治图片/生图节点提示词输入框打完字光标跳回最前的 Bug
- **改动步骤**：
  1. **定位根本原因（3 处叠加触发）**：经浏览器事件轨迹实测确认，ReactFlow 的节点 `data` prop 比 Zustand `nodes` 晚 1 拍更新，叠加 `GenerateNode` 每次渲染生成新 `refItems` 数组导致 `PromptMentionInput` 的 `useEffect([value, refMap])` 先用旧 `value` 抹空刚打入的 DOM 再用新 `value` 以 `savedCaret = 0` 重绘；同时 `handleCompositionEnd` 同步全量 `replaceChildren`、`contentEditable` 内 `.is-empty::before` 伪元素销毁触发 Blink 布局重置，以及 `setStartAfter(contentEditable=false 徽章)` 被 Blink 向左规范化到徽章前。
  2. **重构 `PromptMentionInput.tsx` 同步与选区机制**：拆分为「仅监听 `[value]` 的外部同步 Effect」与「仅监听 `[refMap, refSignature, activeOcc]` 的原地徽章元数据刷新 Effect」，引入本地回显队列（`pendingEchoesRef`）拦截 1 拍延迟的自身回流，彻底做到打字、中文 IME 上屏与原生回车换行零整树重绘；仅在手打 `@图N` 时原地局部替换对应文本节点并在徽章后落入 `\u200B` 护卫文本节点（配合单次 `Backspace` 清理徽章与序列化过滤），保证光标稳停徽章之后。
  3. **外移占位层与稳定 `refItems` 引用**：将 `src/styles/app.css` 中 `.nc-mention-editor.is-empty::before` 改为外层独立绝对定位兄弟节点 `.nc-mention-placeholder`，避免空/非空切换扰动 `contentEditable` 布局；在 `src/components/nodes/GenerateNode.tsx` 使用 `useMemo` 稳定 `mentionRefItems` 引用；版本号升至 `1.16.1` 以便双端热更新自动送达。
- **涉及范围**：`src/components/PromptMentionInput.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/styles/app.css`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `b4b5c42`（已创建 `v1.16.1` 提交与标签并推送远端）。
- **验证结果**：`npm run build` 与 `npm test` **47/47** 全通过；真实 Chromium 浏览器 6 项全量回归（空框首字+600ms防抖连打、单次 `Enter` 换行连打、手打 `@图1` 升级徽章后继续输入、`⌘A+Backspace` 清空恢复占位符再重打、单次 `Backspace` 删徽章、外部点击风格标签注入）全部 100% 通过且零控制台报错，核验 `canvas.json` 落盘文本纯净无残留；已重打 `v1.16.1` 热更新包与签名版 `Anvel.app` 并重启生效。

## 2026-12-27 19:18 — 品牌全面焕新为 Anvel：替换新 Logo、全量更名、全彩镭射开屏动效与 README 理念重写
- **改动步骤**：
  1. **新 Logo 源图入仓与全平台纯 JS 图标生成（`scripts/generate-icons.mjs`）**：将 2000×2000 镭射恶魔角×天使光环主图保存至 `assets/icons/logo-source.jpg`，基于仓库零依赖解码器重构 `generate-icons.mjs`，一键生成 macOS/Windows 圆角桌面图标（`icon.png` / `icon.icns` / `icon.ico`）、`128×128` 顶栏图标（`src/assets/anvel-icon-128.png`）与径向去背透明徽标（`src/assets/anvel-emblem.png`），CI 与双端打包零外部依赖。
  2. **品牌组件与 WebGL2 液态开屏全彩升级**：更新 `src/components/MeonMark.tsx`（新增 `AnvelMark` 导出并保留 `MeonMark` 兼容别名）与 `src/components/OilIntroCanvas.tsx`（启用 `uKeep = 1` 保留徽标完整全彩镭射质感、字标改为 `Anvel`、深浅色自动切换字色）；`src/main.tsx` 动态注入内联 favicon，确保 `dist/app.html` 维持 100% 纯单文件离线构建。
  3. **全量产品名改为 Anvel（保持存储与更新向后兼容）**：统一更新 `package.json`（`productName` / DMG / NSIS / 权限文案）、`app.html`、`desktop/main.mjs`（菜单/窗口标题/退出提示）、`src/App.tsx`、`ProjectHub.tsx`、`Toolbar.tsx`、`canvas-store.ts`、`desktop-client.ts`、`LightboxModal.tsx`、`server/agent-chat.mjs`、`server/desktop-server.mjs` 及发布脚本/CI 工作流名；自主假设：保留既有 `com.meon.canvas`、`~/Documents/MeonCanvas`、`heyMeons/meon-canvas` 更新源与 `meon-canvas-bundle-*.tar.gz` 命名，防止老用户升级丢失本地项目列表或热更新断链。
  4. **重写 GitHub `README.md`**：顶部居中嵌入新 Logo，系统梳理「打破额度门槛复用已有 Agent 会员降本」「无限画布上下文隔离提速」「所见即所得视觉 Mix 创作感」三大产品初衷，并将 `Anvel`（`Angel + Devil → An + v + el`）的构词空间嵌套、尖角×光环视觉同构与天使秩序×恶魔突破的对立共生逻辑完整映射到无限画布理念中。
- **涉及范围**：`assets/icons/logo-source.jpg`、`assets/icons/icon.{png,icns,ico}`（移除旧 `icon.svg`）、`src/assets/anvel-{icon-128,emblem}.png`、`scripts/generate-icons.mjs`、`src/components/MeonMark.tsx`、`src/components/OilIntroCanvas.tsx`、`src/main.tsx`、`app.html`、`package.json`、`src/App.tsx`、`src/components/ProjectHub.tsx`、`src/components/Toolbar.tsx`、`src/store/canvas-store.ts`、`src/lib/desktop-client.ts`、`src/components/LightboxModal.tsx`、`desktop/main.mjs`、`server/agent-chat.mjs`、`server/desktop-server.mjs`、`scripts/build-update-bundle.mjs`、`scripts/publish-github-release.mjs`、`.github/workflows/build-release.yml`、`README.md`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `f66a7b5`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run icons`、`npm run build`（单文件 `dist/app.html` 零外链散落）与 `npm test` **47/47** 全通过；隔离服务实机截图验收深浅色开屏全彩徽标+字标、项目中心顶栏 `Anvel` 与标题均无报错；`npm run dist:update` 与 `npm run dist:mac` + `codesign --verify --deep --strict "release/mac-arm64/Anvel.app"` 全部通过并已重启切换为新版 `Anvel.app`。

## 2026-12-27 16:35 — 人物数量与位置识别提速 6–14 倍（512px 代理缩图 + 自动降档 `-low` + 优先 Codex `-i` 直传 + 流式早截断 + 同图缓存）
- **改动步骤**：
  1. **纯 JS 512px 视觉代理缩图（`server/analysis.mjs` `createVisionProxyImage`）**：识别前在本地用纯 JS 将多兆 2K/4K 原图缩成 512px 轻量 JPG（约 35KB，耗时 ~0.08s），归一化比例坐标 `0..1` 100% 等价，彻底消除大图读取与视觉编码延迟。
  2. **自动降档轻量模型 + 优先直传 CLI + 流式 JSON 早截断**：新增 `downgradeToFastModel` 将 `xhigh/high/medium`（如本机配置的 `gemini-helium-xhigh`）自动降档至同族 `-low`；`detectPeopleInImage` 优先走 `codex-cli -i` 直传（省去 AGY 调 `read_file` 的一整轮 LLM 往返，未接 Codex 时自动回退 AGY `-low`），并在 `runAgyAnalysis` / `runCodexAnalysis` 增加流式 JSON 闭合即刻早截断、同步精简识别指令。
  3. **按 `assetId` 持久化板内识别缓存（`server/desktop-server.mjs`）**：首次识别结果写入 `.meon/subject-cache.json`，同图再次点击「替换人物」`< 5ms` 秒出框；点击预览右上角「重识别」传 `force: true` 强制刷新。
- **涉及范围**：`server/analysis.mjs`、`server/desktop-server.mjs`、`src/store/canvas-store.ts`、`src/components/nodes/GenerateNode.tsx`、`tests/skills.test.mjs`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `712725b`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 通过；`npm test` **47/47** 全通过；真实双人图实测从 62–139 秒压缩至 **~9.7 秒**（同图二次命中缓存 **< 0.05 秒**）；`v1.16.0` 热更新包与 Mac 签名包重建并重启生效。

## 2026-12-27 16:20 — Meon Canvas 1.16.0：高清修复/三视图迁入 Skill 商店 + 多人物识别框选与插槽高亮联动 + 图片节点右下角锁比例缩放
- **改动步骤**：
  1. **高清修复与角色三视图迁入官方内置 Skill 商店**：从图片顶栏工具条（`src/lib/image-presets.ts`、`ImageActionToolbar.tsx`）移除最后两项「高清修复」「三视图」，顶栏精简为 5 项定向编辑预设；在 `server/skills.mjs` 新增 `hd-upscale`（支持自然/超清/极锐档位 + 保留更高分辨率的锁定原色后处理）与 `character-turnaround`（支持纯白/浅灰/深灰背景与自然站立/A-Pose），商店分类升级为「全部 / 图像修复 / 增强与衍生」（共 6 项官方内置白名单 Skill）。
  2. **「替换人物」升级为多人物识图框选 + 专属人物插槽 + 连接高亮联动**：在 `server/analysis.mjs` 与 `server/desktop-server.mjs` 新增 `detectPeopleInImage` 与 `POST /api/board/detect-subjects` 识图定位接口（返回归一化人形框 `bbox`、人脸框 `faceBbox`、方位与称呼）；点击「替换人物」后自动识别图中全部人物，在新节点原图预览上绘制对应编号的人形框/人脸框（支持一键切换「人形框 / 人脸框」与「重识别」）并在底部生成多行专属人物插槽（`slot-in-character-1..N`）；当任意人物插槽连入或上传替换图时，对应人物框切换为高亮度发光实线框并展示「缩略图 + `编号 → @图N`」角标（未连接框柔和退让），同时自动编译只替换已连入位置的精准中文提示词；同步更新 `server/dag.mjs`、`src/lib/dag.ts` 与 `server/graph-mutations.mjs` 支持多插槽确定性排序与 `subjectDetection.sourceUrl` 跨端口重水合。
  3. **上传/生成图片节点右下角锁比例缩放**：在 `GenerateNode.tsx` 图片卡右下角新增弧形拖动手柄（`[data-action="resize-card"]`），基于画布缩放倍率与图片自然宽高比严格锁比例缩放（`180–960px`），默认上传/生成仍保持统一初始宽度 `360px`；通过 `--nc-card-w` 变量让图片卡、底部插槽面板与画面参考面板 1:1 同步等宽，拖动时展示实时像素胶囊，双击角标一键恢复默认 `360px`。
- **涉及范围**：`server/analysis.mjs`、`server/desktop-server.mjs`、`server/dag.mjs`、`server/graph-mutations.mjs`、`server/pixel-repair.mjs`、`server/skills.mjs`、`server/job-runner.mjs`、`src/types.ts`、`src/lib/dag.ts`、`src/lib/image-presets.ts`、`src/store/canvas-store.ts`、`src/components/nodes/ImageActionToolbar.tsx`、`src/components/nodes/InputSlotPanel.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/SkillStoreModal.tsx`、`src/components/nodes/SkillNode.tsx`、`src/components/SettingsModal.tsx`、`src/styles/app.css`、`tests/skills.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `a2dc221`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：
  - `npm run build` 通过；`npm test` **47/47** 全部通过（含 6 项官方内置 Skill 校验、多人物检测坐标归一化、多插槽 DAG 顺序、`subjectDetection` 跨端口 URL 重水合测试）。
  - 隔离浏览器实拍验收：确认 5 键顶栏、6 项 Skill 商店、双人原图人形框/人脸框切换、插槽 2 连入后高亮框联动与精准提示词同步、右下角缩放比例误差 `0.00025` 且底部插槽 `0px` 偏差 1:1 等宽、双击复原 `360px`，并修复了角标内迷你缩略图被通配 img 规则拉宽的样式细节。
  - `v1.16.0` 热更新包与 macOS 签名包重建校验并重启生效。

## 2026-12-27 04:04 — 修复生成式去噪变色/压黑位及暗部颗粒碎纹色带（三阶段频率分离数学锁色 + 无损 PNG）
- **改动步骤**：
  1. **定位实测图根因**：对比实测暗黑哥特样图（`1127×1376 PNG`）与原生成结果（`895×1093 JPEG`），确认纯靠提示词无法阻止生图模型经 VAE 重编码产生的肤色偏暖（冷瓷白变暖蜜桃）、黑位压死（`33.5 → 30.4`）以及降采样 + JPEG 8×8 压缩反增暗部脏块与渐变色带。
  2. **新增频率分离锁色/锁光影 + 暗部去颗粒/去碎纹/去色带引擎（`server/pixel-repair.mjs`）**：新增 `lockColorAndCleanArtifactsRgba`（Catmull-Rom 还原精确原图分辨率 → 低频亮度场锁定原图黑位/暗角/光影曲线 → 2×2 奇偶网格消除 → 暗部强权重紧保边引导滤波消除 1–4px 暗部颗粒/碎纹/8×8 块与 8-bit 渐变色带 → 色度自引导滤波 100% 锁定原图滤镜/色光/肤色且彩色边缘 0 串色 → IGN 蓝噪声三角抖动消除色带且无斜纹）；同步将暗部去颗粒/去彩噪/去色带与无损 PNG 输出接入零依赖 `demazeRgbaImage`。
  3. **三阶段流水线接线（`server/skills.mjs`、`server/job-runner.mjs`）**：`material-regen-denoise` 与 `gpt-clean-redraw` 出图后自动执行阶段 3（`runColorLockPostProcess`），强制无损 PNG 落盘并写入 `rgb_mean_drift` / `shadow_drift` / `restored_size` 诊断指标。
- **涉及范围**：`server/pixel-repair.mjs`、`server/skills.mjs`、`server/job-runner.mjs`、`src/components/SkillStoreModal.tsx`、`tests/skills.test.mjs`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `017e626`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：
  - `npm run build` 通过；`npm test` **46/46** 全部通过（含频率分离锁色、原分辨率恢复与暗部去颗粒单测）。
  - 真实样图（`1127×1376`）实测：Stage-3 锁色去噪 `rgb_mean_drift = 0`、`shadow_drift = 0.5`、`edge_preservation = 99.98%`、原尺寸 `1127×1376` 无损 PNG 输出（`0.79s`），6 倍暗部拉伸验证无颗粒/无 8×8 块/无色带且冷灰哥特滤镜与黑袍哑光纽扣完整保留；零依赖 `GPT 迷宫纹去噪` 同步实现暗部去噪去色带（`edge_preservation = 99.71%`）。
  - `v1.15.1` 热更新包与 Mac 签名包重建校验并重启生效。

## 2026-12-27 03:40 — Meon Canvas 1.15.1：新增两阶段「材质重生去噪」Skill（锁定原图滤镜光影）+ 提示词 `@图N` 点击快切图片
- **改动步骤**：
  1. **两阶段识图→图生图「材质重生去噪」内置 Skill（`material-regen-denoise`）**：扩展 `server/analysis.mjs` 导出通用多 CLI 识图入口 `runVisionInstructionOnImage`（支持 AGY / Codex / Claude / Gemini 自动容错切换，Codex 侧启用低推理快速通道）；在 `server/skills.mjs` 与 `server/job-runner.mjs` 按 UU 远程传入的提示词规则实现两阶段流水线——阶段 1 先按「全场景结构与氛围参数解析 → 保风格材质重生策略 → 5 模块中文重绘提示词」识别原图并生成专属修复提示词，阶段 2 带着该新提示词与 `@图1` 执行全局图生图去噪（默认优先跨模型），并将新生成的修复提示词完整存入结果版本的 `promptSnapshot` 与 `skillMeta.generatedPrompt`（全屏预览点击提示词可随时查看复制）。
  2. **风格、滤镜、色彩与光影绝对锁定（专清 ChatGPT 多轮噪点）**：在 `material-regen-denoise` 与 `gpt-clean-redraw` 顶层强制注入 `MATERIAL_REGEN_STYLE_LOCK_CLAUSE` 与去伪影负向约束，严禁把原图氛围滤镜、艺术媒介、色彩分级与戏剧光影洗成平淡普通棚拍，仅定向清除不和谐杂质与 ChatGPT/GPT 多轮生图特有的迷宫纹/蚯蚓纹/斜向网格/微碎亮斑噪点；节点卡片支持 `主体策略（自动 / 人物 / 产品 / 人+物）` 单行切换，按策略自动/强制注入人物肌理重构与产品精修条款。
  3. **提示词输入框内 `@图N` 点击快速切图交互**：新增 `src/components/PromptMentionInput.tsx` 接入 `GenerateNode.tsx`，将提示词文本里的 `@图1` / `@图2` 等引用直接渲染为带迷你缩略图与箭头的行内可点击胶囊（底层仍存储纯文本 `@图N`，兼容中文输入法、复制粘贴与全部预设）；点击任意 `@图N` 胶囊即可原地弹出高对比度切换浮层（支持「仅换此项 / 替换全部 @图N」与「添加新参考图」），一键切换当前节点上下文中的不同图片，无需删字重打。
  4. **版本递增至 `1.15.1` 并重打本机 Mac 包**：更新 `package.json` 版本号以便随时向 Windows 推送 `v1.15.1` 热更新，修复 `.nc-skill-seg` 4 按钮单行等分网格，重建签名并平滑重启本机 `Meon Canvas.app`。
- **涉及范围**：`server/analysis.mjs`、`server/skills.mjs`、`server/job-runner.mjs`、`src/types.ts`、`src/components/PromptMentionInput.tsx`（新增）、`src/components/nodes/GenerateNode.tsx`、`src/components/SkillStoreModal.tsx`、`src/components/nodes/SkillNode.tsx`、`src/components/SettingsModal.tsx`、`src/styles/app.css`、`tests/skills.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `0cab914`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：
  - `npm run build` 通过；`npm test` **45/45** 全部通过（含新增 `material-regen-denoise` 滤镜光影锁定、人物/产品条款按策略精准拼接与两阶段 `JobRunner` 端到端流水线测试）。
  - 隔离浏览器视觉实测验收（0 控制台报错）：确认提示词内 `@图1`/`@图2` 缩略图胶囊渲染、点击弹出 `切换引用图片` 浮层、单次精准切换与追加插入、Skill 商店严格 4 项内置白名单，以及 `材质重生去噪` 卡片 `主体策略` 4 按钮单行等宽排布。
  - `v1.15.1` 热更新包与 macOS 签名包校验及重启验收通过。

## 2026-12-27 03:06 — Skill 商店收口为纯官方内置校验白名单（移除本地目录自动检索）
- **改动步骤**：
  1. 移除 `server/skills.mjs` 中全部本地目录扫描（`resolveSkillSearchDirs`、`scanLocalMarkdownSkills`、`parseSkillFrontmatter` 及本地 `SKILL.md` 读取逻辑），`discoverSkillCatalog()` 与 `findSkillInCatalog()` 仅返回经过校验的 3 项内置 Skill（`GPT 迷宫纹去噪`、`GPT 去噪洗图`、`Banana 偏粉校色`），并在 `server/job-runner.mjs` 强制拒绝任何非白名单 Skill 执行。
  2. 清理 `src/types.ts`、`src/components/SkillStoreModal.tsx` 与 `src/components/nodes/SkillNode.tsx` 中「本地已装」Tab、本地 SKILL.md 徽章及外部安装命令按钮，商店仅保留「全部 / 图像修复 / 质感洗图」与「官方内置」状态文案。
  3. 更新 `tests/skills.test.mjs` 验证即便本地 `workspaceDir/skills` 与 `MEON_SKILLS_DIR` 存在 `SKILL.md`，目录也严格仅返回 3 项内置 Skill；重建热更新包与 Mac 签名包并平滑重启本机 `Meon Canvas.app`。
- **涉及范围**：`server/skills.mjs`、`server/job-runner.mjs`、`server/desktop-server.mjs`、`src/types.ts`、`src/components/SkillStoreModal.tsx`、`src/components/nodes/SkillNode.tsx`、`tests/skills.test.mjs`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `3decc6d`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：`npm run build` 通过；`npm test` 44/44 全通过；热更新包、Mac 签名包校验与重启验收通过。

## 2026-12-27 02:55 — 零依赖纯 JS 内置像素去噪/校色引擎 + 设置弹窗版本号与手动检查更新
- **改动步骤**：
  1. **内置零依赖纯 JS 像素修复引擎（彻底移除 Python / `redskill` / Agent CLI 依赖）**：新增 `server/pixel-codec.mjs`（基于 `node:zlib` 的纯 JS PNG 编解码器，支持 1/2/4/8/16-bit 及 Adam7 交错与 Sub 滤镜压缩 + 零依赖打包版 `server/jpeg-codec.mjs`）与 `server/pixel-repair.mjs`（2×2 奇偶网格消除 + 32×32 重叠窗 Radix-2 2D FFT 亮度频谱迷宫纹去噪 + 孤立亮斑清理，以及纯 JS CIE LAB 三亮度分区 Banana 偏粉校色）；重构 `server/skills.mjs`、`server/job-runner.mjs`、`SkillStoreModal.tsx` 与 `SkillNode.tsx`，使「GPT 迷宫纹去噪」「Banana 偏粉校色」「GPT 去噪洗图」在任意空白 Mac/Windows 机器上全部标记 `installed: true`、开箱即用。
  2. **设置弹窗显著版本号与手动拉取更新（`SettingsModal.tsx`、`Toolbar.tsx`、`ProjectHub.tsx`、`server/desktop-server.mjs`）**：在设置弹窗顶栏新增全 Tab 可见的当前版本胶囊（`v1.15.0` + 有新版/最新/检查中实时状态，点击直达更新区）；将「目录与服务」升级为「目录与更新」并将「当前版本与软件更新」卡片置顶展示（当前版本号、是否最新状态胶囊、手动「检查更新」按钮、有新版时一键「立即更新 / 立即重启」、下载进度条、上次检查时间、`Releases` 直链及可折叠更新源），并修正服务端默认版本号回退与设置齿轮图标的新版提示点。
  3. **重打并重启本机 Mac 应用**：定位此前本机右键未见 Skill 是由于旧版进程（PID `56027`）常驻内存持有旧 `app.asar`；重打 `v1.15.0` 热更新包与 macOS 签名包后平滑重启本机 `Meon Canvas.app`。
- **涉及范围**：`server/jpeg-codec.mjs`（新增）、`server/pixel-codec.mjs`（新增）、`server/pixel-repair.mjs`（新增）、`server/skills.mjs`、`server/job-runner.mjs`、`server/desktop-server.mjs`、`src/components/SettingsModal.tsx`、`src/components/SkillStoreModal.tsx`、`src/components/nodes/SkillNode.tsx`、`src/components/Toolbar.tsx`、`src/components/ProjectHub.tsx`、`src/styles/app.css`、`tests/skills.test.mjs`、`package.json`、`package-lock.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `6c36ceb`（本次本地检查点 Commit 见最新 `git log -n 1`，未 `git push`）。
- **验证结果**：
  - `npm run build` 通过；`npm test` **44/44** 全部通过（含 PNG/JPEG 编解码、各向同性 GPT 迷宫纹真去噪与 0 色彩偏移、Banana 偏粉 LAB 校色、零 CLI/零 Python 环境下 `JobRunner` 端到端双 Skill 执行），并校验 `server/` 零 `node_modules` 运行时依赖。
  - 隔离浏览器端到端视觉验收（0 报错）：确认设置顶栏 `v1.15.0` 胶囊跳转、「目录与更新」置顶版本与手动更新卡片、Skill 商店「开箱即用 · 零依赖」标记，以及纯 JS 去噪将迷宫纹凸起由 `1495.19 → 170.02` 的全屏中轴对比实拍效果。
  - 热更新包（`release/updates/meon-canvas-bundle-1.15.0.tar.gz`）与 macOS 签名包（`codesign --verify --deep --strict`）重建并重启生效。

## 2026-12-27 02:35 — Meon Canvas 1.15.0：新增单向 Skill 节点、右键 Skill 商店、GPT 迷宫纹去噪就地生成与全屏中轴线前后对比
- **改动步骤**：
  1. **后端技能商店与双模式执行引擎（`server/skills.mjs` + `GET /api/skills`）**：新增内置技能目录（像素级 `GPT 迷宫纹去噪`、`Banana 偏粉校色` 与零依赖 MIT 指令洗图 `GPT 去噪洗图`）及本机多路径 `SKILL.md` 自动扫描；已通过 `redskill install ebzzhu6666` 安装并预热本地 Python 像素修复工具包（纯 CPU `numpy/Pillow/OpenCV`，零外部 CLI 依赖即可运行）；支持通过 `bash run.sh`（macOS/Linux）与 `powershell -File run.ps1`（Windows）跨平台调用，并自动返回去噪指标摘要。
  2. **严格单向 DAG 规则与原图就地生成（`server/dag.mjs`、`src/lib/dag.ts`、`server/job-runner.mjs`、`server/graph-mutations.mjs`）**：新增 `skill` 节点类型，强制仅暴露右侧输出口 `skill-out`、禁止被任何节点连入且仅允许连向 `generate` 图片节点左侧主输入口；`resolveGenerateInputs` 与 `JobRunner` 支持在已有图片的节点上直接就地运行 Skill（兼容上传图与任意 CLI 生图版本，本地像素 Skill 免接 Agent CLI 即可运行），生成结果自动作为新版本追加至原节点并记录 `skillMeta`（含原图引用与 URL 跨端口重水合）。
  3. **空白右键 Skill 商店与 Skill 节点卡片**：在 `CanvasWorkspace.tsx` 空白右键主菜单与「添加节点」子菜单新增「Skill（商店）」入口；新建 `SkillStoreModal.tsx`（搜索、分类筛选、2 列技能卡片、就绪状态/一键复制安装命令、一键添加到画布）与 `SkillNode.tsx`（仅右侧输出 `+`、去噪强度滑块/细节保留分段/强制处理与跨模型开关、连接计数与一键运行按钮）；`GenerateNode.tsx` 顶部标签与底部 Dock 展示已挂载 Skill 胶囊并将主按钮切换为「应用 Skill」。
  4. **全屏双击预览可拖拽中轴线前后对比（`LightboxModal.tsx`）**：双击由 Skill 生成的结果版本时自动开启中轴线分屏对比（左侧「生成前 · 原图」`clip-path` 精准裁切，右侧「生成后 · Skill」），支持左右拖拽 `1.5px` 白色中轴线与居中磨砂圆柄（`0–100%`，双击归中，`[`/`]` 微调），且在 `25%–800%` 滚轮缩放与拖拽平移时保持 1:1 像素对齐与等视觉尺寸手柄，底部胶囊新增「对比中 / 前后对比」切换按钮。
- **涉及范围**：`server/skills.mjs`（新增）、`server/dag.mjs`、`server/job-runner.mjs`、`server/graph-mutations.mjs`、`server/desktop-server.mjs`、`src/types.ts`、`src/lib/dag.ts`、`src/store/canvas-store.ts`、`src/components/nodes/SkillNode.tsx`（新增）、`src/components/SkillStoreModal.tsx`（新增）、`src/components/CanvasWorkspace.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/LightboxModal.tsx`、`src/App.tsx`、`src/styles/app.css`、`tests/skills.test.mjs`（新增）、`package.json`、`CHANGES.md`；并在工作区外 `skills/ebzzhu6666` 完成本机去噪技能安装与运行环境预热。
- **回档锚点**：Git 分支 `main`，基线 Commit `8020f1a`（本次本地检查点 Commit 见 `git log -n 1`，未 `git push`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `882.03 kB` / gzip `251.73 kB`）；`npm test` **41/41** 全部通过（含新增 Skill 单向 DAG 校验、原图就地捕获、`skillMeta` 跨端口 URL 重水合、本地 `SKILL.md` 扫描及真实调用 `ebzzhu6666` 去噪端到端测试）。
  - 隔离临时目录浏览器端到端验收（`1360×860`，0 控制台报错）：空白右键 → Skill 商店（14 项技能）→ 添加 `GPT 迷宫纹去噪`（验证仅 1 个右侧 `skill-out`、0 左侧端口）→ 拖拽连线至样图节点 → 原图就地运行真实去噪（`0.2s` 产出 `v2 ✦`）→ 双击自动进入全屏中轴线对比，左右拖动 `28% / 72% / 50%` 及滚轮缩放至 `170%` 全程流畅零遮挡。
  - 热更新包（`release/updates/meon-canvas-bundle-1.15.0.tar.gz`）与 macOS `.app`/`.dmg`（`codesign --verify --deep --strict`）构建验收通过。

## 2026-12-27 01:52 — 修复 GitHub Actions Windows 测试脚本与 macOS 隐式发布报错（补齐 Release 双端整包）
- **改动步骤**：
  1. 在 `tests/providers.test.mjs` 新增跨平台 `writeMockCliWrapper`（Windows 生成 `.cmd` 包装器、POSIX 生成 `.sh`）及带 `maxRetries` 的 `safeRmTempDir`，修复 Windows CI 下 `spawn EFTYPE` 与异步 `taskkill` 后清理临时目录 `EBUSY` 导致的测试失败。
  2. 在 `package.json` 的 `dist:mac` / `dist:win` / `dist:win:zip` 脚本中显式追加 `--publish never`，避免 `electron-builder` 命中 `v*` 标签时触发缺少 `GH_TOKEN` 的隐式发布检查（统一由 `.github/workflows/build-release.yml` 的 `action-gh-release` 上传至 GitHub Releases）。
- **涉及范围**：`tests/providers.test.mjs`、`package.json`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `755c318`。
- **验证结果**：本地 `npm test` 37/37 通过；推送 `main` 并重推 `v1.14.0` 标签触发 GitHub Actions 全三端构建。

## 2026-12-27 01:06 — Meon Canvas 1.14.0：绑定公开开源仓库 `heyMeons/meon-canvas` 并发布首发版本
- **改动步骤**：
  1. 在 `package.json` 写入 `meonUpdate.githubRepo: "heyMeons/meon-canvas"` 与开源 `repository`/`homepage` 元信息，使所有新分发的 Mac/Windows 初始安装包默认自动检测 `https://github.com/heyMeons/meon-canvas/releases/latest/download/latest.json`。
  2. 将 `AGENTS.md` 第 63 行中的本机绝对路径脱敏为通用描述，更新 `README.md` 指向默认仓库，并在 `.github/workflows/build-release.yml` 调整为先 `npm run build` 再 `npm test` 且由热更新包任务先行建好 Release，再由 Mac/Windows 任务并行附加上传整包；重打带默认更新源的双端安装包并推送 `main` 与 `v1.14.0` 标签触发自动发布。
- **涉及范围**：`package.json`、`AGENTS.md`、`README.md`、`CHANGES.md`。
- **回档锚点**：Git 分支 `main`，基线 Commit `bee1ffe`（本次提交后打 `v1.14.0` 标签）。
- **验证结果**：`npm test` 37/37、双端重打包与签名、推送远端 `heyMeons/meon-canvas` 与 CI 发布状态见输出。

## 2026-12-27 00:55 — Meon Canvas 1.14：跨平台 GitHub Releases 一键自动更新（防变砖热更新架构 + 右下角更新弹窗 + 开源发版流水线）
- **改动步骤**：
  1. **零依赖跨平台更新内核与防变砖启动器**：新增 `desktop/update-archive.mjs`（纯 Node POSIX ustar `.tar.gz` 打包/安全解压，支持 >100 字节长路径并严格拦截路径穿越/符号链接/gzip 炸弹、semver 比较与 HTTPS/回环 URL 校验）、`desktop/updater.mjs`（`UpdateManager`、SHA-256 严格校验、流式下载进度、外部更新目录原子写入、`minShellVersion` 底层壳版本检测、双阶段启动验证与崩溃自动回退/黑名单）及不可变薄入口 `desktop/boot.mjs`（`package.json` 入口切换为 `desktop/boot.mjs` 并升至 `v1.14.0`，热更新包写入 `userData/updates/`，彻底不改写 macOS `app.asar` 与 Windows 占用 `.exe`，不破坏应用签名）。
  2. **主进程更新 IPC 与安全重启接入**：重构 `desktop/main.mjs` 导出 `startDesktopApp(bootCtx)`，使用 Electron `net.fetch`（自动继承系统代理）拉取 GitHub Releases 的 `latest.json` 与 302 重定向更新包；新增启动 4 秒静默检查与每 6 小时周期巡检；下载校验完成后自动调用 `inspectShutdownWork` 落盘未保存编辑并在无运行中任务时通过 `app.releaseSingleInstanceLock()` + `app.relaunch()` 平滑重启（有任务运行则优雅滞留至 `ready-to-restart` 由用户决定重启时机）；扩展 `desktop/preload.cjs` 与 `server/config-store.mjs` 持久化 `updateManifestUrl`。
  3. **右下角更新弹窗与设置页管理入口**：新增 `src/components/UpdateToastCard.tsx` 并挂载至 `src/App.tsx` 全视图（启动页 / 项目库 / 画布），沿用纯中性黑白磨砂玻璃质感（深浅双色自适应，自动避让画布右下角 Agent 按钮、展开的 Agent 对话框与底部工具栏，`z-index: 80` 不遮挡设置/全屏模态框），完整呈现发现新版本、流式下载进度条、校验安装中、就绪重启、需升级整包与失败重试全状态；在 `src/components/SettingsModal.tsx`「目录与服务」新增「软件更新」与可折叠「更新源（`owner/repo` 或 `latest.json`）」配置。
  4. **开源发版与自动化 CI 流水线**：新增 `scripts/build-update-bundle.mjs`（生成约 416 KB 的 `meon-canvas-bundle-<ver>.tar.gz` + `latest.json`）、`scripts/publish-github-release.mjs`（支持 `--dry-run` 与 `--with-installers`）、`LICENSE`（MIT）与 `README.md`，升级 `.github/workflows/build-release.yml` 在推送 `v*` 标签时自动发布热更新包与 Mac/Windows 安装包至 GitHub Releases。
  - **自主假设**：按用户指示采用开源路线与 GitHub Releases 分发，默认 `LICENSE` 选用 MIT；由于当前 GitHub 插件待重新登录且尚未确定仓库名，`package.json` 的 `meonUpdate.githubRepo` 先留空，待确认仓库名后一键绑定并发布首个 Release。
- **涉及范围**：`desktop/update-archive.mjs`、`desktop/updater.mjs`、`desktop/boot.mjs`、`desktop/main.mjs`、`desktop/preload.cjs`、`server/config-store.mjs`、`src/types.ts`、`src/lib/desktop-client.ts`、`src/store/canvas-store.ts`、`src/components/UpdateToastCard.tsx`、`src/components/SettingsModal.tsx`、`src/App.tsx`、`src/styles/app.css`、`scripts/build-update-bundle.mjs`、`scripts/publish-github-release.mjs`、`tests/updater.test.mjs`、`.github/workflows/build-release.yml`、`package.json`、`LICENSE`、`README.md`、`CHANGES.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `e054342`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过；`npm test` **37/37** 通过（含新增 tar.gz 安全边界、302 重定向流式下载、SHA-256 篡改拦截、双阶段启动防变砖自动回退与新版整包接管单测）。
  - 隔离浏览器视觉与交互验收（`1360×860`）：启动页/画布暗亮双主题右下角弹窗、`立即更新` 进度条到就绪重启流转、设置页「软件更新」与展开「更新源」验证通过，并修复了对话框展开与模态框层级避让细节。
  - 双端重打包、热更新包构建、macOS 签名校验与实包冷启动验收见本次输出。

## 2026-12-26 17:50 — Meon Canvas 1.13：修复竖图自动整理重叠、重构双击图片全屏沉浸预览（滚轮缩放 + 拖拽平移 + 卡片磨砂胶囊）
- **改动步骤**：
  1. **修复高大于宽图片节点「自动整理」重叠**：重写 `src/lib/dag.ts`（`resolveNodeLayoutSize` / `autoLayoutNodesClient`）与 `server/dag.mjs`（`autoLayoutNodes`），告别写死的 `240/360` 估算高度；`src/store/canvas-store.ts` 的 `autoLayout` 直接采集实时 DOM `.nc-artboard-wrap` 不受画布缩放影响的 `offsetWidth`/`offsetHeight`（依次回退至 React Flow `node.measured` 及含 `inputSlot`/展开分析面板的类型兜底），纵向按每张卡真实高度 + `64px`（含上方浮动标题呼吸区）累加、横向按列内最大真实宽度 + `100px` 推进，并以父节点垂直中心排序。
  2. **重构双击图片预览为全屏沉浸看图（去弹窗 + 卡片质感胶囊 + 缩放拖拽）**：重写 `src/components/LightboxModal.tsx` 与 `src/styles/app.css`，取消独立弹窗卡片外壳（`.nc-lightbox-card`），改为铺满视口的全屏沉浸画布（`.nc-lightbox-stage`），顶部居中标题/模型胶囊（自动避让 macOS 红绿灯）、右上独立圆钮 `×`、底部悬浮版本胶囊与主操作胶囊条（`− 100% + ↺`、`提示词` 折叠气泡、`复制提示词`、`下载图片`、`Agent`）全部沿用画布卡片 `.nc-glass` 磨砂胶囊质感。
  3. **交互细节**：支持以鼠标指针为锚点的无滞后滚轮/触控板捏合缩放（`25%–800%`，阻塞底层画布滚动）、左键 1:1 拖拽平移（拖拽松手不误关闭，单击图片外空白或 `Esc` 关闭）、双击图片 `100% ↔ 220%` 切换、键盘 `+`/`-`/`0`/`←`/`→` 快捷操作及深浅双色自适应。
- **涉及范围**：`src/lib/dag.ts`、`server/dag.mjs`、`src/store/canvas-store.ts`、`src/components/LightboxModal.tsx`、`src/styles/app.css`、`tests/dag.test.mjs`、`CHANGES.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `bce46a9`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `837.00 kB` / gzip `241.61 kB`）；`npm test` **32/32** 通过（含新增多竖图真实测量高度与 `measuredSizes` 覆盖防重叠单测）。
  - 隔离临时目录浏览器端到端验收（`1280×800`，0 控制台报错）：3 张高竖图（`675px`/`758px`/`539px`）自动整理后精确排布在 `y=80 / 819 / 1641` 零重叠；双击全屏 `.nc-lightbox-card` 为 `0`、`.nc-lightbox-stage` `1280×800`；鼠标滚轮由 `100%` 放大至 `177%`、左键拖拽精准位移 `(-140, -90)` 且松手不误关、提示词气泡与重置/深浅模式全部正常。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`（112M）。

## 2026-12-25 18:25 — Meon Canvas 1.12：启动页升级为 MetalForge Oil Drop 液态光学入场动效（定格完成态 + 单启动按钮）
- **改动步骤**：
  1. **新增 WebGL2 液态油膜入场组件**：新建 `src/components/OilIntroCanvas.tsx`，1:1 移植 `metalforge.xyz/oil` 的 WebGL2 GLSL ES 3.00 光学折射、色散、双键影棚反射、漩涡涟漪与微浮雕（`puff=0.55`）Shader 及 10 阶段 Oil Drop 时间轴；使用 Canvas2D 高清绘制纯净 Meon M-node 矢量图标（`destination-out` 镂空节点内环）与 `[MeonMark] Meon Canvas` 锁排作为 mipmapped 纹理输入；播放至完整呈现定格帧（`~3.59s`）后自动停止 `requestAnimationFrame` 零占用常驻定格（不循环），深浅主题切换时实时重绘不重播，含 `prefers-reduced-motion` 直达定格帧、WebGL2 降级锁排与卸载显存释放。
  2. **极简化启动页**：改造 `src/components/ServiceLauncher.tsx` 与 `src/styles/app.css`，移除原副标题介绍文字与静态居中块，全屏铺设 `OilIntroCanvas` 与启动页背景纯中性色（`#0a0a0a` / `#fafafa`）无缝融底，下方仅保留单一居中「启动服务」胶囊按钮（在透镜展开落定时平滑浮现，保留启动中/失败重试与右上角主题、全屏控制）。
- **涉及范围**：`src/components/OilIntroCanvas.tsx`（新增）、`src/components/ServiceLauncher.tsx`、`src/styles/app.css`、`CHANGES.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `d493ab0`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 与 `npm test` **31/31** 通过。
  - 隔离临时目录浏览器多关键帧实拍验收（`1280×800`，0 控制台报错）：`0.58s` 圆角油膜折射 Meon 图标、`2.37s` 圆形透镜色散展开 `[MeonMark] Meon Canvas`、`4.50s` 与 `>6.2s` 持续定格完成态不循环、页面 `innerText` 仅含「启动服务」零介绍文案、切换浅色主题即时重绘不重播、点击「启动服务」正常进入「全部项目」。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`（112M）。

## 2026-12-25 18:10 — Meon Canvas 1.11：方案 A 榨干双 CLI 生图速度（禁深度思考/禁读图/Codex 提前抢图）与纯中性不透明报错底色统一
- **改动步骤**：
  1. **AGY 极速直通模式（砍掉子代理 `read_file` 与 13s 改写思考）**：重写 `server/providers/antigravity-cli.mjs` 的 `buildAgyInstruction`，将参考图绝对路径直接组装为 `generate_image` 的 `ImagePaths` 参数，并明确禁止 `image-generator` 先调 `read_file`、禁止扩写/改写用户提示词、禁止深度思考，首步唯一动作即直调 `generate_image`；配合既有 Early Capture 在出图瞬间拷贝并中止收尾，真实带参考图端到端耗时由旧版 80–100s 降至 **27.70s**。实测确认 `agy --model gemini-4-hydrogen-low` 与 `--effort none` 互斥、`agy --server` 仅支持交互会话，故未盲目引入冲突参数。
  2. **Codex 极速直通 + Early Capture + 轻量编排模型**：重写 `server/providers/codex-cli.mjs` 的 `buildCodexInstruction`（禁止思考扩写、禁止 shell 拷贝、禁止写中文总结）、在 `buildCodexExecArgs` 中新增 `-c notify=[]` 屏蔽 `SkyComputerUseClient` 回合通知；在 `generateWithCodexCli` 中新增按 `thread_id` 隔离的 250ms 轮询 Early Capture（检测到 `~/.codex/generated_images/<threadId>/` 新图稳定后立即拷贝至 `jobDir/result.<ext>` 并中止剩余 13–15s 尾巴）；同步将 `server/providers/index.mjs` 与 `src/store/canvas-store.ts` 的 Codex 默认 `imageGen` 推荐切至轻量视觉模型 `gpt-6.1-terra`（保留用户显式选择）。
  3. **统一空卡与有图报错底色（纯中性不透明，彻底去透色）**：将 `src/styles/app.css` 的 `.nc-fail-layer` 与 `.nc-fail-layer.has-backdrop` 统一为不透明 `background: var(--nc-board-bg-subtle)`（深色 `#1a1a1a`、浅色 `#f4f4f4`），移除半透明与 `backdrop-filter`，消除有图节点报错透出底图色相及与空卡明度不一致问题。
- **涉及范围**：`server/providers/antigravity-cli.mjs`、`server/providers/codex-cli.mjs`、`server/providers/index.mjs`、`src/store/canvas-store.ts`、`src/styles/app.css`、`tests/providers.test.mjs`、`CHANGES.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `92fee25`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `800.27 kB` / gzip `228.53 kB`）；`npm test` **31/31** 通过（含新增 AGY 直通指令断言与 Codex Early Capture 模拟子进程端到端单测）。
  - 真实 AGY 带参考图端到端基准实测：**27.70s** 完成出图与 Early Capture 收尾（`result.jpg` 221 KB，较优化前 80–100s 提速约 3×）；Codex 端已做参数与模拟子进程单测验证，未额外发起真实收费生图请求。
  - 隔离临时目录浏览器深浅双色验收（`1280×800`，0 控制台报错）：高饱和纯蓝底图报错卡与空卡报错底色完全一致（深色同为 `#1a1a1a`、浅色同为 `#f4f4f4`），零蓝色透色。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`（112M）。

## 2026-12-25 17:50 — Meon Canvas 1.10：扁平无嵌套报错态、MetalForge 紫峰星点生成动效、极简生成信息与插槽连接点同步联动
- **改动步骤**：
  1. **报错态彻底解开嵌套卡片**：移除 `GenerateNode.tsx` 与 `src/styles/app.css` 中的 `.nc-fail-card` 嵌套外壳及红色描边；空白节点报错时隐藏默认占位图标，直接在原节点卡片表面居中排布报错标题、提示与「重试」按钮（右上角静默 `×` 关闭，保留卡片整体拖拽，仅按钮设 `nodrag`）；有图节点报错时使用无描边同形半透明遮罩（深浅双色适配），同步纳入 `.nc-board-media.has-analysis-panel .nc-fail-layer` 底部直角切齐规则。
  2. **复刻 MetalForge `spike-purple` 生图动效与极简信息**：新增 `src/components/nodes/GeneratingEffectCanvas.tsx`，将用户配置的 48 项 MetalForge 参数（`#040406` 底色、`#3B1FE0`/`#8A6BFF` 双层三次贝塞尔波浪山峰、`animSpeed=3`/`animAmount=2`/`animSpread=1.5`/`waveFreq=2.55`/`lightSway=1`、`dotSpacing=12`/`dotSize=0.8`/`dotAmt=0.45` `twinkle` 正圆星点与 8-bit 防条带抖动）1:1 移植为轻量 WebGL Fragment Shader（带 2D Canvas 降级、后台标签页暂停、`prefers-reduced-motion` 静帧与卸载 `WEBGL_LOSE_CONTEXT` 显存释放）；清空生成中排队/进度文案与冗余按钮，仅保留旋转 loading 圈、「图片生成中」与实时等宽秒表（`tabular-nums`，取消按钮保留在底部 Dock）。
  3. **插槽连接点与主卡片加号严格同步显隐**：移除 `.mc-input-slot-panel .mc-slot-handle` 常驻 `opacity: 1 !important`，在 `src/styles/app.css` 中通过 `.nc-artboard-wrap:has(> .nc-board:hover, > .mc-input-slot-panel:hover, > .nc-board.is-selected)` 与 `.nc-canvas-wrap[data-connecting='true']` 统一驱动卡片主连接点与插槽连接点同帧出现、同帧消失。
- **涉及范围**：`src/components/nodes/GeneratingEffectCanvas.tsx`（新增）、`src/components/nodes/GenerateNode.tsx`、`src/components/nodes/InputSlotPanel.tsx`、`src/styles/app.css`、`CHANGES.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `fed695e`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `800.35 kB` / gzip `228.55 kB`）；`npm test` **31/31** 通过。
  - 隔离临时目录浏览器实拍与交互验收（`1280×800`，深浅双色，0 控制台报错）：WebGL 紫峰星点动效在 `3s → 5s → 6s → 37s → 55s` 连续流动且仅显示转圈+「图片生成中」+秒表；`.nc-fail-card` 为 `0`，空卡与有图卡报错直接平铺无嵌套描边且底缝切齐直角；未选中静息态卡片与插槽 `+` 均为 `opacity: 0`，hover 主卡或插槽或拖出连线（`data-connecting="true"`）时两者同步变为 `opacity: 1`，移回空白同步归零。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`（112M）。

## 2026-12-25 17:27 — Meon Canvas 1.9：全局「聊改」改名「Agent」、选中节点底部输入框居中对齐与生图链路大幅提速
- **改动步骤**：
  1. **「聊改」统一改名为「Agent」**：替换 `ImageNode.tsx`、`PromptNode.tsx`（含注释）、`GenerateNode.tsx`（两处）中的「聊改」以及 `LightboxModal.tsx` 中的「找 Agent 聊改」为「Agent」，保留 `AgentChatPanel.tsx` 悬停说明不变。
  2. **图片节点底部输入框与顶部工具条统一居中对齐**：将 `src/styles/app.css` 中 `.nc-node-dock-wrap` 从 `left: 0;` 改为 `left: 50%; transform: translateX(-50%);`，与 `.mc-image-action-bar` 共用节点水平中轴线。
  3. **生图链路耗时拆解与提速（AGY 编排提速 + Codex 去冗余 + 同节点多图并发）**：
     - 依据本机 3 条真实成功记录拆解，原 80.0s / 81.2s / 99.8s 耗时中真正 `generate_image` 仅 13–14s，其余 66–86s 消耗在冷启动、默认 `carbon-medium` 调度、`invoke_subagent` 返回后的空回复重试（6–18s）、`run_command(cp)`（11–35s）与结尾 JSON 退出（8–17s）。
     - `server/providers/antigravity-cli.mjs`：改写指令强制首步直接派发 `image-generator`、返回后立刻输出短句消灭空回复重试、禁止 shell `cp`；追踪 `init.conversation_id` 并在每 250ms 仅扫描本轮 `brain/<rootConvId>/` 顶层非隐藏新图（排除参考图路径与 `.user_uploaded`），连续两次 `size/mtimeMs` 稳定后即原子拷贝至 `jobDir/result.<ext>` 并中止剩余 CLI 收尾；顺带合并 `step_update.text_delta` 字符串拼接避免报错被逐行切碎。
     - `server/providers/index.mjs` & `src/store/canvas-store.ts`：`ROLE_MODEL_PRIORITY.imageGen` 优先推荐 `hydrogen-low`（仅影响未锁定默认模型，不改变子代理内置出图模型与用户显式选择）。
     - `server/providers/codex-cli.mjs`：新增 `readEnabledCodexMcpServers` 与 `buildCodexExecArgs`，传 `-c model_reasoning_effort="low"` 并逐项禁用已启用的无关 MCP（保留用户代理与端点配置，不盲目加 `--ignore-user-config`）。
     - `server/job-runner.mjs`：将同节点 `count = 2..4` 的串行循环改为上限 2 并发的 worker 池并支持部分成功保留。
- **涉及范围**：`src/components/nodes/ImageNode.tsx`、`src/components/nodes/PromptNode.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/LightboxModal.tsx`、`src/styles/app.css`、`src/store/canvas-store.ts`、`server/providers/antigravity-cli.mjs`、`server/providers/index.mjs`、`server/providers/codex-cli.mjs`、`server/job-runner.mjs`、`tests/providers.test.mjs`、`CHANGES.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `9690895`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `787.56 kB` / gzip `224.14 kB`）；`npm test` **31/31** 通过（含新增 AGY Early Capture 模拟端到端与 Codex 参数单测）。
  - 隔离临时目录浏览器验收（`1280×800`，0 控制台报错）：`document.body.innerText` 中「聊改」为 `0`；`.nc-board`、`.mc-image-action-bar`、`.nc-node-dock-wrap` 水平中心均为精确 `600px`；两节点右下角及灯箱 CTA 均显示「Agent」。
  - 真实 AGY 链路上游实测：启动至派发子代理与零空回复重试均通过（`c8624c5a` 在 10.07s 启动子代理、0 个 `ERROR_MESSAGE`、0 个 `run_command`），因当前上游 `gemini-nano-banana-3` 临时 `HTTP 503` 总失败返回已由旧版 ~119s 缩至 `21.50s`；Codex 参数优化未发起真实收费生图请求。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`（112M）。

## 2026-12-25 17:10 — Meon Canvas 1.8：画布/管理页右键「设为封面」、衔接容器切直角修复与设计规范沉淀
- **改动步骤**：
  1. **画布图片节点右键「设为封面」（设为当前画板封面）**：`server/storage.mjs` 为 `canvas.json` 新增 `coverFile` 持久化字段，`server/desktop-server.mjs` 新增 `POST /api/board/set-cover`，`server/workspace-fs.mjs` 统一按 `coverFile` 优先解析画板与文件夹预览封面；`CanvasWorkspace.tsx` 对含图片的节点右键菜单置顶加入「设为封面」（已设为当前封面时标示「当前封面」）。
  2. **画板管理页右键「设为封面」（设为上一层文件夹封面）**：`server/workspace-fs.mjs` 新增 `.meon-folder.json` 便携目录元数据与 `setParentFolderCoverFromBoard`（随文件夹分享保持有效，子画板重命名时自动同步指针），`server/desktop-server.mjs` 新增 `POST /api/fs/set-folder-cover`；`ProjectHub.tsx` 为画板卡片新增右键菜单与「设为封面」入口（已设为上级文件夹封面时标示「画板 · 封面」），并让 `GlassFolderCard` 的玻璃背板与最前景预览卡同时呈现选定封面。
  3. **修复衔接卡片内层圆角穿帮并写入双层设计规范**：定位到 `.nc-busy-overlay` 叠加 `nc-glass` 边框与写死的 `17px` 四角圆角导致在底部插槽接壤处露出圆弧拐角；改为 `border-radius: inherit; border: none; box-shadow: none;` 并在 `.nc-board-media.has-analysis-panel` 下统一将 `.nc-media-stage`、`.nc-media-dropzone`、`.nc-busy-overlay` 底侧清零为直角，同时移除选中态穿过横缝的叠影。将该「衔接容器切直角铁律」正式写入项目 `AGENTS.md` 与全局 `meon-ui-ux` 视觉几何规范手册。
- **涉及范围**：`server/storage.mjs`、`server/workspace-fs.mjs`、`server/desktop-server.mjs`、`src/types.ts`、`src/store/canvas-store.ts`、`src/components/CanvasWorkspace.tsx`、`src/components/ProjectHub.tsx`、`src/styles/app.css`、`tests/desktop-server.test.mjs`、`AGENTS.md`、`~/.gemini/config/skills/meon-ui-ux/references/visual-and-typography.md`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `643b735`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `787.53 kB` / gzip `224.17 kB`）；`npm test` **29/29** 通过（含新增画板封面与上级文件夹封面持久化及重命名同步集成测试）。
  - 隔离临时目录浏览器端到端实测：画布右键橙图设为 `画板A` 封面 → 返回管理页 `画板A` 即时切换为橙色封面 → 右键 `画板A` 设为上级文件夹封面并标示「画板 · 封面」→ 返回根目录 `封面验收项目` 磨砂玻璃文件夹背板与最前景悬停预览卡均呈现橙色封面；同时核实拼接卡片与插槽无缝直边贴合零圆角残影。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`；已重启运行最新版 `Meon Canvas.app`。

## 2026-12-25 17:00 — Meon Canvas 1.7：Windows 中文输入法修复、纯黑白点阵主题、磨砂玻璃文件夹与图片顶部 7 项预设工具栏及替换插槽
- **改动步骤**：
  1. **根治 Windows 桌面端中文输入法打字异常（按 1 个字母出 2 个相同字母）**：定位到节点内受控 `<input>`/`<textarea>` 在中文输入法组合态（`compositionstart`→`compositionupdate`）期间同步调用 `updateNodeData` 触发 Zustand/ReactFlow 重渲染与 `ResizeObserver` 布局变动，导致 Windows Chromium TSF 中断预编辑缓冲区并重复上屏字母；新增 `src/components/ImeInputs.tsx`（`<ImeInput />` / `<ImeTextarea />`，组合态期间完全交还原生 DOM 控制、`compositionend` 后统一同步外部状态、外部变更通过 `useLayoutEffect` 安全同步），全量替换 `PromptNode`、`GenerateNode`、`ConcatNode`、`ImageNode`、`ImageAnalysisPanel`、`AgentChatPanel` 的文本输入，移除 `PromptNode` 在 `visibility: hidden` 阶段触发的原生 `autoFocus`，并为全局快捷键与 `desktop/main.mjs` `before-input-event` 增补 `isComposing` 保护。
  2. **纯黑白中性配色 + 统一 22px 细点阵**：清除 `src/styles/app.css` 与 `desktop/main.mjs` 中深浅两套主题全部冷蓝偏色（深色改为纯中性黑 `#0a0a0a` / `#141414`，浅色改为纯中性白 `#fafafa` / `#ffffff`）；移除 `CanvasWorkspace.tsx` 大小不一的双层点阵（`nc-grid-major`），统一为单层 22px 细点阵，并在 `ProjectHub` 与 `ServiceLauncher` 同步应用 `22px` 径向细点阵工作台背景。
  3. **项目管理页接入磨砂玻璃文件夹卡片**：移植 `@kedhareswer/glass-folder-cards` 为 `src/components/GlassFolderCard.tsx`（3D 指针微倾、底部铰链前盖悬停倾仰、内页预览浮起、磨砂 `···` 快捷菜单、深浅双色自适应与即时桌面入场），接入 `ProjectHub.tsx` 文件夹列表（点击直接进入目录，预览图自动填充为内页卡片）。
  4. **图片节点交互重构（顶部 7 项预设工具栏 + 底部替换插槽）**：移除 `GenerateNode` 与 `ImageNode` 右上角「查看原图」「替换」悬浮钮（保留双击原图打开灯箱）；新增选中图片节点正上方悬浮工具栏 `ImageActionToolbar.tsx`，内置 **替换人物、替换衣服、替换发型、替换动作、复刻滤镜、高清修复、三视图** 7 项预设（点击即在右侧创建预填提示词并自动关联原图为 `@图1` 的生成节点）；前 5 项双图预设自动附带底部衔接式替换插槽面板 `InputSlotPanel.tsx`（沿用「画面参考」收起条视觉样式，带常驻左侧 `slot-in-replace` 目标连线口、拖线/拖图/一键上传自动连入 `@图2`），同步升级前后端 DAG（`src/lib/dag.ts`、`server/dag.mjs`）保证 `any-in` 恒为 `@图1`、`slot-in-*` 恒为 `@图2`。
- **涉及范围**：`src/components/ImeInputs.tsx`（新增）、`src/lib/image-presets.ts`（新增）、`src/components/GlassFolderCard.tsx`（新增）、`src/components/nodes/ImageActionToolbar.tsx`（新增）、`src/components/nodes/InputSlotPanel.tsx`（新增）、`src/types.ts`、`src/lib/dag.ts`、`server/dag.mjs`、`src/store/canvas-store.ts`、`src/components/CanvasWorkspace.tsx`、`src/components/ProjectHub.tsx`、`src/components/AgentChatPanel.tsx`、`src/components/nodes/PromptNode.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/nodes/ImageNode.tsx`、`src/components/nodes/ConcatNode.tsx`、`src/components/nodes/ImageAnalysisPanel.tsx`、`src/styles/app.css`、`desktop/main.mjs`、`tests/dag.test.mjs`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `61971b9`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `783.18 kB` / gzip `223.18 kB`）；`npm test` **28/28** 通过（含新增 `slot-in-*` 通道校验与 `@图1`/`@图2` 确定性顺序单元测试）。
  - 隔离临时目录浏览器真机渲染与交互实测（`1280×800`）：深浅纯黑白背景与单层 22px 细点阵、磨砂玻璃文件夹悬停倾仰与 `···` 菜单、空子目录即时高对比呈现、右上角按钮移除与双击灯箱、7 项顶部预设栏单行居中无折行、点击「替换人物 / 复刻滤镜 / 三视图」自动建点连线与底部 `@图2` 替换插槽无缝衔接、新建提示词节点中英文输入零重复全部通过。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`；已重启运行最新版 `Meon Canvas.app`。

## 2026-12-25 14:19 — Meon Canvas 1.6：模型品牌矢量图标、全局输入/选择框垂直居中规范与 503 生图报错直显修复
- **改动步骤**：
  1. **全站模型与平台矢量图标**：新增 `src/components/ModelBrandIcon.tsx`（Gemini 四芒星、Antigravity 悬浮 A 尖剪影、Claude 放射星芒、OpenAI/Codex 六边结），全量接入 `SettingsModal`（引擎与模型选择器、CLI 手风琴行及可选模型标签）、`GenerateNode`（节点底栏模型胶囊与 CLI/模型弹窗）和 `AgentChatPanel`（底栏模型触发器与下拉列表）。
  2. **全局输入框与选择框垂直居中规范**：新建自定义 `<BrandSelect />`（纯 Flex 布局，彻底绕开 Chromium 135+ 原生 `<select>` 偏顶与 `::picker-icon` 溢出换行怪癖，且下拉展开后每一项均带品牌矢量图标），并统一规范 `.nc-input`、`.nc-select` 与 `.nc-mini-select` 的垂直居中与 `::picker-icon` 隐藏。
  3. **定位并修复 Antigravity 生图报错遮蔽与空等**：查明实机生图无返回系上游 `gemini-nano-banana-3` 临时 `HTTP 503 (UNAVAILABLE): No capacity available`，且原 `antigravity-cli.mjs` 优先截取了 `stderr` 里的无关状态行 `root agent idle` 导致前端未展示真实原因；现已在指令中禁止遇到 503/限额时后台定时空等、优先透传模型真实报错文本，并在 `src/lib/job-error.ts` 新增清晰的 503 中文提示与切换 CLI 引导。
- **涉及范围**：`src/components/ModelBrandIcon.tsx`（新增）、`src/components/BrandSelect.tsx`（新增）、`src/components/SettingsModal.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/AgentChatPanel.tsx`、`src/lib/job-error.ts`、`src/styles/app.css`、`server/providers/antigravity-cli.mjs`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `eb09ea4`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `746.06 kB` / gzip `211.59 kB`）；`npm test` **27/27** 通过。
  - 浏览器实拍复核（`1280×800`，0 控制台报错）：设置页全部 `<BrandSelect />` 触发器与展开选项、路径 `<input>` 均视觉精确垂直居中，单右箭头无原生 `▼` 残留，Gemini 四芒星 / Antigravity / Claude / OpenAI 图标在设置页与节点底栏均清晰呈现。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`；已重启运行最新版 `Meon Canvas.app`。

## 2026-12-25 14:00 — Meon Canvas 1.5：修复设置弹窗横向滚动条与全站「先选模型、再拨推理档位」
- **改动步骤**：
  1. **根治设置弹窗底部横向滚动条**：定位到 `.mc-role-head` 右侧复位按钮误用向右展开的 `.nc-tip-left` 伪元素 Tooltip 叠加 `.nc-settings-body` 未设 `overflow-x: hidden` 导致横向溢出；改为 `.nc-tip-right` 并为 `.nc-settings-body` 增补 `overflow-x: hidden` 及弹性子项 `min-width: 0`。
  2. **重构模型按家族归组排序**：重写 `server/providers/antigravity-cli.mjs` 的 `sortAgyModelsByFamily`，按固定家族顺序（`Gemini Neon / Carbon / Hydrogen / Helium`、`Claude Opus/Sonnet 5.5`、`Orchestrator`）归组并严格按 `Low → Medium → High → XHigh` 排列，彻底解决同模型各档位被打散错排的问题。
  3. **全站统一「先选基础模型、再拨推理档位」交互**：新增 `src/lib/model-groups.ts` 统一聚合多档位模型，接入 `SettingsModal`（「模型设置」Tab 及 `CLI 接入` 折叠子项）、`GenerateNode` 底栏第 2 步模型弹窗与 `AgentChatPanel` 模型菜单——下拉/列表只展示去重后的基础模型（如 AGY 23 项精简为 8 项），选定多档位模型后下方自动展示独立「推理档位」分段拨杆（`Low | Medium | High | XHigh`），切换模型自动尽量保留当前档位。
- **涉及范围**：`server/providers/antigravity-cli.mjs`、`src/lib/model-groups.ts`（新增）、`src/components/SettingsModal.tsx`、`src/components/nodes/GenerateNode.tsx`、`src/components/AgentChatPanel.tsx`、`src/styles/app.css`、`tests/providers.test.mjs`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `4f5bdd4`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `739.20 kB` / gzip `209.40 kB`）；`npm test` **27/27** 通过（含新增 `sortAgyModelsByFamily` 单元测试）。
  - 浏览器实测（`1280×800`，隔离临时目录，0 控制台报错）：设置弹窗「模型设置」与展开后的「CLI 接入」底部均无横向滚动条；设置下拉与生图节点底栏均有序展示 8 个基础模型，点击 `Gemini Neon` 后展示 `Low | Medium | High | XHigh` 分段拨杆并能准确切换生效。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`；已重启运行最新版 `Meon Canvas.app`。

## 2026-12-25 13:48 — Meon Canvas 1.4：关闭前强制落盘、任务中断二次确认、视角自动保存与异常中断自愈
- **改动步骤**：
  1. **补齐自动保存与关闭前落盘闭环**：`canvas-store.ts` 新增 `hasPendingDirty`、`inflightSavePromise`、`saveViewport`（`CanvasWorkspace` 平移/缩放结束 `onMoveEnd` 自动防抖保存视角）与 `prepareForClose()`；Electron 主进程在关闭窗口或退出前先通过 `meon:window:prepare-close` 等待渲染进程把尚未过 420ms 防抖期的编辑落盘至仍存活的本地服务，避免旧版 `before-quit` 先杀服务导致最后一段编辑丢失。
  2. **新增关闭/退出/停止服务二次确认机制**：`server/desktop-server.mjs` 新增 `GET /api/activity` 汇总 `JobRunner`、`AnalysisRunner`、`AgentChatRunner` 实时活跃任务数；`desktop/main.mjs` 在 `Cmd+Q` 退出、Windows 关窗或设置中点停止/热重启且存在运行中任务或保存失败时弹出原生二次确认框，明确告知会被中断的未完成任务与已自动落盘不受影响的范围；macOS 点红叉关窗且有后台任务时提示服务将继续后台运行（按 `⌘Q` 才会中断）；用户点取消时返回 `canceled: true` 不误断 SSE 连接。
  3. **异常崩溃/强退自愈**：`BoardStorage.reconcileInterruptedState()` 在冷打开画板时自动将上次异常退出遗留的 `queued/running/awaiting_agent` 生图任务、`analyzing` 画面分析与 `streaming` 对话转为可重试的中断状态，消除永久转圈假死。
- **涉及范围**：`desktop/main.mjs`、`desktop/preload.cjs`、`server/storage.mjs`、`server/job-runner.mjs`、`server/analysis.mjs`、`server/agent-chat.mjs`、`server/desktop-server.mjs`、`src/lib/desktop-client.ts`、`src/store/canvas-store.ts`、`src/components/CanvasWorkspace.tsx`、`src/types.ts`、`tests/desktop-server.test.mjs`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `78530d5`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `node --check desktop/main.mjs desktop/preload.cjs` 通过；`npm run build` 通过（`dist/app.html` `732.01 kB` / gzip `207.03 kB`）；`npm test` **26/26** 通过（含新增 `/api/activity` 与异常中断冷重启自愈集成测试）。
  - 双端打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`；已按要求重新打开最新版 `Meon Canvas.app`。

## 2026-12-25 13:41 — Meon Canvas 1.3：方案一画板加载过渡、双层桌面端标题栏规范与精简折叠版设置页
- **改动步骤**：
  1. **落地「方案一」进入画板前轻量 Loading 过渡**：`canvas-store.ts` 扩展 `loadingLabel`/`loadingHint` 与单调递增防竞态序列 `boardTransitionSeq`，在 `openBoard` / `createBoard` / `convertFolderToBoard` 期间拉起毛玻璃 Loading 遮罩，等待 `canvas.json` 读取与目录图片同步完成且至少经过双 `requestAnimationFrame` 首帧对齐后再自动收起；切目录、返回、停止服务或删画板时同步清理状态防卡死。
  2. **升级为桌面端双层标题栏规范（macOS & Windows）**：`desktop/main.mjs` 调整 macOS 红绿灯位置为 `{ x: 14, y: 12 }` 垂直居中于 `36px` 系统栏；`App.tsx` 将 `.nc-shell` 改为纵向弹性布局，顶部独立一行 `36px` `.mc-window-titlebar`（仅承接系统窗口按钮 + 居中动态标题，全屏时自动收起），同时同步 `document.title` 供 Windows 原生标题栏显示；下方 `.mc-shell-body` 承接全部产品栏，移除旧 `padding-left: 88px` / `left: 84px` 避让补丁及冗余 `.mc-drag-bar`。
  3. **精简统一设置页交互（减字 + 多级默认折叠）**：收拢右上角为单一「设置」入口（移除顶栏重复独立模型按钮）；`SettingsModal` 重构为极简三 Tab（`模型设置` / `CLI 接入` / `目录与服务`）；`CLI 接入` 改为 4 条默认折叠的手风琴行，展开后内嵌路径/测试与两个默认折叠的子节点（`模型设置` 按功能分别选模型 + `可选模型 (N)` 展开查看）；`目录与服务` 精简文案并将 `本机热更新` 默认收起。
- **涉及范围**：`desktop/main.mjs`、`src/App.tsx`、`src/store/canvas-store.ts`、`src/components/SettingsModal.tsx`、`src/components/Toolbar.tsx`、`src/components/ProjectHub.tsx`、`src/components/ServiceLauncher.tsx`、`src/components/CanvasWorkspace.tsx`、`src/styles/app.css`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `a11823e`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` `730.01 kB` / gzip `206.23 kB`）；`npm test` **25/25** 通过。
  - 浏览器实测（隔离 `os.tmpdir()`，0 控制台报错）：
    - 画板 Loading 遮罩：延迟 `/api/board/open` 模拟下，深色（进入 `大型画板测试`）与浅色（切换 `空白对照画板`）均立即出现毛玻璃 Loading 卡并在加载后自动收起。
    - 双层桌面标题栏：macOS 模式下 `.mc-window-titlebar` 稳定在 `y=0, h=36` 居中显示动态标题；`.mc-hub-header` 位于 `y=36`、`.nc-hud-top-left` 位于 `x=16, y=50`、`.nc-hud-top-right` 位于 `y=50`（仅 3 按钮），零避让偏移。
    - 精简折叠设置页：`CLI 接入` 4 行默认全部收起，一级展开后 `模型设置` 与 `可选模型（23）` 均默认收起、点击正常展开；`本机热更新` 默认收起。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`。

## 2026-12-25 13:25 — Meon Canvas 1.2：图片原比例去黑边与分场景模型配置入口
- **改动步骤**：
  1. **修复图片卡片黑边（原比例自适应高度）**：移除 `GenerateNode` 对加载完成图片的 20px 网格向上取整（`snapHeightToGrid`）与 `640px` 高度上限钳制，保留宽度 `360px` 与空卡 `240px` 高度；`.nc-board-media.has-image` / `.nc-board-ref.has-image` / `.nc-media-stage.has-image` 改为 `height: auto; display: block; line-height: 0; background: transparent;`，`img` 改为 `width: 100%; height: auto; max-height: none; display: block;` 并补 `decoding="async"`。
  2. **后端分场景模型配置与路由**：`config-store.mjs` 新增 `analysisProvider`/`analysisModel`（复用既有 `chat*`/`default*` 字段保持兼容）；`codex-cli.mjs` 按 `priority` 排序并输出全部可见 GPT 模型的 `display_name` 与 `description`；`providers/index.mjs` 新增 `pickRecommendedModel` 与 `resolveRoleModel` 按场景智能推荐（Agent 偏推理、画面分析偏低延迟视觉提取、默认生图偏均衡调度）；打通 `analysis.mjs`（支持按配置路由及记录 `model`）、`job-runner.mjs`、`agent-chat.mjs` 与 `/api/analyze`。
  3. **前端三 Tab 设置与多处直达入口**：`SettingsModal` 拆分为「模型配置 / CLI 接入 / 目录与服务」，在「模型配置」提供 **Agent 模型 / 画面分析模型 / 默认生图模型** 三张配置卡（引擎 + 版本双下拉 + 一键恢复推荐 + 画板节点批量同步）；`ProjectHub` 顶栏、`Toolbar` 右上角与 `AgentChatPanel` 模型弹窗均补直达入口；`CLI 接入` 模型列表改为只读预览并引导前往「模型配置」。
  4. **自主假设与能力边界如实说明**：`agy`（Antigravity CLI）通过内置 `image-generator` 自动调用 Nano Banana 系列，暂未暴露手动锁定 2.5 / 3.0 的 CLI 参数，故 UI 不造假选项，改为如实提示当前下拉控制外层编排与调度速度；Codex CLI 同步本机 `models_cache.json` 的全部 9 个可见版本供自由切换。
- **涉及范围**：`src/components/nodes/GenerateNode.tsx`、`src/components/nodes/ImageNode.tsx`、`src/components/SettingsModal.tsx`、`src/components/Toolbar.tsx`、`src/components/ProjectHub.tsx`、`src/components/AgentChatPanel.tsx`、`src/store/canvas-store.ts`、`src/styles/app.css`、`src/types.ts`、`server/config-store.mjs`、`server/providers/codex-cli.mjs`、`server/providers/index.mjs`、`server/analysis.mjs`、`server/job-runner.mjs`、`server/agent-chat.mjs`、`server/desktop-server.mjs`、`tests/providers.test.mjs`、`tests/analysis.test.mjs`、`tests/desktop-server.test.mjs`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `a94edda`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`tsc --noEmit && vite build`，`dist/app.html` `725.55 kB` / gzip `205.64 kB`）。
  - `npm test` 通过：**25/25**（8.4s，新增 `pickRecommendedModel`、`ConfigStore` 角色持久化、`AnalysisRunner` 优先级与 `/api/config/update` 往返测试）。
  - 浏览器像素与交互验收（1280×800，隔离 `os.tmpdir()`）：16:9（640×360）、21:9（630×270）、9:16（360×640）三张白底彩边图与 `PromptNode` 宽度均为精确 `360.00px`，`img` 与 `stage` 宽高差 `0px`，渲染比例误差 `< 0.0002`，零黑边；「模型配置」在深/浅模式、ProjectHub 与画布工具栏入口、标签往返、刷新持久化、`同步到当前画板（3）` 全部通过，0 控制台报错。
  - 双端重打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`codesign --verify --deep --strict` 通过）、`release/Meon Canvas-1.0.0-win.zip`（112M）。

## 2026-12-25 13:03 — Meon Canvas 1.1：Swarm 全面审计修复、P0 启动超时根治、嵌套文件夹与任意目录挂载升级
- **改动步骤**：
  1. **根治实机 P0「本地服务启动超时」**：定位并修复 `desktop/main.mjs` 中 `utilityProcess.fork` 误将 `cwd` 设为 `app.asar` 文件导致打包版静默超时的问题，改为 `useLocalServer ? devDir : (app.isPackaged ? process.resourcesPath : APP_ROOT)`；补齐 `spawn`/`error` 诊断、`startingPromise` 防重入锁、尾部 8KB `stderr` 截断与剔除透传 `ELECTRON_RUN_AS_NODE`；`package.json` 补 `NSDocumentsFolderUsageDescription` 并改 `identity: "-"` 绑定 `Info.plist` 与 `com.meon.canvas`。
  2. **完成 4 路 Swarm 审计与全部 P0/P1/P2 修复**：
     - 外壳与热更新：`app.asar` 排除前端冗余 `node_modules` 与多余图标（体积从 **35 MB 瘦身至 1.02 MB，-97%**）；修复 `vite emptyOutDir: true` 导致 `fs.watch` 失效（改盯 `devDir` 父目录并校 `mtimeMs`）；收紧 `will-navigate` 与 `setWindowOpenHandler`；新增 Electron 原生 `saveImage` IPC（跨源可靠另存为）与 `syncWorkspaceDir` IPC；修复画布页 macOS `hiddenInset` 缺失 `.mc-drag-bar` 拖拽盲区与全局文件拖放拦截；修复 Windows `dev-live.mjs` 空格路径与进程树清理。
     - 服务端与跨平台 CLI：修复 `setWorkspaceDir("")` 污染 `process.cwd()`、重命名当前项目后 runner 写回旧目录、Windows 保留设备名（`CON/PRN/AUX/NUL/COM1-9/LPT1-9`）、`discoverAgyModels` 绕过 `.cmd/.bat` shim、`canvas-bridge-cli.mjs` 强依赖系统 `node`（兼容 `MEON_*`/`NC_*` 并支持 Electron `ELECTRON_RUN_AS_NODE=1` 回退）、损坏 `canvases/*.json` 500、`assets/toString` 原型崩溃、畸形 URI/大文件防护、CORS 收窄与 `timingSafeEqual`、任务预校验/取消 `queued`/跨 CLI 回退与 URL 全量重水合；删除死代码 `server/http-server.mjs` 与 `createStarterCanvas`。
     - 前端体验与 `meon-ui-ux`：切换/新建/重命名/重启/关窗前统一 flush 420ms 防抖保存；`LightboxModal` 跨源保存、状态重置与 `Esc` 关闭；`SettingsModal` 手输自定义 CLI 路径直连「一键接入」与目录直应用；新建节点默认选中、底栏多图按视口居中阶梯错开；纯浏览器模式友好中文提示；动态跨平台快捷键 `src/lib/shortcuts.ts`；弹窗层级与 `Esc` 消费修复、浅色对比度与无障碍细节完善。
  3. **架构升级：嵌套文件夹 + 画板即文件夹 + `projects.json` 任意目录挂载清单**：
     - 新建 `server/workspace-fs.mjs`（替换 `project-manager.mjs`）并重构 `server/storage.mjs` 为单画板文件夹引擎 `BoardStorage`（含 `canvas.json`、`uploads/`、`outputs/`、隐藏 `.meon/{jobs,chats,logs}`）。
     - 普通文件夹可无限嵌套；含 `canvas.json` 的文件夹即为画板；直接复制进画板文件夹的有效图片在打开/点同步时自动读入画布（删除外部图片节点记入 `dismissedFiles` 不复活且保留原图）；松散图片普通文件夹支持一键「转为画板」。
     - 引入 `<workspaceDir>/projects.json` 独立挂载清单：新建顶层项目（文件夹/空白画板）可任选本地保存位置；支持「导入已有文件夹」零拷贝挂载他人分享来的整套嵌套画板与逻辑；顶层移除默认保留本地原文件（勾选才永久删盘）；删 `projects.json` 列表即归零。
- **涉及范围**：`desktop/*`、`server/*`（新增 `fs-utils.mjs`、`workspace-fs.mjs`，删除 `http-server.mjs`、`project-manager.mjs`）、`scripts/*`、`package.json`、`.github/workflows/build-release.yml`、`src/*`（新增 `src/lib/shortcuts.ts`）、`tests/*`；未触碰隔壁 `node-canvas` 与 `~/Documents/MeonCanvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `97f5c95`（本次检查点 Commit 见最新 `git log -n 1`）。
- **验证结果**：
  - `npm run build` 通过（`tsc --noEmit && vite build`，`dist/app.html` `713.61 kB` / gzip `202.82 kB`，0 外部 CDN）。
  - `npm test` 全部通过：**21/21**（8.4s，含嵌套目录、手拷图自动同步、`dismissedFiles`、任意 `baseDir` 新建、零拷贝导入与幂等、默认安全移除、重命名/删除/容错/安全边界）。
  - 双端打包与签名：`release/Meon Canvas-1.0.0-arm64.dmg`（102M）、`release/mac-arm64/Meon Canvas.app`（`app.asar` `1.02 MB`、`codesign --verify --deep --strict` 通过、含 `NSDocumentsFolderUsageDescription`）、`release/Meon Canvas-1.0.0-win.zip`（112M，含 `Meon Canvas.exe` 与瘦身 `app.asar`）；两包均已解包 `server/canvas-bridge-cli.mjs`。
  - 打包版真机压测：`Meon Canvas.app` 内 `utilityProcess.fork` 连续 3 轮启停全部 `142–158 ms` 启动、`~1 ms` 退出、`exitCode=0`、零残留进程；真机启动 3.2s 干净退出。
  - 浏览器 E2E 走查（1280×800）：启动页、空态新建/导入已有文件夹、嵌套面包屑、画板自动读入磁盘 `sample-ref.png`、0 节点空白画布与底部前 3 项顺序一致、设置 `projects.json` 与 CLI 卡片、顶层安全移除弹窗均通过，零 JS 报错与零横向溢出。
- **后续观察项**：创建「输入提示词」节点后外层已自动 `selected`，内部 `<textarea>` 可进一步优化挂载自动 focus；浅色模式下设置弹窗内模型标签与禁用按钮对比度可微调加深；当前本机如仍有重打包前启动的旧 `Meon Canvas` 实例（PID `39425`），需先退出再打开新包。

## 2026-12-25 12:04 — Meon Canvas 1.0：续接完成纯本地跨平台桌面端、热更新外壳与双端打包
- **改动步骤**：
  1. 从 OpenCode 停顿点（仅复制 `meon-canvas` 及 5 个顶层文件）接续，初始化本地 Git 仓库（`main` 分支，基线 `2da8774`）并安装全部依赖（402 包）。
  2. 新增零依赖矢量/SDF 图标生成脚本，产出 `icon.svg`、`icon.png`（1024×1024，平滑内高光描边）、`icon.ico`（多尺寸）与 `icon.icns`。
  3. 重构服务端为纯本地多项目管理与跨平台多 CLI 架构：新建 `config-store.mjs`、`project-manager.mjs`、`desktop-server.mjs`、`claude-cli.mjs`、`gemini-cli.mjs`，改造 `providers/` 兼容 macOS/Windows（含 `.cmd/.bat` shim 直调与路径扫描）及用户自主一键接入；清空默认节点使新建项目与新建子画布均为 0 节点空白画布；删除不再需要的 MCP 入口 `server/index.mjs` 与 `src/lib/mcp-client.ts`。
  4. 构建极简 Electron 外壳（`desktop/main.mjs`、`desktop/preload.cjs`）：无地址栏/前进后退，仅保留全屏/非全屏（`F11` / `⌃⌘F` + 顶部按钮）；使用 `utilityProcess.fork` 内嵌启动本地服务且关窗保活唤醒；新增本机免重装热更新机制（`npm run dev:live` Vite HMR、`config.json` 绑定本机源码目录后监听 `dist/app.html` 自动刷新及服务代码热重启提示，换机或删配置自动回退内置包）。
  5. 重构前端三阶段工作流并全面更名 Meon Canvas：新增 `ServiceLauncher`、`ProjectHub`、`MeonMark`、`desktop-client.ts`，重构 `CanvasWorkspace`（0 节点居中 3 快捷按钮）、`Toolbar`（返回项目 + 多画布切换 + 全屏切换 + 底部前 3 项统一为「上传图片 / 空白图片节点 / 输入提示词」）、`SettingsModal`（4 CLI 卡片一键接入/测试/目录与热更新配置）、`AgentChatPanel` 与 `GenerateNode`（自动路由任意已接入 CLI）；修复真机走查发现的 3 处体验细节（面板展开时隐藏 Orb Tooltip、未安装 CLI 禁用一键接入、限制模型列表高度并加深浅色次要文字对比度）。
  6. 自主假设：`integrative` 按 OpenCode 已确认决策对接 Antigravity CLI（`agy`）；Windows 在 macOS 下产出免安装绿色版 `.zip`（含 `Meon Canvas.exe`），另配 `.github/workflows/build-release.yml` 供 Windows Runner 一键打 NSIS `.exe` 安装向导。
- **涉及范围**：`package.json`、`package-lock.json`、`app.html`、`vite.config.ts`、`.github/workflows/build-release.yml`、`scripts/generate-icons.mjs`、`scripts/dev-live.mjs`、`assets/icons/*`、`desktop/*`、`server/*`（删除 `server/index.mjs`）、`src/*`（删除 `src/lib/mcp-client.ts`）、`tests/*`（删除 `tests/mcp-server.test.mjs`，新增 `tests/desktop-server.test.mjs`）；未修改隔壁 `node-canvas`。
- **回档锚点**：Git 分支 `main`，修改前基线 Commit `2da8774`（检查点 Commit `97f5c95`）。
- **验证结果**：
  - `npm run build` 通过（`dist/app.html` 676.96 kB），`npm test` 17/17 通过，浏览器真机走查 6/6 通过。
