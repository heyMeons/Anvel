# Anvel 设计规范（Design System）

> 本文档为 **Anvel**（`meon-canvas`）的全局 UI/UX 视觉与交互强制规范。所有新增页面、悬浮控件、节点卡片与精修改动均须严格遵守本规范，并与 [AGENTS.md](./AGENTS.md) 共同生效。

> **作用域说明**：本规范约束**桌面应用**（`src/` 前端界面）。产品官网 `site/`（`anvel.meon.uno`）为独立营销站点，采用暖褐黑 + 暖金/桃金的复古影院视觉风格，**不受本规范纯黑白中性灰阶铁律约束**；但仍须遵守通用交互纪律（Hover 不位移父容器、`↗` 仅用于真外链、`prefers-reduced-motion` 真降级、禁用渐变字与无意义发光/脉冲）。

---

## 1. 悬浮胶囊工具栏四边等距铁律（Uniform Capsule Inset Rule）

所有圆角胶囊形态的悬浮工具栏、操作坞与切换组（`border-radius: 999px`），其内部按钮/胶囊项的 **Hover / Active 背景到外层胶囊描边内侧的距离，必须在上下左右四个方向严格相等**，禁止出现左右边距大于上下边距或固定高度挤压上下间距的失衡感。

### 1.1 全局 Token 与几何公式

```css
:root {
  --nc-capsule-inset: 4px;    /* 标准悬浮胶囊工具栏四边统一内边距 */
  --nc-capsule-inset-sm: 3px; /* 紧凑迷你胶囊（如卡片角标浮条、版本切换条） */
}
```

- **外层容器高度公式**（`box-sizing: border-box` 且带 `1px` 描边时）：
  $$H_{\text{capsule}} = H_{\text{item}} + 2 \times \text{inset} + 2 \times \text{border}$$
  - 标准主工具栏（`inset = 4px`，`border = 1px`）：内部按钮高 **`30px`** → 容器高 **`40px`**（或 `height: auto` 自然撑开）。
  - 紧凑顶栏工具胶囊（`inset = 4px`，`border = 1px`）：内部按钮高 **`28px`** → 容器高 **`38px`**（或 `height: auto` 自然撑开）。
  - 迷你浮条（`inset = 3px`，`border = 1px`）：内部按钮高 **`24px`** → 容器高 **`32px`**（或 `height: auto`）。
- **四边等距红线**：
  - 外层胶囊一律写单值 `padding: var(--nc-capsule-inset)` 或 `padding: var(--nc-capsule-inset-sm)`，**严禁**写不对称水平/垂直值（如 `padding: 4px 6px`、`padding: 4px 5px`、`padding: 5px 6px`、`padding: 3px 6px`）。
  - 同一胶囊内的**所有可悬停/可点击子项**（文字按钮、图标按钮、缩放百分比读数、版本药丸）必须保持**同一高度**（如统一 `30px` 或统一 `28px`），确保首项左边缘、末项右边缘及全部项上下边缘的 Hover 留白完全一致（误差 `≤ 0.5px`）。
  - 若胶囊首尾为纯静态文本（如预览标题）而非可 Hover 按钮，外层容器仍保持四边 `padding: var(--nc-capsule-inset)`，仅给静态文本元素自身设置水平补偿内边距（如 `padding: 0 8px`），不得拉宽外层胶囊左右 `padding`。
- **同心圆角**：外层胶囊 `border-radius: 999px`，内部按钮同步使用 `border-radius: 999px`，实现完全同心圆弧贴合。

### 1.2 全仓受管胶囊清单

以下容器全部受本铁律约束，修改时须在实机浏览器量测四边 Hover 间距：
- `.nc-lb-tool-capsule`（全屏预览底部精修工具胶囊：`40px` / `4px` / 项高 `30px`）
- `.nc-lb-top-actions`（全屏预览右上角操作胶囊：`38px` / `4px` / 项高 `28px`）
- `.nc-lightbox-info-pill`（全屏预览左上信息与版本胶囊：`38px` / `4px` / 版本项高 `28px`）
- `.mc-image-action-bar`（选中图片节点上方快捷派生工具栏：`4px` 四边等距）
- `.nc-bottom-dock`（画布底部居中主工具栏：`40px` / `4px` / 项高 `30px`）
- `.mc-workspace-view-tabs`（工作区顶部居中「画布 / 图库」切换胶囊：`40px` / `4px` / 项高 `30px`）
- `.nc-hud-top-left` / `.nc-hud-top-right` / `.nc-hud-runtime-capsule` / `.nc-bottom-left`（画布四角悬浮 HUD 与本地模型下载胶囊：`40px` / `4px` / 项高 `30px`）
- `.nc-media-hover-pill` / `.nc-lightbox-versions`（紧凑浮条：`3px` 四边等距）

---

## 2. 衔接容器切直角铁律（Joined Container Flush Seam）

当卡片、画板或容器在上下左右任意一侧拼接附属插槽、折叠面板或子抽屉时：
- 相接一侧的外壳容器、内层媒体舞台、图片、空态区及所有遮罩层（加载遮罩、Dropzone、报错层）必须同步将贴合侧圆角清零（`0px`）。
- 内层遮罩统一使用 `border-radius: inherit`，严禁叠加重复内边框或在直缝上方露出圆弧拐角。

---

## 3. 色彩体系与液态玻璃（Quiet Chrome `85 : 10 : 5`）

- **纯黑白中性灰阶**：
  - 深色模式：画布 `#0a0a0a`、卡片 `#141414`、次表面 `#1a1a1a`、液态玻璃 `rgba(18, 18, 18, 0.62)` + `1px` 极细高光边。
  - 浅色模式：画布 `#fafafa`、卡片 `#ffffff`、次表面 `#f4f4f4`、液态玻璃 `rgba(252, 252, 252, 0.64)`。
  - 严禁冷蓝偏色底板、紫粉霓虹渐变或无意义发光外阴影。
- **单点信号色**：仅用于具备功能语义的信号元素（如图片标注画笔珊瑚红 `#FF3B30`、成功 `#4ade80` / `#16a34a`、危险 `#f87171` / `#dc2626`），常规导航与工具栏一律克制单色。
- **统一细点阵**：画布与项目管理桌面统一采用单层 `22px` 均匀细点阵。

---

## 4. 排印、行高隔离与控件对齐

- **图片容器行高隔离**：凡因消除 `<img>` 基线缝隙而声明 `line-height: 0` 的媒体包裹层（如 `.nc-media-stage.has-image`、`.nc-lightbox-media-frame`），其内部所有文本覆盖层（加载态、报错态、对比标签）**必须显式重置 `line-height: 1.3–1.4`**，杜绝文字与计时器垂直重叠。
- **等宽数字**：所有缩放百分比、计时秒数、权重数值、像素尺寸与版本号均须启用 `font-variant-numeric: tabular-nums`。
- **光学垂直居中**：所有单行输入、下拉选择与胶囊标签采用 Flex 居中（下拉优先用 `BrandSelect`，避免原生 `<select>` 偏顶），并在模型/CLI 入口左侧前置对应 `ModelBrandIcon`。

---

## 5. 物理手感与画布连续性

- **统一动效曲线**：入场统一 `cubic-bezier(0.22, 1, 0.36, 1)`（`140–190ms`），按钮按下给 `90ms` 轻量微缩（`scale(0.95–0.97)`），悬浮背景过渡 `120ms`。
- **画布操作零打断**：禁止连线过程中的画布自动双击放大（`zoomOnDoubleClick={false}`）或拖线自动平移（`autoPanOnConnect={false}`）；拖拽或手绘帧上绝不挂 CSS `transition`。
- **输入法保护**：所有节点内与全屏预览输入框均须处理 `isComposing` / `keyCode === 229`（画布节点使用 `<ImeInput />` / `<ImeTextarea />` 并附加 `nodrag nopan nokey`），输入焦点内不触发全局缩放/翻页快捷键。
