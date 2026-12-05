---
version: alpha
name: Comfy-APP-T3
description: 桌面端创作工具的设计契约。从 `src/app/globals.css` 的 Tailwind v4 主题、`src/components/ui` 那一批基元（份数随轮次变，本文一律不抄 —— 复算看 §Components 开头那两条命令）与 `docs/standards` 的样式/a11y/组件规范反推而来；每一态的取值由 CSS token 负责，本文件记录的是「名字该是谁、值随谁变」。
colors:
  primary: "#8557de"
  on-primary: "#ffffff"
  primary-strong: "#6230cc"
  primary-solid: "#8d50e2"
  primary-soft: "#f2ecff"
  accent: "#fb4599"
  accent-deep: "#c026d3"
  ink: "#1a1a1f"
  ink-muted: "#6b6b76"
  ink-fainter: "#767680"
  canvas: "#ffffff"
  surface-card: "#ffffff"
  surface-subtle: "#f7f8fa"
  chip-image-surface: "#f2eeff"
  chip-video-surface: "#fff0f6"
  hairline: "#ececf1"
  hairline-strong: "#d6d8dd"
  danger: "#b91c1c"
  danger-solid: "#e7000b"
  success: "#0ea472"
  success-strong: "#059669"
  warning: "#d97706"
  warning-strong: "#b45309"
  info: "#2563eb"
typography:
  heading-page:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.5
    letterSpacing: -0.02em
  heading-stage:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 17px
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: -0.015em
  heading-section:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: -0.01em
  body-md:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0px
  body-sm:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0px
  meta:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 11px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0px
  micro:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 10px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0px
  button-md:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: 0px
  button-sm:
    fontFamily: "Geist, PingFang SC, Microsoft YaHei, Noto Sans SC, system-ui, sans-serif"
    fontSize: 12.8px
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: 0px
  code-md:
    fontFamily: "'SF Mono', ui-monospace, SFMono-Regular, Menlo, 'Cascadia Mono', Consolas, monospace"
    fontSize: 11.5px
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: 0px
  code-json:
    fontFamily: "'SF Mono', ui-monospace, SFMono-Regular, Menlo, 'Cascadia Mono', Consolas, monospace"
    fontSize: 11px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0px
rounded:
  none: 0px
  xs: 2px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 24px
  3xl: 28px
  4xl: 32px
  full: 9999px
spacing:
  xxs: 4px
  xs: 8px
  sm: 10px
  md: 12px
  lg: 16px
  xl: 24px
  xxl: 32px
  title-bar: 36px
  stage-rail: 208px
  panel-right: 360px
components:
  button-default:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: "0px 10px"
  button-default-hover:
    backgroundColor: "#7445c6"
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  button-primary-solid:
    backgroundColor: "{colors.primary-solid}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: "0px 10px"
  button-primary-solid-hover:
    backgroundColor: "#7a3fd0"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.lg}"
    height: 32px
  button-primary-soft:
    backgroundColor: "rgba(141, 80, 226, 0.15)"
    textColor: "{colors.primary-strong}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: "0px 10px"
  button-danger-soft:
    backgroundColor: "rgba(231, 0, 11, 0.1)"
    textColor: "{colors.danger}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  button-danger-solid:
    backgroundColor: "{colors.danger-solid}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  button-warning-solid:
    backgroundColor: "{colors.warning-strong}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  button-gradient:
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  button-outline:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: "0px 10px"
  button-ghost:
    backgroundColor: "rgba(0, 0, 0, 0)"
    textColor: "{colors.ink}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  button-disabled:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button-md}"
    rounded: "{rounded.lg}"
    height: 32px
  text-input:
    backgroundColor: "rgba(0, 0, 0, 0)"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    padding: "4px 10px"
    height: 32px
  text-input-focused:
    backgroundColor: "rgba(0, 0, 0, 0)"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: 32px
  select-trigger:
    backgroundColor: "rgba(0, 0, 0, 0)"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: "8px 8px 8px 10px"
  card:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.xl}"
    padding: "16px"
  card-sm:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "12px"
  chip:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.full}"
  chip-type-image:
    backgroundColor: "{colors.chip-image-surface}"
    rounded: "{rounded.full}"
  chip-type-video:
    backgroundColor: "{colors.chip-video-surface}"
    rounded: "{rounded.full}"
  nav-item-hover:
    backgroundColor: "#dfe3ec"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
  nav-item-selected:
    backgroundColor: "#c6ccdd"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
  surface-canvas:
    backgroundColor: "#f6f7f9"
  surface-panel:
    backgroundColor: "#ffffff"
  surface-panel-deep:
    backgroundColor: "#f0f1f5"
  surface-node:
    backgroundColor: "#ffffff"
---

# Comfy-APP-T3 设计契约

> **这份文件是什么**：把散在 `globals.css`、`src/components/ui/` 那一批基元（份数随轮次变、本文不抄，复算见 §Components 开头）与 `docs/standards/03·04·06·16` 里的设计决定，收成一份「机器可读 + 人可读」的单一契约。它是 `design-qa` / `design-debt-review` / `accessibility-review` / `component-library-alignment` 这几道评审的基准——没有它，那些评审只能拿「代码自己等于自己」当标准，评不出漂移。
>
> **它不是什么**：它**不是** token 的权威源。颜色的权威源是 `src/app/globals.css` 的 `@theme`（规范 03 §3.6.4）。本文件引用 token 名、复述取值，但任何一方改了值，**以 CSS 为准**，本文件跟着改。
>
> **取证时间**：2026-10-03，`master` = `648a898e`；圆角刻度与「外观两档」这一格补测于 2026-10-04，`master` = `049307db`。frontmatter 里的每个数字都经实测得到（测量方法见文末「取证方法」），不是从命名推的。

---

## Overview

这是一个 **Tauri 桌面壳里的 WebView2 生产力工具**，不是营销站。三条决定全部观感的底色：

1. **默认主题是 Dark**（`src/app/ThemeProvider.tsx:29`，`defaultTheme="dark"`、`enableSystem={false}`）。⚠️ 这一点和 CSS 的物理布局**是反的**：`@theme` 块里写的是**浅色档**字面量，`.dark` 块（`globals.css:272-362`）覆盖 72 颗——所以「读 `@theme` 就知道应用长什么样」是错的，读出来的那套是**用户默认看不到的那一态**。
2. **沉浸式编辑器是主界面**：画布、节点、连线、面板占据了大部分像素，页面级留白远小于普通 Web 应用；`--spacing` 默认刻度（4px）之上的每一档都被高频使用。
3. **两态取值是设计的一部分，不是适配项**：同一个色相当底色和当浅底上的文字**必须取两个值**（`--color-primary` vs `--color-primary-strong`）。这是本仓库最容易犯错的地方，也是 §3.6.1/§3.6.2 一整套固定暗色清单与机器判据存在的原因。

**基元库是 Base UI，不是 Radix。** `components.json` 声明 `style: "base-nova"`，实测 `src/` 内 `@radix-ui` 命中 0 处、35 个 `ui/` 文件 import `@base-ui/react/*`。`sheet.tsx` / `segment-popover.tsx` 里的 Radix 字样是历史迁移注释，不是依赖。

**没有 `tailwind.config.*` 文件**（Tailwind v4 CSS-first）。任何人想找「主题在哪改」，答案是且仅是 `src/app/globals.css`。

---

## Colors

### 三条体系的单向关系（先记方向，再记值）

| 体系            | 名字形态                                              | 角色                                                              | 谁写它     |
| --------------- | ----------------------------------------------------- | ----------------------------------------------------------------- | ---------- |
| **项目 token**  | `--color-*`（`@theme`，93 条声明）                    | **唯一事实来源**，浅/深两态各自赋值                               | 产品代码   |
| **工具类桥**    | `@theme inline` 的 `--color-*: var(--别名)`（28 条）  | 让 `bg-card` 这类 shadcn 类名编得出来，**只是入口**               | 不手写     |
| **shadcn 别名** | `--card` / `--border` / `--muted` …（`:root`，47 条） | 只做 `var()` 转发，**不写字面量**（除 `--chart-*` 与 `--radius`） | `ui/` 基元 |

四条硬判据由 `tests/theme-token-single-source.test.ts` 守着：**T1 别名不写字面量 / T2 `@theme inline` 不重名 / T3 var() 链无环 / T4 圆角只有「基数 × 系数表」一处**。

> ⚠️ **T2 只匹配 `--color-*`**，圆角命名空间由同文件的 **T4** 单独守（刻度形状不是 `var()` 转发，套不进 T2）——见「Conflicts」第一条。

### 语义角色表（浅色值取自 `@theme`，深色值取自 `.dark`）

| 角色                   | token                                        | 浅色                                    | 深色                                    | 用在哪                                                                                                                                                                                                                                  |
| ---------------------- | -------------------------------------------- | --------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 品牌主色（当**底**）   | `--color-primary`                            | `#8557de`                               | 同值                                    | `bg-primary/15`、焦点环、`.btn-gradient` 起点                                                                                                                                                                                           |
| 品牌文字/图标档        | `--color-primary-strong`                     | `#6230cc`                               | `#b79bff`                               | 浅底上的品牌紫字（原 `violet-700/400`）                                                                                                                                                                                                 |
| 品牌实心档             | `--color-primary-500` / `-600`               | `#8d50e2` / `#7a3fd0`                   | 同值                                    | 实心 CTA、spinner 描边                                                                                                                                                                                                                  |
| 品牌浅底               | `--color-primary-soft`                       | `#f2ecff`                               | `#251d40`                               | 图标托底、选中项底；**也是深底上的浅字档**                                                                                                                                                                                              |
| 第二品牌 / 品红        | `--color-accent` / `--color-accent-soft`     | `#fb4599` / `#ec4899`                   | 同值 / `#ff8ac4`                        | 指示条渐变终点、CTA 渐变终点（`#ff5ca8`→`#fb4599`：白字压它 2.86→3.27，ISSUE #3768）                                                                                                                                                    |
| 品牌渐变中间档         | `--color-accent-deep`                        | `#c026d3`                               | 同值（刻意）                            | `.btn-gradient` 的 50% 那一段（起点 `--color-primary-600`、终点 `--color-accent-soft`，两端不另设 token）                                                                                                                               |
| 品牌实心底上的字       | `--color-on-brand`                           | `#ffffff`                               | 同值                                    | **它由「底」决定，不是独立美术选择**                                                                                                                                                                                                    |
| 正文/前景              | `--color-ink`                                | `#1a1a1f`                               | `#ededf2`                               | `html/body` 前景                                                                                                                                                                                                                        |
| 弱文字                 | `--color-ink-muted`                          | `#6b6b76`                               | `#9a9aad`                               | 副说明、`.u-chip` 常态字                                                                                                                                                                                                                |
| 极弱文字 / 辅助说明    | `--color-ink-fainter` / `-faintest`          | `#767680` / `#8e8e99`                   | `#7d82a0` / `#6b7088`                   | 行号、placeholder、标签（`#a1a1aa`→`#8e8e99`(3.24，#3770)→`#767680`(4.50 过 AA)；faintest 为装饰性最浅档，#4712）                                                                                                                       |
| 页面底                 | `--color-bg`                                 | `#ffffff`                               | `#0a0a0b`                               | `html, body` 背景                                                                                                                                                                                                                       |
| 卡片/浮层表面          | `--color-surface` / `--color-card`           | `#ffffff`                               | `#151518`                               | `bg-card`、`.u-card`                                                                                                                                                                                                                    |
| 卡片内的行表面         | `--color-surface-row`                        | `#eceef4`                               | `#232326`                               | 设置页卡片内的列表行 / 状态行 / 说明行（`bg-surface-row`，唯一出口 `SETTINGS_ROW_CLASS`）                                                                                                                                               |
| 极浅通用表面           | `--color-subtle`                             | `#eceef4`                               | `#1f1f22`                               | hover 底、`bg-subtle` 类名调用点（对卡片 1.10:1 / 1.11:1 —— 此前浅色档与卡片同值、深色档只差 1.02:1，悬停等于没反馈，见 ISSUE #3519）（⚠️ `.u-input` / `.u-avatar` 虽然 CSS 里引用它，但那批 `.u-*` 类**全仓零消费者**，见 Known Gaps） |
| 控件表面（输入框等）   | `--color-surface-2`                          | `#e2e5ee`                               | `#2e2e31`                               | 输入框 / 选中档 chip 等**控件**的承载面（阶梯第三级：对卡片 1.20:1 / 1.35:1、对行 1.09:1 / 1.15:1，见 ISSUE #3519）                                                                                                                     |
| 发丝边框               | `--color-border`                             | `#e2e4ec`                               | `#262628`                               | 默认描边、`--input` 同源                                                                                                                                                                                                                |
| 强边框/分隔            | `--color-border-strong`                      | `#d2d5df`                               | `#262628`                               | 控件描边、滚动条 thumb                                                                                                                                                                                                                  |
| 画布底（编辑器）       | `--color-canvas`                             | `#f6f7f9`                               | `#0a0a0b`                               | 工作流/项目画布                                                                                                                                                                                                                         |
| 深面板底               | `--color-canvas-deep`                        | `#eef0f4`                               | `#0f0f11`                               | 输入控件、深面板                                                                                                                                                                                                                        |
| 面板 / 侧栏底          | `--color-panel` / `--color-panel-deep`       | `#ffffff` / `#f0f1f5`                   | `#141416` / `#0f0f11`                   | 顶栏、浮层、侧栏/页脚                                                                                                                                                                                                                   |
| 节点表面               | `--color-node`                               | `#ffffff`                               | `#2b2b2e`                               | 画布节点、`<option>`                                                                                                                                                                                                                    |
| 危险（当底）           | `--color-destructive`                        | `oklch(0.577 0.245 27.325)` ⇒ `#e7000b` | `oklch(0.704 0.191 22.216)` ⇒ `#ff6467` | `bg-destructive`、实心危险按钮                                                                                                                                                                                                          |
| 危险（浅底上的字）     | `--color-danger-strong`                      | `#b91c1c`                               | `#fca5a5`                               | `text-danger-strong`                                                                                                                                                                                                                    |
| 成功                   | `--color-success` / `--color-success-strong` | `#0ea472` / `#059669`                   | `#5be3c4` / `#10b981`                   | 状态绿（strong 浅色 `#10b981`→`#059669`：压白 2.54→3.77，ISSUE #3767）                                                                                                                                                                  |
| 亮彩实心底上的字（绿） | `--color-on-success`                         | `#ffffff`                               | `#06251d`                               | `success-solid` 按钮、`bg-success` 色票（暗色 `#5be3c4` 上白字只有 1.59，翻深墨 10.25，ISSUE #3767）                                                                                                                                    |
| 亮粉浅底上的字         | `--color-on-accent-soft`                     | `#ffffff`                               | `#2b0a18`                               | `bg-accent-soft` 色票（暗色 `#ff8ac4` 上 primary-strong 只有 1.06，翻深墨 8.35，ISSUE #3768）                                                                                                                                           |
| 状态点**光晕**（绿）   | `--color-glow-success`                       | `#0ea472`                               | `#34d399`                               | 浅色档就是 `var(--color-success)` 本体；深色档换 400 档浅彩。**两态都必须有**，理由与对比读数见 Known Gaps 那条                                                                                                                         |
| 状态点**光晕**（琥珀） | `--color-glow-warning`                       | `#d97706`                               | `#fbbf24`                               | 同上，浅色 = `var(--color-warning)`                                                                                                                                                                                                     |
| 状态点**光晕**（红）   | `--color-glow-danger`                        | `oklch(0.577 0.245 27.325)` ⇒ `#e7000b` | `#fb7185`                               | 同上，浅色 = `var(--color-destructive)`（那颗是超色域 oklch，此格按换算读数写，判据会跳过它 —— 与上方 `--color-destructive` 那一行同格式）                                                                                              |
| 品牌**光晕**（紫）     | `--color-glow-brand`                         | `#8557de`                               | `#b79bff`                               | 画布设置按钮那颗小点；连线的光晕直接用 `var(--color-primary)`（它本来就是这个色）                                                                                                                                                       |
| 警告                   | `--color-warning` / `--color-warning-strong` | `#d97706` / `#b45309`                   | `#f59e0b` / `#fbbf24`                   | 待处理/排队                                                                                                                                                                                                                             |
| 信息                   | `--color-info` / `--color-info-strong`       | `#2563eb` / `#1d4ed8`                   | `#5bc6ff` / `#7dd3fc`                   | 链接/提示                                                                                                                                                                                                                               |
| 在线状态               | `--color-status-online`                      | `#047857`                               | `#33d499`                               | 「本机/在线」点与字                                                                                                                                                                                                                     |

### frontmatter 的色值是**压平**后的，压平规则要一起读

frontmatter 的 `colors` / `components` 必须是可解析的色值，而实现里有两类东西压不进那个形状：

- **`oklch()` 落 sRGB**：`--color-destructive` 两颗都**超出 sRGB 色域**，浏览器会先做 gamut fit（降 chroma）再画。上表的 hex 是用 canvas 读回来的**实际字节**（浅色 `rgb(231,0,11)`、深色 `rgb(255,100,103)`），不是手写 OKLab 矩阵裁剪的结果——后者给的是 `#e7000b` 但**过程是错的**（朴素裁剪恰好撞近同一个值属于巧合，不可复用到别的色相）。**任何人改这颗色都要用同一个办法重取。**
- **透明度 `/N`**：`bg-primary-500/15` 编译成 `color-mix(in oklab, …)`，frontmatter 里写成等价的 `rgba(141, 80, 226, 0.15)`。混色空间（oklab vs sRGB）会让实际观感有细微差，**以 CSS 为准**。
  **这类压平值没有判据能对账**（`tests/design-md-contract-sync.test.ts` 只做两件事：正文引用的裸 `--color-*` 必须在产物里有声明、Colors 那张贴合表里的单一 hex 必须等于解析值 —— 它不读 frontmatter，文末「维护约定」那条把这个边界记在案）：改一次 token 的值，`colors` 那一块靠人跟手，而 `components` 里以 `rgba()` 写出的**带透明度压平值**、以及 `typography` 段整个，**都不会报红**。实测踩到过的两处：品牌紫深化那一刀漏改 `button-default-hover` / `button-primary-soft` 两颗 rgba；首页撤档后 frontmatter 的 `typography` 里还留着已退役的 `hero-lg`（本文件这次删掉了，而**删它没有任何一条判据会证明删对了**）。⇒ **改色或退役档位时，`colors` / `components` / `typography` 三段要点名重读一遍**，不能只跑判据。
- **正文一律用 CSS token 名（`--color-*`），不用 `{colors.*}` 引用**。DESIGN.md 的惯例是让散文用 `{colors.primary}` 这类引用把内容接回 frontmatter，但本仓库的 frontmatter 名是**角色**（`hairline`）、CSS 名是**事实来源**（`--color-border`），两套名字不同；写引用会把读者的注意力从「去哪儿改」引开。⇒ **frontmatter 是给工具看的压平视图，正文是给改代码的人看的指针**，两边都以 `globals.css` 收口。

### 「一个色相，两个位置，两个值」是本库的核心语法

`--color-X` 与 `--color-X-strong` **不是重复，是必需的**：品牌紫 `#8557de` 白字压它 4.76、当浅底上的文字色也是 4.76 —— **刚过 AA 的下限**，小字与图标仍偏轻，所以「当字」这一档单独取 `#6230cc`（7.46）。旧值 `#7c5cfc` 是 4.38，**连当底都不达标**（实心 CTA 上的白字一直在及格线下），这一档就是为补那个洞而深化的。同理 `warning` / `success` / `info` / `danger` 各有「当底的原色」与「浅底上当字的 `*-strong`」。

再加一条更细的：**「浅底上的字」与「深底上的字」也是两颗 token**。影片时间轴片段底是深色渐变，上面的浅琥珀字用 `--color-warning-soft`（两态同值）；浅底上的琥珀字用 `--color-warning-strong`（深色下落亮）。两者在深色下取值接近、在浅色下**相反**——**借错了不报错，只是浅色下看不清**。

### 同一个 hex 落在两张语义表上：跟手判「归谁管」，不判「长什么样」

画布选中环与 W 徽标渐变**归品牌** ⇒ 写 `var(--color-primary)` / `var(--color-accent)`；
端口与类别类型色表**归「类型 ↔ 色」这张独立表** ⇒ 保持字面量（`custom-nodes` 那两颗还要
对齐 litegraph 官方调色板）。`model-cover` 的六支装饰渐变**单独定性为不跟手** —— 查过它
没有「品牌封面」那个特权位（取值靠 `hash(id) % 6`，那支紫与蓝/绿/琥珀/青平级），
焊进 token 只会让下一次品牌调整带走六分之一张表。

**禁止用「与 `--color-primary` 同值」这类句子给裸值背书**：token 一改它不会红
（品牌紫深化那批就是这么让四处主张同时过期的，而 `pnpm theme:check` 当时全绿 ——
它数裸值、不读理由）。现在这条句子是该门禁的**硬闸之一**（判据名「跨面相等主张」），
分治表、AA 读数与两条出路都在规范 03 §3.6.1.2。

### 固定暗色清单与类型色例外（判据在 `globals.css:364-488`，规范 03 §3.6.1）

本应用**没有任何界面是「暗色品牌页」**。登录页、错误页、404、状态栏、日志面板全部走 token。只有两类例外，且都是**机器可读**的（`scripts/gates/check-theme-colors.cjs` 的 `EXEMPT_FIXED_DARK` / `EXEMPT_TABLES`）：

- **固定暗色**（当前仅 2 条）：画布底部操作提示气泡 `bg-black/60`、子工作流加载遮罩 `bg-black/20`。准入判据两条都要满足——① 内容视图内的**极小面积叠层**（不是页面/面板/控件）；② 换浅色会破坏**其承载对象**的可读性。**整屏或结构性表面一律不进清单**，哪怕暗色更好看。
  > 底色固定时，配它的文字**也必须同为一态**（不能再用随主题的 `--color-ink-soft`，否则浅色主题下是「深底深字」）。
- **类型色例外**：端口类型色 / 节点类别色 / 连线状态色（`lib/comfyui/types.ts`、`CanvasNodePrimitives.tsx` 的 `PORT_STYLE`、`workflow-library-wire-graph.ts` 的 `MANUAL_STROKE` 等，约 320 处，**成组集中的常量表**）。它们画的是**内容自己**，不是承载内容的表面。
  > 一句话判据：**这行色值是「内容自己的颜色」还是「某个表面的颜色」？** 前者可留，后者必改。同一行里要**逐层判**——类型 chip 的**文字**是类型色（可留），chip 的**载体底**是表面（必须 token 化成 `--color-chip-type-image-bg` / `-video-bg`）。

---

## Typography

**Latin 走 `next/font` 加载的 Geist，CJK 靠系统字体回退**（`src/app/layout.tsx:25-28` 只声明了 `--font-geist-sans`）。

| token          | 栈                                                                                  | 备注                                  |
| -------------- | ----------------------------------------------------------------------------------- | ------------------------------------- |
| `--font-sans`  | `var(--font-geist-sans)` → PingFang SC → Microsoft YaHei → Noto Sans SC → system-ui | `body` 挂 `font-sans antialiased`     |
| `--font-mono`  | SF Mono → ui-monospace → SFMono-Regular → Menlo → Cascadia Mono → Consolas          | 原先各处内联 `fontFamily`，已收口到此 |
| `--font-title` | **Sarasa Gothic SC** → geist → PingFang → YaHei → system-ui                         | 见 Known Gaps：首选项未随包分发       |

### 字阶只有三档具名，数值住在 `:root`（规范 03 §3.10，机器强制 P83）

| 档      | token            | 值                                | 类名             | 用在哪                                                                                           |
| ------- | ---------------- | --------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------ |
| page    | `--text-page`    | 1.5rem (24px) / 700 / -0.02em     | `.u-title-page`  | **每屏唯一的 h1** —— 载体件是 `ui/page-header`（见 §Components「屏级页头」），新屏别再手抄这一档 |
| stage   | `--text-stage`   | 1.0625rem (17px) / 600 / -0.015em | `.u-title-stage` | 工坊六段当前段标题                                                                               |
| section | `--text-section` | 0.875rem (14px) / 600 / -0.01em   | `.u-title`       | 卡片/区块小标题                                                                                  |

**标题之外，一屏里的说明文字只有三档**（规范 03 §3.10.1，ISSUE #1751）：**屏级副说明** `text-sm`(14px)（页头标题之下那一行，出口是 `ui/page-header` 的 `description`）/ **段级说明（含同行 hint）** `text-xs`(12px)（区块小标题右侧那半句、卡片里的整句中文解释，出口是 `ui/section-label` 的 `hint`）/ **记号** `text-2xs`(11px) / `text-3xs`(10px)（机器 id、`tabular-nums` 计数、胶囊标签 —— 不是给读的文案）。量出来的结论：「小字看不清」**不是字体、也不是对比度**（`--color-ink-muted` 在深色四种底上 6.24–7.15，早过 AA 的 4.5），是**档写低了** —— 同一个角色在自绘页头的两屏吃 `text-xs`、在走基元的九屏吃 `text-sm`。两条判据分工：**P86** 判形状（`.u-title-page` + `mt-1 text-sm` 同现，硬闸），`tests/design-md-contract-sync.test.ts` 的**归零等式**判档（`.u-title-page` 后 4 行内第一个 `<p>` 不许低于 `text-sm`，不看间距档）—— 单靠 P86 会因为「要 `text-sm` 才起跳」而被「把档写低」绕过，两条合起来才盖住那一格。**记号那三档不许动**：并到 12px 只会把密集容器的行挤开。剩余债（61 处 `<p>` 落在 11/10px）多数刻意、无判据、登记在规范 03 §3.10.1，**别开宽判据**。

正文不是档，是 Tailwind 默认刻度：`text-sm`(14px) 是**应用默认正文**（`card`、`Button` 都落在这档），`text-xs`(12px) 是副说明。**不要在调用点写字面字号** —— 要更大的字先在 `@theme` 加具名档。曾经最大的一批字面字号是 13px（62 处，日志、控制台、属性表、确认框那一族）：**已并入 `text-sm`**，因为「应用默认正文 = 14px」本来就写着，那 62 处是偏离自己口径的漂移。注意这一并**不只是 +1px 字**：档位自带配对行高（`text-sm` 出 20px —— 依赖里 `--text-sm--line-height: calc(1.25 / 0.875)` × 14px，真 Chromium 读数；**从前这里写的是 16px，那是 `text-xs` 的值**），而字面量吃继承的 1.5（13px 下是 19.5px）⇒ 那一批的真实行盒变化是 **19.5 → 20（+0.5px）**。`log-virtual.ts` 那两个行高常量（`27` / 每行 `18` → `28` / `19`）走的是**显式 `leading-snug`**（14px 下 19.25，见该文件自己的注释），所以它跟着改的是**字号那一半**，与配对值无关 —— 但同一批改是必须的，**漏一侧就是滚动位置与内容错位**，这正是那文件头自己警告过的「改行内字号 / 行距要同时改这里」。**同一条口径现在有对称的机器执行者**：圆角那边早就写着「字面 px 等于某档的当前渲染值就红」，字号侧此前只归零了 12 / 13px，于是 17 处 14px 的字面量（逐字等于 `text-sm`）与 1 处 18px（等于 `text-lg`）长期合法 —— 已并入具名档，棘轮 140→122，判据与它的射程边界（乘 `--font-scale` 的三颗标题档不在内，两层理由）见 §Shapes ⑤。**10.5px 那 52 处同批处理**：它不是「第五个档」，而是比 `text-2xs` 小半像素的漂移值 —— t-shirt 刻度在 `3xs`(10) 与 `2xs`(11) 之间给不出名字，所以整批**并大**成 `text-2xs` 并签成归零等式；那句登记例外（「h2 / h3 保留 10.5–14px」）按实测订正，方向与逐处结构判见 §Shapes ⑥。

### 微标签三档：`2xs` / `3xs` / `4xs`（低于 `text-xs` 的那一层，之前一直没名字）

| 档    | token        | 值   | 类名       | 用在哪                                                      |
| ----- | ------------ | ---- | ---------- | ----------------------------------------------------------- |
| meta  | `--text-2xs` | 11px | `text-2xs` | 副说明下的元信息、chip 文字、密集列表行                     |
| micro | `--text-3xs` | 10px | `text-3xs` | 角标、极小徽标、画布节点上的第二行标签                      |
| nano  | `--text-4xs` | 9px  | `text-4xs` | 极窄行内小徽标（`Badge` 的 `xs` 档）、角标计数、mono 端点名 |

这三档是**从调用点量出来的**，不是新设计：本轮实测 11px 350 处、10px 214 处散在 136 个业务文件里 —— 它们已经是事实标准，只是没有名字，于是「改一处全站跟手」对这两个尺寸根本不成立。

三条刻意的不做，每条都是实测出来的原因：

- **档名必须是 t-shirt 尺寸（`2xs` / `3xs` / `4xs`），不能叫 `meta` / `micro`**。`cn()`（`node_modules/cn`，clsx + tailwind-merge 的替代件）把**不认识的 `text-<名字>` 一律归到颜色组**：实测 `cn("text-ink-muted", "text-micro")` 只剩 `text-micro` —— 同行的状态色被静默吃掉，徽标会失去配色语义；而 `cn("text-ink-muted", "text-2xs")` 两条都留。⚠️ **从前 `text-section` / `text-page` 是同一个坑的潜伏形态**（实测 `cn("text-ink-muted","text-section")` 同样吃颜色），而 P83 还把 `text-page` 列为合规出口之二 —— 等于判据自己给这个坑开了扇门。**现在坑从根上没了**：那三颗 token 已从 `@theme` 移到 `:root`，Tailwind 不再为它们生成 utility（编译对账：产物里那三条从 3 → 0），挂 `text-page` 的 h1 只会拿到继承字号，所以 P83 也只剩 `.u-title-page` 一条出口。标题一律走 `.u-title-*`；判据两侧各钉一条（定义侧 T6「不得回 @theme」、调用侧「产品代码里不许出现这三个类名」）。（这里从前还列着 `--text-hero` 那一档的同名类，它随首页欢迎区一起退役了 —— 见上面「字阶只有三档具名」。）
- **不乘 `--font-scale`**：设置页「标题字阶」那一档的作用域只有上面三档标题。微标签跟着标题缩放，会让密集列表在 125% 档下挤成一团 —— 与「正文不随字阶变」同一条口径，`e2e/appearance-steps.spec.ts` 按后者判。
- **不配 `--text-*-line-height`**：Tailwind v4 里一旦配对，生成的类会连带锁行高。实测对照：`text-xs` emit `font-size` **加** `line-height: var(--tw-leading, var(--text-xs--line-height))`（= 16px），而 `text-[12px]` 只出 font-size、行高继承 `html` 的 1.5（12px 下是 18px）—— **同一个 12px 因此有过两种行高**（289 处 `text-xs` 在 16px、103 处字面量在 18px）。这一档已签字**归一到 `text-xs`**（12px / 16px），103 处字面量换完，并加一条「调用点不许再写 `text-[12px]`」的**归零判据**（不是棘轮）；要更松的行高就显式写 `leading-*`，别再造字号字面量。`text-2xs` / `text-3xs` / `text-4xs` 仍只出 font-size，与替换前的 11px / 10px / 9px 字面量逐像素相同（这三颗**没有**配对行高，实测行盒 16.5 / 15 / 13.5 全部来自继承的 1.5 —— 由 `tests/design-md-contract-sync.test.ts` 那条「档位的配对行高由这张表给」钉着）。
  **改前 / 改后的真浏览器抽样**（`/workspace` 的六个可点面，195 个 12px 实例）：改前那 18 个 `text-[12px]` 实例**全都自带 `leading-tight`**，计算行高 15px；改后同一批仍是 15px ⇒ 这一批**逐像素没动**（`leading-*` 走 `--tw-leading`，照样压过 `text-xs` 的默认档）。裁切数改前改后都是 12（既有状态，与本次无关）。**覆盖边界要说清**：剩下约 85 处分布在要数据才渲染的面（项目画布节点、结果卡、若干浮层），本轮量具进不去 —— 它们的预期是行盒 18→16px（收拢不引入裁切），这一句是**推理，不是读数**。

**h2/h3 刻意不入判据**：区块级标题保留 11–14px 的几档微排版（画布节点标签、日志小节、属性表列名各一档），并成一档会**压平信息层次**。这句从前写的是「10.5–14px」，那是**把落点登记错了射程**：52 处 10.5px 里只有 1 处落在 `h3` 上，其余全是 `<p>` / `<span>` / `<div>` 的元信息行 —— 10.5px 因而不是「h2/h3 的例外档」，已整批并入 `text-2xs`（见 §Shapes ⑥）。**登记例外之前先量落点**，否则例外会变成第二条通路。要更严的约束就写成**该屏自己的守卫**（例：`src/components/workshop/workshop-heading-structure.test.ts`），别升成全局规则。

### 内容尺寸：住在 `@theme` 之外的那一片（三处来路、一张词汇表）

排版档只有上面那些（`4xs`…`lg` 加三档标题），但**产品里还有一整片字号根本不走它们**。三处来路的机制各不相同，所以「改一档全站跟手」这句话对它们**不成立**；而本文上一版只记了两条、把最大那一格漏了。下面按**判据同一个面**现数：产品文件、剥注释、`.stories.` 与 `.test.` 除外。

**来路 ①：调用点的 arbitrary 字面量 —— 57 处 / 11 个值**（与 §Shapes ⑤ 那条 `TEXT_BASELINE = 57` 是同一本账，那条管处数，这一条管形状）

| 值     | 处数 | 角色（以及为什么它不是某一档）                                                                                                                                                                                                                                                                                                                                       |
| ------ | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15px   | 14   | 面板 / 抽屉 / 日志框的**区块标题**（`text-ink-bright … font-semibold` 那一族，也用在 `size-9` 的序号圆里）。它卡在 `text-sm`(14) 与 `text-base`(16) 中间，两端都不是这一层要的重量                                                                                                                                                                                   |
| 12.5px | 16   | 控制台与卡片的**行密度**：两处 `<pre>` 的等宽正文、表头行、面板条目标题、工坊侧栏的行；任务详情弹窗的参数表值与 JSON 折叠条                                                                                                                                                                                                                                          |
| 11.5px | 8    | 面板里的**字段标签与次级说明行**（`FieldLabel`、元信息行、段标）                                                                                                                                                                                                                                                                                                     |
| 9.5px  | 8    | **胶囊与角标内的文字**（pick chip、owner tag、参数注脚、错误列表里的 mono 片段）                                                                                                                                                                                                                                                                                     |
| 8.5px  | 2    | 圆点徽标里的**计数**（`rounded-full px-1.5 py-px`）                                                                                                                                                                                                                                                                                                                  |
| 7.5px  | 1    | uppercase 微标（`workflow-library/SettingsParts`）                                                                                                                                                                                                                                                                                                                   |
| 13px   | 3    | 任务详情弹窗的**节标题**（产物 / 工坊参数 / 工作流参数）—— 设计稿定的 13px，卡在 `text-xs`(12) 与 `text-sm`(14) 中间                                                                                                                                                                                                                                                |
| 13.5px | 1    | 工坊步骤条的标题（与 `size-9` 序号圆同排）                                                                                                                                                                                                                                                                                                                           |
| 17px   | 2    | **`--text-stage` 那颗 17px 的字面量抄本**（`studio/HomePage.tsx` 的「最近项目」`h2`、任务详情弹窗的标题）。第 8 刀把三颗标题档移出 `@theme`、不再生成 utility，于是这一处既拿不到类名、也没走 `.u-title-*` —— 它是「档存在、调用点抄值」的形态。而 §Shapes ⑤ 那条对称判据**按档名来源分治**，`stage` 不是 t-shirt 形状，所以它今天在射程外（边界由那条判据自带的反向断言钉着，不是遗漏） |
| 22px   | 1    | 队列 / 历史指标带的**数值**（`leading-none` + `tabular-nums` 的大数字，设计稿定的 22px）—— 卡在 `text-lg`(18) 与 `text-2xl`(24) 中间                                                                                                                                                                                                                                 |
| 28px   | 1    | 水填图里的**百分比读数**（`ui/water-fill-progress`，`leading-none` + `tabular-nums`）—— 图形内的数字，不是排版                                                                                                                                                                                                                                                       |

两条口径一起读：**① 里这 11 个值没有一个等于任何具名档的当前渲染值**（否则 §Shapes ⑤ 那条对称判据当场红 —— 那正是「同一个尺寸两个名字」）；它们**不跟设置页的字阶总闸**，理由与微标签那三档同一条（密集面跟手会挤成一团）。

**来路 ②：`globals.css` 里 `@theme` 之外的裸声明 —— 2 处**

| 选择器                      | font-size / line-height | 是什么                                              |
| --------------------------- | ----------------------- | --------------------------------------------------- |
| `.json-view.jv-theme-comfy` | 11px / 1.6              | JSON 树查看器那件组件的本库主题类                   |
| `.cb-code-block`            | 11.5px / 1.65           | 代码块（等宽 + 1.65 是可读性下限，压到 1.5 就串行） |

**来路 ③：markdown 渲染器拼的**内联样式串**（`src/lib/markdown/styles.ts`）** —— AI 回答里的 markdown 走这条路。样式是**字符串**：既不是 `@theme` 的 token，也不是 Tailwind 候选名，所以 §Typography 那句「10.5px 整批并入 `text-2xs`」**不覆盖它**，别把两句读成一句「仓里没有 10.5px 了」。

| 标签           | font-size            | 行高 / 备注                                                  |
| -------------- | -------------------- | ------------------------------------------------------------ |
| h1 · h2 · h3   | 18px · 16px · 14px   | 段间距由渲染器自己给                                         |
| h4 · h5 · h6   | 12.5px · 12px · 11px | 低三档与正文只差几分之一像素，是给**聊天气泡里的窄栏**压过的 |
| `pre`          | 10.5px               | 1.45 —— 全库唯一还在用 10.5px 的地方                         |
| `code`（行内） | 10px                 | 与 `text-3xs` 同值，但走的是内联串                           |
| `table`        | 11px                 | 1.45                                                         |
| `small`        | 0.85em               | 相对值，不在这个词汇表里                                     |

**为什么整片都不落档**（三条，都是实测而不是审美）：① 来路 ③ 是内联串，落成 `--text-*` 也**不会**被那个渲染器读到；② 这些尺寸绑的是**元素自己的几何**（序号圆 `size-9`、胶囊的 `py-px`、代码块的行距），跟总闸走会把它们一起推离那个几何；③ 落档要新名字，而每多一颗「只有几处在用」的档，「改一档全站跟手」就多一个永远不会被维护的落点 —— 与 `--text-hero` 退役是同一条理由。

**这一片现在有机器执行者**：`tests/design-md-contract-sync.test.ts` 里那条「住在 `@theme` 之外的字号是一张词汇表」。三处来路并成**一个值集合**，每个值都必须在本节登记过角色；本节里也不许留着已经不在用的值（还债把某一档消掉时，行要一起删 —— 否则文档就在描述一个不存在的东西）。它**不判处数**（那是 `TEXT_BASELINE` 棘轮的活），判的是**形状**：进来一个新值而不写它是干什么的，就红。

---

## Layout

### 间距

`--spacing` 未被重定义 ⇒ **Tailwind v4 默认 0.25rem，根字号 16px**（`scripts/tw4/tw4-spacing-canonical.mjs:37` 自己断言这个前提，一旦项目重定义就直接报错退出）。所以 `p-4` = 16px、`gap-1.5` = 6px，`min-h-[ 22px ]` 应写成 `min-h-5.5`。

四条**布局决定**的具名刻度，与通用刻度同级（`--spacing-*` 命名空间顺带生成工具类）：

| token                  | 值                                                           | 为什么是布局量而非像素凑数                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--spacing-title-bar`  | 2.25rem (36px)                                               | 标题行高，`TitleBar`（主窗口）/ `WindowTitleBar`（整屏页）**样式与几何由 `WINDOW_CHROME_CLASS` 同一份契约给出**（ISSUE #3824）；浮层让位也取这一处；主窗口自 #3807 起不再为标题行让侧栏 |
| `--spacing-stage-rail` | 13rem (208px)                                                | 工坊竖向阶段轨道列宽，要装下「徽章 + 阶段名 + 完成度小字」的最长一行                                                                                                    |
| `--panel-right-width`  | 360px                                                        | 右侧面板宽，动画走 `transition-all + w-(--panel-right-width)`（主规范 §4.4.3 的面板级例外）                                                                             |
| `--card-spacing`       | `--spacing(4)`=16px / `data-[size=sm]` → `--spacing(3)`=12px | `ui/card` 的局部变量，一个开关换两档内距                                                                                                                                |

全局常驻的底栏/日志面板要求贴底内容**自己预留 24px（`pb-6`）**，不再逐页补挂（`src/app/layout.tsx:41-42`）。

#### 挡位 · 分组 · 齐边线（条文在 03 §3.14，机器强制）

间距**只走十档**：`0 / 0.5 / 1 / 1.5 / 2 / 2.5 / 3 / 4 / 5 / 6 / 8`（0/2/4/6/8/10/12/16/20/24/32px）。
按角色分两层读 —— **行内挡位**（0.5~2.5：图标与文字、按钮之间、输入框内距）与
**布局挡位**（3~8：卡片内距、行与行、块与块、页面级分节）。

- 挡位之外的值**必须登记角色**（`scripts/gates/.visual-rhythm.json` 的 `spacingRoles`）：
  「14px 是画布节点里的密集行距」这类句子写得出来才配留下。写不出来就是一次性像素。
- **组内 ≤ 组间的一半**：一张卡片里的行距 8~12px，卡片之间 16~24px。组内与组间同档
  就是「糊成一片」——读者看不出哪一行属于哪一块。
- **一条左缘**：内距只在容器上写一次；文字列与控件列共用同一个 `grid`/`gap`，不用 `ml-*` 凑；
  卡片表头与行同 `px-*`；纯文字行 `items-baseline`、控件行 `items-center`。
- 判据：`node scripts/gates/check-visual-rhythm.cjs`（pre-commit 的 D0）+
  `node scripts/tw4/tw4-spacing-canonical.mjs --check --staged`。

#### 一屏一个主按钮（条文在 03 §3.15，机器强制）

`primary-solid` / `gradient` 是**每屏最多一枚**的那个「做完这件事就结束」的动作；
并列但方向不同的用 `primary`（品牌淡底）/ `outline`；行内动作用 `ghost`。
列表条目里的动作**不许是实心**（十条数据十枚紫按钮 = 整屏没有主次）。
存量按文件挂账（`emphasisBudget`，每条写 `why`），新增超预算即红。


### 层级是一张刻度表，不是「挑一个够大的数」

| 档           | 值   | 谁在这一档                                                 |
| ------------ | ---- | ---------------------------------------------------------- |
| `base`       | 10   | 画布节点内容 / 子图 / 卡片内遮罩（参照点是自己的定位祖先） |
| `canvas-ui`  | 20   | 画布 chrome：工具栏 / 侧栏 / 面板 / 角标                   |
| `canvas-max` | 30   | 画布最上层：IO 预览 / 底部工具栏                           |
| `modal`      | 90   | 模态遮罩与抽屉（应用内的「顶」）；`overlay` 是它的旧名     |
| `popup`      | 100  | **挂在 body** 的下拉 / 气泡 / 节点 JSON 浮层               |
| `toast`      | 1000 | 全局提示                                                   |
| `chrome`     | 2000 | 窗口标题行——恒在最上                                       |

四条判据（`src/lib/shell/overlay-z.ts` + 规范 16 §16.2.5，`src/lib/shell/overlay-z.test.ts` 钉住两份数值一致）：

1. **`modal` 绝不进 1000~1200**——那是 React Flow 给节点选中态（约 1010）与悬浮态（1180）留的位。
2. **`popup` > `modal`**——挂在 body 的下拉是由**模态内部**的控件打开的，低于模态就等于「点得开、点不中」。
3. **画布内部层级不属于本表**——从 `base` 起排是为了「同一容器内的关系有名字」，不是要和模态比高低。
4. **`chrome` 严格最高**——几何让位只保证「不被盖住」，挡不住第三方往 body 注入的整视口遮罩（base-ui 的 `InternalBackdrop` 是 `fixed inset-0; z-index: auto`）。

写法：CSS 用 `z-popup` / `z-modal`；行内用 `Z.*`（`~/lib/shell/overlay-z`）。写了表外的数由 `pnpm ui:overlay-z` 拦下。

---

## Shapes

**圆角只有一处定义**：`--radius`（`:root` 里的基数，`1rem`=16px）× 一张系数表（`@theme inline`）。默认档实测就是一串整数：

| 类名           | 表达式            | 默认档                     |
| -------------- | ----------------- | -------------------------- |
| `rounded-sm`   | `--radius × 0.5`  | 8px                        |
| `rounded-md`   | `--radius × 0.75` | 12px                       |
| `rounded-lg`   | `--radius`        | **16px**                   |
| `rounded-xl`   | `--radius × 1.25` | 20px                       |
| `rounded-2xl`  | `--radius × 1.5`  | 24px                       |
| `rounded-3xl`  | `--radius × 1.75` | 28px                       |
| `rounded-4xl`  | `--radius × 2`    | 32px                       |
| `rounded-node` | `--radius − 2px`  | 14px（画布节点卡自己的角） |

- **`rounded-node` 不是第八档刻度，是「节点卡 = 比 lg 小 2px」这一条产品决定的名字**。它此前以 `rounded-[14px]` 抄在 4 个文件里（`CanvasNode` / `project-canvas/WorkflowNode` / `WorkflowNodeArdot` / `WorkflowNodeParts`，含 `rounded-b-[ 14px ]` 共 8 处代码 + 3 处注释），于是设置页改圆角档时节点卡根本不跟手。改成 `calc(var(--radius) - 2px)` 后默认档仍是 14px（逐像素相同），但总闸能传到它 —— 与 `ui/input-group.tsx` 的 `calc(var(--radius) - 3px)` 同一族写法。

- **这张表描述的是「默认档」**：设置页 → 外观 → 圆角（`src/lib/appearance.ts` 的 `RADIUS_STEPS`）改的就是那颗基数，四档 12/16/20/24px，整条刻度跟着等比缩放。表里的 px 是**没设置过 / 选了默认档**时的读数，不是常量。
- **系数必须是派生式，不许写回字面量**：`@theme inline` 才会把 `var(--radius)` 就地内插进工具类，写成 `border-radius: 16px` 的那一档就脱离了总闸（设置页改它不跟手）。这条由 `tests/theme-token-single-source.test.ts` 的 T4 守着（判 `@theme` 里不许再长出 `--radius-*`、七档必须由 `--radius` 派生、基数 × 系数必须等于上面那串整数）。
- **卡片/浮层用 `rounded-xl`**（默认 20px），**控件（按钮、下拉触发器）用 `rounded-lg`**（16px），**输入框用 `rounded-md`**（12px），**chip/药丸用 `rounded-full`**（9999px）。
- 小尺寸控件靠**取小**而不是换档：`rounded-[min(var(--radius-md),10px)]`（Button `xs`/`icon-xs`）、`min(var(--radius-md),12px)`（`sm`/`icon-sm`）。`ui/` 现有 13 处方括号圆角，其中 **11 处是这种从 `--radius` 派生**的写法（`min()` / `calc()`），另两处不是档位问题：一处 `rounded-[inherit]`（本就该继承父级）、一处 checkbox 的 **4px 微角**（见下条）。
- **微角（≤4px）走 `rounded-xs` 或不走档位，别硬并**：`rounded-xs` 是 Tailwind 默认档，实测产物里 `--radius-xs: 0.125rem` = 2px，且**刻意不参与本库的基数 × 系数** —— 它描述的是「这个元素自己有多小」，不是「这套 UI 有多圆」。据此把 2px 那两处（`ui/tooltip.tsx` 的箭头方块、`ui/segment-popover.tsx` 的色板小条）从字面量换成 `rounded-xs`（编译探针对过：两者逐字节同值 ⇒ 零像素）。**4px / 5px 没有对应的档名**（`rounded-xs`=2、`rounded-sm`=8 都会明显改形），它们留在字面量里是**判定过的结果**而不是漏网：checkbox 的 4px 随 `size-4` 自己定，`canvas/SubgraphWidgetRow.tsx` 的 5px 随缩略图/值框那两格自己定。
- 两处直接吃基数、不吃档位：`ui/input-group.tsx` 的 `calc(var(--radius) - 3px)` 与 `ui/sonner.tsx` 的 `--border-radius`。它们跟着整条刻度走，不是第二份来源。
- **调用点也在判据射程内**（`tests/design-md-contract-sync.test.ts`，在 pre-commit 的固定清单里）：① 任何 `rounded-[<字面 px>]` 只要**等于某档的当前渲染值**就红 —— 那种写法此刻像素正确、但脱离总闸，是「在闸旁边开旁通」；② 字面圆角与字面字号各走棘轮（基线 **7** / **49**，只许降。剩下的 7 处**逐角色判定过**：`3px`×2 = `TypeChip` 的实现细节 + `ParamOwnerTag` 那枚异类、`11px`×2 = `WorkflowNodePill` 的实现细节 + `WorkshopStageItem` 的图标方块、`5px`×2 = 子图缩略图与值框、`4px` = checkbox —— 前四处随元素自身尺寸、不跟设置页基数，后几档没有对应的名字。原先那两处 2px 已并到 `rounded-xs`，`studio/HomePage.tsx` 的项目卡从 18px 并到 `rounded-xl`，见上两条）；**④ 12px / 13px 是归零等式而不是棘轮** —— 调用点出现 `text-[12px]` 或 13px 那一档的字面量就直接红（它们与 `text-xs` / `text-sm` 字号相同或相邻、只差在行高上：字面量吃继承的 1.5，档位自带配对值；留着就是重新分裂「同一个字号两种行高」那一档，见 §Typography。判据自己先验一次量具 —— 等式为 0 的判据若正则写漂会永远绿）；**⑤ 字号侧现在也有 ① 那条对称判据** —— 任何字号字面量只要**等于某个具名档的当前渲染值**就红（此前这条只有圆角有，字号只归零了 12 / 13px，于是 17 处 14px 的字面量与 1 处 18px 长期合法 —— 它们逐字等于 `text-sm` / `text-lg`，是「同一个尺寸两个名字」）。档表**现读、不抄进用例**：Tailwind 默认刻度来自依赖里的 `theme.css`，项目自加的档来自 `globals.css`，读法与圆角同构（`tests/helpers/text-tiers.ts`）。**射程按档名来源分治**：默认名字全收，项目自造的只收 t-shirt 形状 —— 因为 `cn()` 会把不认识的 `text-<名字>` 归进颜色组（见 §Typography），所以 `--text-stage` 那颗 17px 今天在射程外，判据里带一条**反向断言**钉着这个边界（要把它收进来，先把那三颗标题档改成 t-shirt 档名）。这一批和 13px 那批一样**带行高一起变**（字面量吃继承的 1.5 ⇒ 21px，档位自带 20px ⇒ 实际是 **−1px**，不是从前写的 −5px），改完按结构判过所在行会不会被文字定高；**⑥ 10.5px 也不是档，是「比 `text-2xs` 小半像素」的漂移值** —— 同一条归零等式（出现即红，不是棘轮）。规范 03 §3.10 曾把「10.5–14px 的微排版」登记成 `h2` / `h3` 的例外，量下来对不上：52 处里只有 **1 处**落在 `h3` 上，其余是 `<p>` / `<span>` / `<div>` 的元信息行，正是 `text-2xs`(11px) 登记的角色；而 t-shirt 刻度在 `3xs`(10) 与 `2xs`(11) 之间给不出名字，硬造一颗既过不了档名形状判据、又给「改一档全站跟手」多一个没人维护的落点。所以整批**并大**（ISSUE #1751 量出的结论是「档写低了」而不是「字太大」），+0.5px 逐处按结构判过：没有一处落在 `h-*` / `size-*` 固定高度里（6 处自带 `h-auto`、2 处 `max-h-32 overflow-y-auto` 可滚），宽度受限的那 10 处本来就带 `min-w-0 truncate` / `max-w-*` —— 收不下是截断，不是溢出。判据的反向那条钉住「`--text-2xs` 仍是 11px」，否则归一方向要重判；**⑦ 浮层上限与行内图标对齐各一条归零等式（按具名出处放行）** —— 浮层的 `max-h-[ NNvh ]` 只许出现在 `ui/overlay-max-height` 的两档常量里：**85vh** 是居中模态 / 图片看全 / 弹层面板那 6 处的事实档（另有 `78vh`、`90vh` 各一处，是同一角色上的漂移值 —— 差那 5–7 个百分点没有任何一处文档说过为什么，已并进来），**70vh** 是另一个角色（页面里自滚动的卡片区，上限要留呼吸）。两处**逐处判定过**的例外留在原地并登记：JSON 面板 positioner 的 60vh（只有它一个消费者，为它立一档就是「为以后可能用得上」留在库里，同 `--text-hero` 退役的理由）与 `ConsoleView` 左栏的 `max-h-[45%]`（百分比相对**父容器**而非视口，不是同一族，正则也刻意不收它）。**为什么是 class 串而不是 `@theme` 的 `--max-height-*`**：实测 `cn("max-h-[85vh]", "max-h-overlay")` **两条都留** —— tailwind-merge 认不出自定义名字属于哪一族，于是「谁覆写谁」交给 Tailwind 的输出顺序，与规范 16 §16.2.4.12 那次「加宽按钮点了没反应」是同一族事故；存 arbitrary 串则同族冲突照常生效（实测只留后一条）。行内图标那一族：`align-[ -Npx ]` 只许出现在真正处于 inline 文本流的 `EmptyCanvasHint` 那一枚，其余 10 处都坐在 `Button` / `flex` 容器里，而 `vertical-align` 对 flex item 零效果（真 Chromium 实测：带与不带，图标的行内偏移都是 4.5px；同一份声明放进文本流才把 12px 图标从 5px 抬到 6px）—— 那 10 处是抄来的零效果声明，已删。**这两条判据各带一条「owner 在册就必须扫得到」的正向断言**：`scanProduct` 只记**有捕获组**的命中，正则漏了捕获组时白名单与调用点会一起「扫不到」，判据就对着空集绿（本轮就是这么红的，那条正向断言正是抓它的量具）；③ 被抽成基元的形状各有一条「**只许有一个出处**」判据（序号圆 → `workshop/IndexDot`、类型 chip → `studio/TypeChip`、节点右侧胶囊 → `WorkflowNodePill`、区头那一行 → `DynamicWorkflowForm/SectionHeader`、面板里铺满居中的占位 → `ui/empty-state` 的 `panel` 档、段级小标题 → `ui/section-label`、节点底部那枚生成按钮 → `WorkflowNodeParts` 的 `WorkflowNodeActionButton`），**七族**共用一次目录遍历（写在一张 `FAMILIES` 表里，新增一族只加一行；第六族是段级小标题 → `ui/section-label`，ISSUE #1751；第七族是节点底部那枚「▶ 用此工作流生成」，收它的理由是**同一枚按钮在三处各写一套参数**：高度一枚写成 43px 的字面量、两枚 `h-10.75`（同为 43px，只有后者跟着 `--spacing` 走）、投影一枚进 class 一枚进 `style`、hover 一档 95 一档 90、variant 一枚 ghost 两枚 primary-solid —— 每一个都「看着无所谓」，合起来是四处漂移。它也是唯一一族**允许按宿主分叉**的：`corner="own"`（卡片不裁切，按钮自带下沿圆角、顶角收直角）与 `"clipped"`（卡片 `overflow-hidden`，四角交还卡片）—— 分叉那一档刻意不进标记集合，否则判据就去抓一个本该分叉的东西），按**标记集合全命中**判、不按类名先后顺序判，且每族带一份手抄样本作负控制（标记写漂了会静默全绿，那比红更糟）；**每一枚标记都常见的族可以收窄成 `scope: "line"`** —— 只在同一枚 class 字符串上全命中才算，实测整文件口径会误抓三处无关文件（见 §Components「空态四档」）；反向样本同样在册（`WorkflowIOPreviewPanel` 那枚同形、不同底的计数不许被区头标记抓到 —— 抓到就说明判据在拦一切）。T4 只管 `globals.css` 的定义侧，看不见调用点，这几条补的就是那一半。**不在这张表里的**：屏级页头（`ui/page-header`）—— 它由 `tests/page-name-single-source.test.ts` 按形态守着，再开一族就是同一件事两个执行者（分工与「三处刻意不迁」见 §Components「屏级页头」）。

---

## Elevation & Depth

扁平为主：**纯色、无阴影、无模糊、无渐变发光**（`globals.css` 的 flat-design utility layer）。投影只留给「浮起来的东西」：

| token                   | 浅色                           | 深色                                             | 用在                                          |
| ----------------------- | ------------------------------ | ------------------------------------------------ | --------------------------------------------- |
| `--shadow-card`         | `0 4px 20px rgb(0 0 0 / 0.18)` | `… / 0.55`（**这一档到不了调用点，见下方警示**） | 浮层卡片                                      |
| `--color-shadow-strong` | `rgb(0 0 0 / 0.18)`            | `rgb(0 0 0 / 0.55)`                              | 画布浮层重投影——**要两态就引这颗**            |
| `--color-ring-shadow`   | `rgb(0 0 0 / 0.08)`            | `rgb(255 255 255 / 0.1)`                         | 浮层 1px ring——**浅色下用中性灰，不用前景色** |

> ⚠️ **`shadow-card` 这条类名不跟主题**：Tailwind 把 `@theme` 的值**内联进 utility**，实测真编译下
> `.shadow-card { --tw-shadow: 0 4px 20px var(--tw-shadow-color, rgb(0 0 0 / 0.18)) }` —— 浅色值被焊死，
> `.dark` 里那颗 `--shadow-card: … 0.55` 只有直接写 `var(--shadow-card)` 的人才拿得到，而全仓没人那么写。
> 所以「投影要跟主题」的写法是 `shadow-[0_4px_20px_var(--color-shadow-strong)]`（`var()` 留在产物里、
> 运行期解析，实测浅 `0.18` / 深 `0.55`）。本表上一版把 `--shadow-card` 记成普通两态档，是把它读成了
> 「声明了两态」而没问「哪条 utility 真会去读它」——同 `--radius-*` 那格「半个幽灵」的错法。

分隔靠**边框**而不是阴影：`.u-card` / `.u-border` 都是 `1px solid var(--color-border)`。hover 靠**边框混色**表达「可点」：`color-mix(in srgb, var(--color-primary) 35%, var(--color-border))`。

**背景模糊（`backdrop-blur`）分两档，判据是 P87**（规范 03 §3.13）：贴边条（顶栏 / 页脚 / 状态栏，两条对边贴齐容器）**留模糊、去半透** —— 模糊在那里是「内容从条底下流过」的唯一可读线索；卡片 / 弹窗 / 浮层 / 抽屉下面是一层遮罩或静止页面，模糊 **0 像素效果**却整树多一个合成图层，**撤**（ISSUE #2031 一次清了 41 处 / 30 文件）。判据按行内形状取两道闸（ISSUE #5269 收紧）：须两条对边贴齐（`inset-x-0` / `inset-y-0` / `inset-0` 或上下/左右对边归零，**单独 `fixed` 不放行**），且底色不带 `/85~95` 半透档；所以「贴边条」不是白名单、不随新增屏漂移。

**品牌双色渐变有自己的出口**：细条 / 小圆点 / 进度条填充用 `.u-gradient-brand`（两段 `--color-primary-500` → `--color-accent`，方向留在调用处），CTA 用 `.btn-gradient`（三段、135°）。此前五处手抄 `from-violet-500 to-fuchsia-500`，而那两格早已不等于当前品牌 token —— 改品牌色时它们一处都不会动（规范 03 §3.12）。

原生控件与滚动条跟主题：`color-scheme: light` / `.dark` 下 `dark`。滚动条外观**全库唯一出口在 `globals.css`**，三档刻意不同（全局兜底 / `.custom-scrollbar` 密集日志 / `.soft-scrollbar` 文字编辑），`src/**` 里不得再出现 `::-webkit-scrollbar`（`scripts/gates/check-ui-primitives.cjs` P4 拦）。

---

## Motion

**契约（条文在 03 §3.17，机器强制）**：时长只走六档 `0 / 100 / 150 / 200 / 300 / 500`（ms，
`150` 是默认档），超过 500ms 必须登记角色（`.motion-contract.json` 的 `durations`，写清
为什么这个动作需要更长）；缓动只有四个词 —— `ease-out` 入场、`ease-in` 退场、
`ease-in-out` 同屏位移、`linear` 循环与不确定进度，一次性 `cubic-bezier()` 必须登记；
回弹曲线（`animate-bounce`、控制点出 `[0,1]` 的贝塞尔）硬 0；`transition` 只许挂
`transform` / `opacity` / 颜色系，业务侧不许新写 `transition-all`。

存量读数（复算：`node scripts/gates/check-motion-contract.cjs --report`）：
`transition: … 0.15s ease`（`.u-card-hover` / `.u-input` / `.u-chip` / `.u-ghost` —— ⚠️ 这四条
`.u-*` 规则**全仓零消费者**，它们的 0.15s 目前不参与任何渲染，见 Known Gaps）、
`active:translate-y-px`（按压下沉）、`animate-spin`（spinner）、`animate-pulse`（skeleton）。
三条自定义循环：`progressStripe`（不确定进度条）、`wf-wave 6s linear infinite`（生成进度水面）、
`tw-shimmer`（**来自依赖** `shadcn/tailwind.css` 的 `@utility shimmer`，本仓 `src/` 零调用点，
见 Known Gaps）。一条一次性：`value-tick`（220ms，值变了闪一下 —— 只动 `opacity`、位移为 0，
在 §6.7 里按第 ① 档降级，因为它每轮询周期重播一次）。

档外时长三处（全部登记角色）：进度条填充 1000ms（`HistoryTaskCard`）与 700ms
（`ui/water-fill-progress`）—— 真实进度推进要连续；导航菜单 350ms + `cubic-bezier(0.22,1,0.36,1)`
（`ui/navigation-menu`）—— 上游 base-ui 的既定配方。`transition-all` 存量 9 处全部在
`ui/**`（shadcn 基线原样，只许降），业务侧已清零。

规范 06 §6.7 要求：**所有 `transition` / `animation` 必须有 `prefers-reduced-motion` 降级**；滑入抽屉 200–300ms、不超过 500ms。唯一登记的刻意例外是 AutoAnimate 条目级过渡（`disrespectUserMotionPreference: true`，250ms ease-out，只动 `transform`/`opacity`）。

> ✅ **动效选点（2026-10-04）**：存量 8 处 layout 动画逐条裁决为「全部保留」（§2.7.1），
> 并按「表现收益盖过性能代价」加了三件 —— `.value-tick`（值变了闪一下，落在复制反馈
> 与队列读数上）与 `<ExitReminder>`（`:has()` 驱动的「切走会丢」提示条，落在工坊角色阶段）。
> **明确不做**：路由 / 视图页签切换的整页过渡（本仓 `loading.tsx` 只有全屏那一个，
> 过渡态无处安放 ⇒ 做出来是更长的白屏）、列表条目过渡扩到没有「排序换位」交互的队列、
> 以及给「已过期」这类持续状态加脉冲。三类理由见规范 02 §2.7.2。

> ✅ **已落地（2026-10-03，签字：三档分治）**：`globals.css` 末尾的 `@media (prefers-reduced-motion: reduce)` 块按三档处理——① 7 处循环全部停掉、② 2 处大位移归零位移只留淡入、③ 短程 hover/focus **刻意豁免**。§6.7 的条文同步收窄成这三档（不再写「所有 transition/animation」那种实测做不到的话）。执行者 = `tests/reduced-motion-tiers.test.ts`（在 pre-commit 的 C 组固定清单里），它兼管「组件改了 `data-slot` 名字而降级块仍指旧名」那一类不报错的失效。
>
> 两处**必须**带 `!important`，不是风格问题：`ui/progress-bar.tsx` 的不确定条与 `workshop/AgentOverlay.tsx` 的运行中圆点都是**内联 `style={{ animation: … }}`**，行内样式压过层外一切规则——不加就是「系统开了减弱动态而这两块照转」，且没有任何东西会报。
>
> ⚠️ **另记一笔不属于本条的账**：实测有 **8 处动画挂在 layout 属性上**（`ui/progress.tsx:48`、`ui/sidebar.tsx:271/283/462/561`、`ui/navigation-menu.tsx:118/124`、`canvas/RgthreeBodies.tsx:104`），违反规范 02 §2.7「动画只用 transform/opacity，不动画 layout 属性」。它**与 reduced-motion 无关**，签字口径明确要求**另开一刀**，别混修。

---

## Components

组件出口只有一个：**`src/components/ui/`**。**这里不抄份数**：这个目录每一轮都在长（新增件、新增 story、新增单测），抄进来的数下一轮就是错的 —— 要规模就现跑 `git ls-files src/components/ui | wc -l`（故事 / 单测各一档：`git ls-files 'src/components/ui/*.stories.tsx' | wc -l`、`…*.test.tsx`）。而「组件」这个数在故事面判据里的口径**不等于**文件数（故事面按导出计数，见 Known Gaps 那条），复算入口是 `node scripts/devtools/storybook-check.mjs` 打出的 `组件覆盖率 x/y`。`src/app/shadcn/tailwind.css` 是 shadcn CLI 的 `@import` 占位（4 行注释、零条规则），**不是**组件出口，也**不是**演示页。

### Button（`src/components/ui/button.tsx`，15 variant × 8 size）

**两支通道在同一个 cva 里并存**，这是本库最容易读错的地方：

- **shadcn 类别名支**（`default` / `outline` / `secondary` / `ghost` / `destructive` / `link`）→ 走 `bg-primary`、`bg-background`、`hover:bg-muted`，别名再转发到项目 token；
- **项目 token 支**（`primary` / `danger` / `success` / `warning` / `info` + 四个 `-solid`）→ 直取 `bg-primary-500/15 text-primary-strong`。

**变体名取语义角色，不取色名**：写 `variant="danger"` 而不是 `variant="red"`，换品牌色时调用处不用改。每组的**文字档都走 `*-strong`**，不跟底色同色相取同一个值（理由见 Colors）。

- 软底（tinted）五支：`primary|danger|success|warning|info` = `bg-<色>/10..15` + `text-<色>-strong`。对应视图里 400 处手写 `<button>` 的主流形态。
- 实心四支：`primary-solid|danger-solid|success-solid|warning-solid` = `bg-<色> text-primary-foreground`。`warning-solid` 用 `bg-warning-strong`——实心琥珀必须取深一档才压得住白字。
- 品牌渐变一支：`gradient` = `.btn-gradient` + `text-on-brand`。它的**底是一条三段渐变**，压不进 frontmatter 那套只期望色值的 `backgroundColor`，所以底色只在正文记：起点 `{colors.primary-solid}` 的深一档 `--color-primary-600`(`#7a3fd0`) → 中间 `{colors.accent-deep}`(`#c026d3`) → 终点 `--color-accent-soft`(浅 `#ec4899` / 深 `#ff8ac4`)。⇒ **暗色下这条渐变会比历史上亮一档**（终点自带深档），那是 token 化的既定后果。hover 观感来自 `.btn-gradient` 的 `filter: brightness(1.08)`，变体刻意不再叠 `hover:bg-*`。
- size 8 档：`default`(h-8/32px) `xs`(h-6) `sm`(h-7) `lg`(h-9) + `icon`/`icon-xs`/`icon-sm`/`icon-lg`。
- `ButtonLink`（同目录）渲染成 `next/link`，**共用同一套 variant/size**——Base UI 没有 `asChild`，所以是单独封装而不是包一层。

状态：`disabled:pointer-events-none disabled:opacity-50`；`aria-invalid` 走 `border-destructive` + `ring-destructive/20`（深色下 `/50`、`/40`）；焦点 `focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`。

> frontmatter 里的 `button-disabled` 只是**在 `default` 变体上**举的一个实例——实现是「任何变体 × 50% 不透明度」，不是一套独立配色。判定时别把它当「禁用态换成灰底」。

### 其余核心件的实现入口

| 件                               | 实现                                                                                                          | 关键约定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入                             | `ui/input.tsx`（唯一形态；`.u-input` 工具类**零消费者**，别当第二套在用）                                     | `bg-transparent` + `border-input` + `rounded-lg`(12px) + `px-2.5 py-1` + `h-8` + `text-base md:text-sm`；focus 只换 border，**不出阴影**。它预设 `w-full min-w-0` 是**判过的保留**（不是与 §3.8.1.1 的张力）：件里走 `cn()` 合并 ⇒ 调用处的 `w-auto` / `w-56` 必赢，而单行输入框与 `shrink-0` 按钮并排时「`w-full`+`min-w-0`」正是「吃剩余宽、不撑破兄弟」那一格；拆它等于换默认值（所有不传宽度的调用点会一起退成 `<input>` 的固有宽度），要按排版变更处理。机制分野见 03 §3.8.1.1 的两行对照表。⚠️ **基类不许带 `dark:bg-*` 底色**（ISSUE #3519）：变体规则在产物里排在基础 utility 之后、特异性又相同 ⇒ 它会压掉调用点写的底色（深色下本仓所有输入框的底色曾因此变成「30% 描边色叠在容器上」，字段底色与容器逐像素相同）。底色归调用点所有 |
| 卡片                             | `ui/card.tsx`                                                                                                 | `bg-card` + `ring-foreground/10` + `rounded-xl` + `--card-spacing` 两档                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 设置卡片内的行                   | `ui/settings-card.tsx` 的 `SETTINGS_ROW_CLASS` + `--color-surface-row`                                        | **行表面必须与卡片表面分得开**（浅 1.09:1 / 深 1.16:1，相对 `--color-surface-1`）。此前行与卡片同色（1.00:1，深色下都是 `#16161c`），子项糊成一片（ISSUE #3510）。唯一出口是 `SETTINGS_ROW_CLASS`：设置页分区里**不许再出现 `bg-surface-1`** —— 那是卡片自己的底色。`SettingsCard` 的 `title` **可省**：正文里已经有一行分区标题（`.u-title-stage`）说同一件事，卡片再起一个同名标题就是重复（ISSUE #3519）；一节里有多张卡片时每张仍各带自己的标题                                                                                                                                                                                                                                                                                           |
| 勾选框 / 单选圈                  | `ui/checkbox.tsx` / `ui/radio-group.tsx`                                                                      | **未选中态的边界要 3:1**（WCAG 1.4.11 对「控件的视觉边界」的口径），故走 ink 的 alpha 档（浅 `ink/50` / 深 `ink/40`，对卡片 3.3:1 / 3.5:1）—— 此前用 `border-input` 那根 1px 发丝线，在 1.5 倍屏上与容器底混成 1.02:1 / 1.09:1，未选中的控件等于不存在（ISSUE #3519）。选中态另走品牌色                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 状态徽标                         | `ui/status-badge.tsx`（配色唯一出处）+ `ui/status-dot.tsx`（圆点）                                            | **文案留在调用处**（同一状态在不同界面叫法不同，那是业务文案）。此前七个文件各写一份状态→配色表，同一个「已完成」有三种深浅                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 侧栏导航                         | `--color-nav-hover` / `--color-nav-selected`（别名 `--sidebar-accent` / `--sidebar-selected`）                | **悬停与选中必须是两档**（浅 1.14:1 / 1.42:1，深 1.35:1 / 1.88:1，相对各自的 `--color-panel-deep` 底）。共用一档 = 结构上不可分辨                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| chip/药丸                        | `ui/badge.tsx`（`size="pill-sm" / "pill-md"`）                                                                | **`.u-chip` 是死类**（零消费者，见 Known Gaps），别当规范用。胶囊徽标的形状与语义色都在 Badge 的三轴里；两档 pill 自带 `border-0`（tone 只给边框色不给宽度），调用点无需再写描边出口                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 类型 chip（端口/参数的类型标签） | `studio/TypeChip.tsx`（`size="xs" / "sm" / "md"` × `tone="neutral" / "none"`）                                | 方角小片，不是胶囊徽标：`rounded-[3px]` 是这枚件自己的形状细节（3px 不在七档上，也不该成为第八档）。**`tone="none"` 是必需的**，因为四处的颜色由 `portChipStyle()` 的行内样式给全，见下节                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 节点头部右侧胶囊                 | `workflow-form/WorkflowNodeParts.tsx` 的 `WorkflowNodePill`（`h-5` + `rounded-[11px]` + `px-2` + `gap-1.25`） | **形状一处、底色两档**：库卡与 Ardot 还原件用 `--color-node-accent`（节点强调底），画布节点用 `--color-overlay-accent-surface`（浮层强调底）—— 两档浅色只差 1/255、暗色 `#1e1a2e` vs `#241f38` 差得明显，语义不同、**不借去重并成一颗**，差异走 `className`。该模块文件头本就写明「两侧只允许组合、不允许复刻」                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 标题指示条                       | `.detail-tab-trigger::after`                                                                                  | 品牌双色渐变 `linear-gradient(--color-primary → --color-accent)`；换基元后颜色只有一个出口                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| seed 模式图标                    | `ui/seed-mode-button.tsx` + `--color-seed-*`                                                                  | **类型色**：红=固定、绿=增减、骰子=随机。被 SVG `fill=`/`stroke=` 直接引用，变量缺失时 fill 退黑、stroke 退 none，箭头**整条消失且无报错**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 骨架                             | `ui/skeleton.tsx`                                                                                             | `bg-muted animate-pulse rounded-md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 装饰光晕                         | `AuroraGlow`（`ui/aurora-background.tsx`）                                                                    | 色相走 `--color-aurora-*`，**强度由调用处 `alpha` 决定**；`tone` 选色相、`alpha` 定强度，同一装饰不在多处内联重复                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### 徽标家族：一个基座、三轴、两档胶囊，以及**不是徽标**的那几类

`ui/badge.tsx` 是三轴独立的 cva：`variant`（6 档基线）× `size`（`default` / `sm` / `xs` / **`pill-sm`** / **`pill-md`**）× `tone`（`success` / `warning` / `danger` / `primary` / `neutral`）。`sm` / `xs` 是 P67 治理时加的方圆两档；`pill-*` 是本轮从调用点量出来的胶囊两档（`pill-sm` = `h-auto rounded-full px-1.5 py-0.5 text-3xs`，`pill-md` = 同形但 `px-2 text-2xs`）。

本轮把 **12 处**手抄胶囊迁到基座上（`LlmLocalSection` 已覆盖/推荐、`MessageCenterPanel` 新、`NodesTab` 只读/有更新、`WorkshopEncapsulationPanel` 已配置/未配置、`WorkflowRunLogModal` 来源、`CanvasSettingsPanel` v1、`HistoryPanel` 进行中、`ProjectOutputs` 产出数、`VideoQueueModal` 进行中数）。**颜色归到 tone 表**是签过的口径，实测代价与收益都要如实记下：

- 底色从 α `/15`、`/18`、`/20`、`/30` 统一成 tone 表的 `/10` ⇒ 背景**变浅一档**（品牌紫合成后亮度差约 21–29%），部分字色从 `text-primary` / `text-warning` 换成 `-strong` 档（更深）。`LlmLocalSection` 的「推荐」与 `CanvasSettingsPanel` 的「v1」本来就与 tone 表同值 ⇒ 那两处零变化。
- **顺带修掉一处不达标的对比度**：`WorkflowRunLogModal` 的来源标签原是 `text-ink-faint`(#a1a1aa) 落在 `bg-subtle`(#f7f8fa) 上，算出来 **2.41:1** —— 连大字号 3:1 都不过；neutral tone 给的 `text-ink-muted`(#6b6b76) 是 **4.95:1**，过 AA 正文。
- 描边这条我第一版写错了、实测纠正：**`border-transparent` 只去掉颜色，1px 透明边框照样占布局**（同一串字实测 21px vs 19px）。所以两档 pill 自带 `border-0` —— tone 只给边框色（`border-X/30`）不给宽度，`border-0` 不会被顶回来，调用点也不必再写 `border-transparent`。
- **高度会涨，这是 `inline-flex` 的固有代价，实测数字如下**：`pill-sm` 对旧的 `py-0.5` 站点 **+2px**（17→19px，宽度不变）；`pill-md` 对 `px-2.5` 站点高 **+2.5px**、宽 −4px；两处原本 `py-px` 的极紧站点（`CanvasSettingsPanel` 的 v1、`WorkflowRunLogModal` 的来源标签）**+6px**（13→19px）。那 13px 来自 inline 盒的行盒算法，Badge 是 `inline-flex`，盒子压不到行盒以下 —— 试过补第三档 `pill-xs`（`py-px`）也只能到 17px，为 2 个站点加第 6 档不值，故不补。那两处的 +6px **不会把行撑高，判据是结构而不是眼力**（这条曾被记成「需要人眼看一次」，其实读 class 就能定）：`CanvasSettingsPanel` 那个 header 行右侧站着一个 `<Button size="icon-xs">`，`ui/button.tsx` 里 `icon-xs` = `size-6` = **24px**，行以 `items-center` 取最高子元素 ⇒ 行高 24px，19px 的徽标撑不动它（同一行的齿轮是 `text-[15px]` × 继承的 1.5 行高 = 22.5px，所以连内层那一组都不靠徽标定高）；`WorkflowRunLogModal` 那行直接写着 **`h-12`**（48px 固定高）。**判据形状记下来**：「换基元会不会把行撑高」= 「该行最高的兄弟元素有没有 ≥ 新高度」，读 class 与既有尺寸档即可判定，不必跑一次界面 —— 只有当该行**就是**由这枚徽标定高时才需要真的看。

**明确排除的五类**（分诊实测，别当「漏改」清掉）：

| 类别                                                                                   | 处数 | 为什么不是徽标                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 纯数字角标（`{count}`、`{n}`、tabular-nums）                                           | 7    | 是**计数器**，形状随容器（有的 `px-1` 无 `py`、有的 `min-w-3.5` 圆形）。其中曾报的一对孪生（`SectionHeader.tsx:23` / `GroupedControls.tsx:101`）**已收**，但收法不是新造基元：`GroupedControls` 手抄的是**整行区头**（圆点 + 大写标签 + 计数 + 虚线），而 `DynamicWorkflowForm/SectionHeader` 本就是那一行的具名件 —— 于是删抄、改成 import。剩下那枚 `WorkflowIOPreviewPanel.tsx:206` 与计数同形只差底色（`bg-subtle` vs `bg-surface-2`，它坐在 `bg-panel` 浮层上），是「同形状、不同表面」的合理分叉，不并 |
| 序号圆 / 图标圆（`size-6`/`size-7` + `grid place-items-center`）                       | 6    | 等宽高圆形 + 单个字符或图标。**已抽成 `workshop/IndexDot`**（工坊 5 处逐字相同的迁完）；第 6 处是 `workshop/AttributeMultiSelect.tsx:182` 的**勾选方框**（`size-3.5 rounded` + `Check` 图标 + 选中态换整套底色），不是序号，不并                                                                                                                                                                                                                                                                             |
| 媒体/画布上的浮层字幕（`bg-black/60 … backdrop-blur`、`pointer-events-none absolute`） | 3    | 是叠在图上的字幕条，不参与文档流                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 可点 chip（带 `hover:` / `onClick` / `<Button>`）                                      | 6    | 交互控件，归 Button/选择器家族                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `avatar` 兜底圆形                                                                      | 1    | 组件内部实现                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

> 一处特别值得记的排除：`DetailHeader.tsx:147` 的标签用 `ring-1 ring-inset` 而不是 `border`，**代码注释写明是故意的**（「box-shadow 不参与布局，视觉上仍是那圈浅描边」）。Badge 的 tone 带真边框，迁过去会把它刻意避开的布局位移请回来 —— 这种站点看到「形状像徽标」就改就是错的。

### 类型 chip 家族：一枚形状、三档字号、两条上色来路

`studio/TypeChip.tsx` 收的是画布节点与参数表单上那枚「类型标签」（`IMAGE` / `FLOAT` / `CLIP`…）。此前同一串类名 `inline-flex shrink-0 items-center rounded-[3px] px-1.5 py-0.5 font-semibold` 散在 **6 个文件的 10 处**（其中 8 处逐字相同）：`CanvasNode/SelectedToolbar`、`project-canvas/WorkflowNode`、`project-canvas/WorkflowNodeArdot`（它自己的 `PortChip` 只留配色逻辑）、`workflow-form/AspectMegapixelControl`、`WorkflowNodeParts`、`WorkflowWirePortRows` 三处、`DynamicWorkflowForm/sections/WidgetInputRow` 两处。

三档字号是按调用点量出来的，不是凑的：`md` = 12px（5 处，画布节点行与 wire 行）走 `text-xs`，`sm` = `text-3xs` 10px（4 处，缺省档），`xs` = 同 10px 但 `px-1 py-px`（1 处，`AspectMegapixelControl` 的组合控件里挤在最右端）。`md` 这档**曾经是 `text-[12px]`**，当时的理由记在 #1499：`text-xs` 会连带把行高锁成 16px，而这些 chip 吃的是继承行高。那条理由在「同一个 12px 归一到 `text-xs`」签字之后不再成立（见 §Typography 那一节），所以这 5 枚 chip 的**行盒从 18px 收到 16px —— 是有意的变化，不是等价替换**。

颜色有**两条来路**，所以 `tone` 必须能整档关掉：`neutral` 给 `bg-border-strong text-ink-muted`（随主题的通用档），`none` 一个颜色类都不加、由调用点的 `style` 全权上色（`portChipStyle()` 那套类型色）。不能靠「行内样式覆盖 class」赌：`chipStyle` 未必把 `background` 与 `color` 都给全，缺哪一项，缺省档就从 class 里漏出来改渲染。

两件**没并进来**的：`workflow-library/ParamOwnerTag.tsx:15` 是同名件自己的形状（带描边、`py-px`、`font-medium`、`text-[9.5px]`、primary 底色 —— 六项标记只命中 `shrink-0` 与 `rounded-[3px]` 两项），以及上表那五类非徽标 chip。防回潮由一条「只许有一个出处」判据守着（标记集合全命中，见 §Shapes），`TypeChip.test.tsx` 五条用例管尺寸的互斥、`tone="none"` 不掺颜色类、`className` 能压过缺省档。

### 空态四档：`page` / `error` / `hint` / `panel`

`ui/empty-state.tsx` 是空态的**唯一出口**（规范 16 §16.2.4）。前三档在 P67 就位；`panel` 是这一批补的第四档，收的是**面板里铺满居中的轻量占位** —— `text-ink-fainter` + `flex h-full flex-col items-center justify-center gap-2 text-sm`，图标弱化到 30% 透明。收口前这串类名有 **6 份手抄**：`console/ConsoleOutput`（运行中与空输出两个分支）、`logs/TaskLogTimeline` 的 `TaskLogEmptyHint`、`logs/LogPanel`、`project-canvas/GlobalStepLogPanel` 的 `emptySlot`、`workflow-library/WorkflowRunRawCliModal`（加载中不带图标、无完整输出时带 `FileJson`），以及 `message-center/MessageCenterPanel`。前五处逐字同形；第六处是同族里更松的一档（`gap-3` + 44px 图标 `strokeWidth 1.2`），迁移后由 `className="gap-3"` 与「传已渲染的图标节点」表达差异，**外观逐像素不变**（实测 `cn("… gap-2 …", "gap-3")` 会把 `gap-2` 摘掉 —— 是调用处取胜，不是产序决胜，见下面第 1 条纪律）。

这一档**刻意自绘 `<div>`**，理由与 `hint` 同源但更硬：`Empty` 的骨架自带 `p-6` / `rounded-xl` / `border-dashed` / `text-balance`，而这一档要的正是无框、无内距、不改换行；套上去要覆写的类比它带来的还多，而 `text-balance` 会把「运行生成后此处会显示执行步骤日志」这类长提示的折行改形 —— 那是改外观，不是收口。

两处**没并进来**的（都在 `studio/ShellTabContent.tsx` —— 自 ISSUE #4898 起从 `ShellTabs` 迁来，按角色判过、别当漏网清掉）：`:41` 是**页签诊断卡**（标题 + 原因 + 可复制的地址行 + 按钮，`gap-4 p-8`）—— 它说的不是「这里是空的」，而是「这里被拦了、为什么、你可以怎么自己验证」，语义归错误类而不归空态；`:114` 是无图标的轻量单行（`text-ink-muted`、吃继承的 16px），收进 `panel` 得把颜色与字号都用 `className` 覆写回去，覆写满之后档名只剩形式、档位不再有约束力。

防回潮分两头：`tests/design-md-contract-sync.test.ts` 的「只许有一个出处」判据里这是**第 5 族**，带 `scope: "line"` —— 标记只在**同一枚 class 字符串**上全命中才算。这不是洁癖，是量出来的：这一族每一枚标记单独看都很常见，整文件口径实测误抓三处无关文件（`HistoryPanel` 的 `flex h-full` 在第 69 行、`justify-center` 在第 230 行；`ProjectGate` 命中的那颗 `text-ink-fainter` 其实是 `placeholder:` 前缀；`ShellTabContent`（原 `ShellTabs`）正是上面那张诊断卡），收到单行后严格同形正好 5 处、零误抓；反向样本三条同批在册。`empty-state.test.tsx` 的三条 panel 用例钉的是**另一半** —— 判据只会因为「标记只命中实现文件」而全绿，基元自己被改掉它也照绿，所以形状、图标弱化档（32 / 1.5 / `opacity-30` / `aria-hidden`）与「调用点覆写取胜」都要有用例执行。

### 屏级页头：`ui/page-header`（「一屏一个名字」的载体件）

**它是三件事的唯一出处**，此前这三件在 11 个屏上各拼一遍、还越拼越不一致（据那份文件头）：

1. 每屏唯一的 `h1` 走 `.u-title-page` 字阶档 + `font-title`（就是上面「字阶只有三档具名」那张表里的 `page` 档）；
2. 一行副说明走已定档的那一句 —— `.text-sm text-ink-muted`（规范 03 §3.10 末尾「新增一个屏时」写死的两个类）；
3. **右侧动作组不被压扁**：`shrink-0` 在动作组上、标题带 `min-w-0 truncate`（规范 03 §3.8.1 的兜底顺序：宽度不够先收标题，不把按钮挤成两行小字）。

`description` **不是「本屏叫什么」的补充说明**，而是「答案在别处拿不到的那句话」（时间口径 / 数据来源 / 能做什么）。写「管理你的模型」「这里可以查看历史记录」这类同义反复等于把标题再写长一遍 —— 此时**传 `undefined`**，不传就不渲染那一行，标题区立刻矮下来。这条是 ISSUE #1423 的真实形态（侧栏「队列」→ 页签「队列」→ 页头 `h1`「队列与运行」→ 副标题再解释一遍轮转，同一屏四个名字）。

**上面那一条只说「别写同义反复」，#1693 说的是「屏名与那句都可以不常驻」**：页签写着「队列」、屏内 `h1` 又写一遍「队列」，那一次出现是重复的 —— `title` 不传、屏名退成 `srTitle`（`sr-only`，视觉上那一行没了，读屏仍按标题跳转，所以**不是「没有标题」**）；那句「多久读一次、位次怎么排」不是每次进屏都要读的，写进 `help` 收成悬浮「说明」按钮（`ui/hint` 的唯一出口，句子进 `ui/tooltip` 的 `text-xs` 12px 档）。`description` / `help` **二选一**，同传时 `description` 赢（常驻优先）—— 同一句话在一屏里说两遍正是这条要治的病。判据是「读者需不需要再读一次屏名」：页签条常驻 ⇒ 不需要；工作区型屏没有页签条、顶栏也不一定显示屏名 ⇒ 那一次仍由可见 `h1` 给。两种形态各几屏**别抄数**，复算入口：

```bash
git grep -c "srTitle=" -- src/components | grep -v page-header        # 屏名退成 sr-only 的
git grep -l "<PageHeader" -- src/components src/app | grep -v test    # 全部落点
```

收成 `help` 之后那句说明落在 tooltip 的 **12px** 档（不是常驻那一行的 14px）—— 悬停读全，代价是那一档封顶 12px，所以「每次进屏都要读」的话仍然该写 `description`。

**「叫什么」与「长什么样」分两头守，别写重复**：

- 名字只有一个出处 = `NavItems.tsx` 那份注册表（`label` = 导航口径、`viewLabel` = 屏内页头口径、`pageHeaderTitle(view)` = 唯一出口），执行者 = `tests/page-name-single-source.test.ts`（在 `FIXED_STRUCTURAL_TESTS` 里）。它判的是「页头标题不许是裸字面量」「`viewLabel` 不许与 `label` 只差装饰性后缀」「全库不许再出现『`A` · `B`』连写两个屏名」；⚠️ 它的消费者面是**一份具名文件清单**，所以「新屏没走 `PageHeader`」这件事不归它管。
- 字阶档 = P83（`check-ui-primitives.cjs`），只管「屏级标题是不是 `.u-title-page`、有没有在 `h1` 上硬写字号」，**看不见形状**。
- 形状 = **P86**（同一个脚本里的硬闸，ISSUE #1668 之后落地）：锚「`.u-title-page` 的标题」与「`mt-1 text-sm` 的副说明」在 8 行窗口内**同现**，缺一不算 —— 三处刻意不迁的落点都只有前者没有后者，实测一处不误抓。**色类不进锚**（那个唯一手抄样本用 `text-muted-foreground`、基元用 `text-ink-muted`，写进锚会恰好漏掉样本、落在 0 上永远绿）。
- 档 = `tests/design-md-contract-sync.test.ts` 的**归零等式**（ISSUE #1751）：锚「`.u-title-page` 后 4 行内的**第一个** `<p>`」不许低于 `text-sm`，**不看间距档**。它补的正是 P86 的软肋 —— P86 要 `text-sm` 才起跳，**把档写低反而绕过它**：「模型契约 / 模型适配」两屏此前自绘页头、用 `h3` + `.u-title`(14px) + `p.text-xs`(12px)，连 `.u-title-page` 都没有，P83/P86 两条都看不见。该笔把两屏迁到 `PageHeader`（标题档 14→24、副说明档 12→14、层级 h3→h1 一次修齐），清单里补上这两屏（`page-name-single-source.test.ts` 的 `PAGE_HEADER_CONSUMERS`）。
- **页头因此不进 §Shapes 那张 `FAMILIES` 表**（不是漏网）：形状那一半已由 P86 按形态收口，再开一族就是同一件事两个执行者，而本仓的口径是「新增守卫前先查是否已有更强的一条」。

三处**刻意不迁**（照规范 16 §16.2.4.73 那张表；排除项不写进文档，下一轮就会被当漏网清掉）：

| 不迁的落点                                                                                               | 为什么                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工具条形态页头：`WorkshopHeader` / `FilmStudioTopBar` / `WorkflowLibraryHeader` / `WorkflowEditorTopbar` | 标题与工具栏同处一条横杆、四周带边框与内距，套 `justify-between` 的文档型结构只会让每处逐个覆写。**但它们里面那两个「第二套名字」照样删了**（工坊顶栏的「工坊 · 全链路项目管线」、成片顶栏的「· 视频成片工作室」）—— 不迁的是形状，不是名字口径 |
| 工作区型屏（`WorkspaceFrame` 那一族）                                                                    | 它们自己管内部滚动，页头形态由各自顶栏承担                                                                                                                                                                                                      |
| 页头即数据（`ProjectHomePage` / `ProjectOutputs` 用项目名当标题）                                        | 标题是数据不是屏名，但**字阶档与副说明这两件仍走 `PageHeader`**，只是屏名不进标题（它已经在页签上了）—— 这正是「一屏一名」的推论                                                                                                                |

`as` 因此留了 `"h1" | "h2" | "p"` 三档：标题是数据、或屏级 `h1` 在别处时，再写 `h1` 会与所在屏的屏级标题撞成两个（一屏一 `h1` 是读屏跳转的前提）。

### 基元的三条自身纪律（都在规范里，都在事故里）

1. **宽度是调用处的决定，基础件不预设 `w-full`**（03 §3.8.1.1）—— 但这条是**取向**，不是物理定律，前提要看件里怎么拼 `className`：裸拼接时 `w-full` 与 `w-auto` 同族、编译后按产序决胜，调用处写的**不保证赢**；而 `cn()` 合并时**调用处必赢**（合并阶段就把前一条删掉，实测 `cn("h-8 w-full min-w-0","w-auto")` → `h-8 min-w-0 w-auto`）。所以「预设宽度」是不是缺陷，取决于有没有第二条那条覆盖通路 —— `ui/input.tsx` 的 `w-full min-w-0` 因此是**判过的保留**，不是漏网（完整理由与「拆掉它等于换默认值」的代价见 §Components 输入行与 03 §3.8.1.1）。要「铺满」走显式开关（参考 `ui/select-menu.tsx` 的 `fullWidth`，缺省随内容宽）。同理「占满剩余宽」的 `flex-1` 要给**外层**。
2. **靠尺寸表达形态的基元必须自带非行内 `display`**（03 §3.8.1.0）。`width`/`height` 对 `display: inline` 不生效——`<span className="size-6 rounded-full">` 画出来是约 4×20px 的竖线。此前该组件所有落点都在 flex 容器里，尺寸才「碰巧」成立。
3. **基元里不写带变体的尺寸上限**（`sm:max-w-sm` 会排在所有无变体 utility 之后，调用处永远压不过它）。

---

## Do's and Don'ts

给下一批要改这个仓库的人（含 AI），按「会不会静默失效」排序。

**颜色**

- ✅ 语义色一律写**类名**：`bg-node-accent`、`text-ink-icon`、`border-primary/35`。
- ❌ **禁止 `bg-(--color-node-accent)` 这种「属性前缀 + 内联变量」**（03 §3.1.1）。它**编得出来**、`hover:` 也生效，所以不是编译错误，而是**越过语义层**：拿不到语义名、拿不到兄弟 token，而 tsc / eslint 以及 `theme:check` 里「数裸值」「比对 token 名」那两条判据全绿（那颗变量是定义过的、这一行又没有字面色值）。判据一句话——**能不能写成一个类名？能，就必须是类名**。执行者 = `scripts/gates/check-theme-colors.cjs`（`pnpm theme:check`，硬闸、存量 0）：只认 `-(` 紧邻 `--color-…)` 这一族；面是 `src/**` 的 `.ts` / `.tsx` 且只看代码行，所以本文讲它的那条散文不红（**正文不在面上**），而组件文件里写一句「原写法是这样」的说明注释也不红（**去注释在承重**，有用例钉）。
- ✅ 只有两类允许 `style={{ var(--color-…) }}`：① 值运行时才知道（连线 stroke、节点 accent、`boxShadow` 色相）；② 非 Tailwind 属性承载（React Flow `maskColor`、`Handle.borderColor`）。这两类**也要给随主题的 token**。
- ❌ 不要写 `var(--color-ink, #EDEDF2)` 这种带兜底的引用。它是**装饰性 indirection**：谎称随主题，把单一事实来源悄悄换成局部常量，而且下一个人补上声明时这行会**静默改变外观**。需要两态就新增一颗 token 并两态赋值。执行者 = `scripts/gates/check-theme-colors.cjs`（`pnpm theme:check`，硬闸、存量 0），形态与三条边界（只认色值字面量兜底；`var(--color-x, currentColor)` 是已判定放行的防御性写法；规定的取色出口 `useCssColorToken(整名, 兜底)` 形态不同、不抓）见规范 03 §3.6.1.1。
- ❌ **禁止拼 token 名**：`var(--color-aurora-${tone})`、`"--color-" + name`。Tailwind v4 会 tree-shake `@theme` 里没被**字面引用**的变量，拼出来的名字在源码里从没出现过 ⇒ 产物里当场失色、没有任何报错。JS 里按当前主题取色的规定写法是 `useCssColorToken("--color-node-mix-base", "#ffffff")`，**整名写全**。
- ❌ 不在源码里写 `violet-500` / `emerald-400` / `#rrggbb` 表达表面或文字语义（`pnpm theme:check` **硬闸**：豁免之外须为 0，无基线、无 `--update`；出口只有就地 token 化或按 03 §3.6.1 逐条登记豁免）。
- ✅ **扫描面是显式的两棵根，默认拒绝**（规范 03 §3.11）：`globals.css` 写的是 `@import "tailwindcss" source(none)` + `@source "../../src"` + `@source "../../.storybook"`。**改前**不写 `source()` 时 Tailwind 从项目根自动发现、只减掉 gitignored 的东西，于是规范正文与其生成物镜像、typedoc 的 HTML、`changelog.d/**` 的账本碎片、门禁与 codemod 脚本里的样本串、根 `CHANGELOG.md`、用例目录全都进产物 —— 实测同一份 CSS 只换扫描面：**自动全扫 2796 条选择器片段 / 382452 字节，两棵根 2558 条 / 349887 字节**，即 **238 条规则没有任何调用点**；反向为空（新根 − 旧根 = 0 条），这一步只做减法。真实产物也复核过：本轮 `next build` 出 4 份 CSS / 312121 字节 / 3621 条规则，探针点名的活类（`text-2xs` / `bg-card` / `rounded-node` / `z-canvas-ui` / `u-title-page`）全在，从前靠正文供给的死类（`text-[ 12px ]` 那族、`z-[99]`、`w-[360px]`、`min-h-[ 300px ]`、`duration-[0-9]`（那条是 grep 正则，逐字才读得对）、`h-[ 43px ]`）**一条都不在**。执行者 = `tests/tailwind-source-roots.test.ts`（名单逐条对得上、每根承重、判据自己的编译入口真的剥了生产根）。
  ⚠️ **`.storybook` 是根，不是顺手加的**：`.storybook/preview.tsx` 引的就是同一份 `globals.css`，而工作台外壳自己写了两枚任意值高度 —— 实测「只认 src」与「两棵根」的差集正好是这两条。摘掉这棵不会省出什么，只会让工作台的取景高度消失。
- ⚠️ **下面这套写作口径从「生产必须」降级为「纵深防御」，但没作废**：正文写全一枚 `prop-[值]` 现在已经进不了产物（因为正文不在根内）。留着它是因为**放宽根恰恰是本规格里最贵的动作**，而这条判据判的正是「假如放宽，代价是什么」。引擎层面的事实一个字没变：**只要方括号内侧不留空格，里面写什么都算一个候选名** —— 省略号、尖括号占位、字母都不例外；括号里塞零宽空格也挡不住（探针实测：`text-[ … ]` 这种内侧带空格的写法不进产物，把两个空格去掉就进）。该用的写法只有两种：**① 方括号内侧各留一个空格** —— `text-[ 22px ]`（本仓正文一律这么写，读者看到的仍是同一个类名）；**② 属性前缀与 `[` 之间放一个码 span 边界** —— `text-` 与 `[22px]` 分在两个 code span 里。
  ⚠️ **别用「看不见但能躲过扫描」的字符**（非断字连字符 U+2011、零宽空格放在 `]` 之后等）：它们确实不进产物，但也会躲过 `grep` —— 下一个改文档或改判据的人搜不到它，那等于把一条规则变成一次考古。
  **这条口径现在有机器执行者**：`tests/docs-candidate-hygiene.test.ts`。它不读文本、也不读现成产物，而是**拿引擎在两个钉死的扫描面上各编一遍**：一遍只把 `docs/**` + `tests/**` 当输入、一遍只把 `src/**` 当输入，两边的**候选名集合**做差 —— 只有正文/用例在供给、src 不供给的那些，逐条要么改写成内侧带空格的形状，要么进登记表（登记表在同一个文件里，每条必须写「为什么必须逐字」；条目若已经不被引擎解出来，反向判据把它判红 —— 那是「有豁免权、没有实物」的通道）。`changelog.d/**` **两侧都不在**：账本不参与对账，既不是豁免，也不用改写。两个入口都会先 `stripSourceDirectives` 把生产根剥掉，否则「钉成 docs 的那一遍」会连 src 一起扫，差集就在对一个混合面下结论。
  另有两条配套判据：① **占位形状单独立一条**（方括号里是省略号、单独的字母 N、汉字占位）—— 这类写法在 `src` 的注释里**仍然**会进产物（`src` 是根），而它同时出现在供给侧与消费侧，那个差集看不见它；② **承重前提当场问引擎**（在系统临时目录放一份合成正文，把扫描面钉到那个目录）：「写全一枚 → 生成一条规则」「内侧各留一个空格 → 不生成」「值里没有数字的占位 → 照样生成」三条都是跑出来的，不是从本段抄来的。
  实测耗时（同一台机器两次采样）：src 面 1.6–2.4s、docs+tests 面 4.0s、两棵生产根 1.8–3.5s、探针 0.2s；**自动全扫是 13.0–19.5s**（满载实测 70s 以上）—— 这既是判据钉扫描面而不放开它的原因，也是默认拒绝顺带把 CSS 编译从十秒级拉回两秒级的副作用。
  ⚠️ **还有一种「恰好不成形」的形状，但别依赖它**：候选名紧贴汉字时（例：正文把一枚高度类直接写在「倍数」两个字后面），引擎的取值器抽不出这枚候选，于是产物里确实没有它。本轮就因此删掉了一条登记表条目 —— 但这是**分隔符位置的副产品**，不是可读写的规则：挪一个空格、把它放进 code span、或换一处标点，它就重新成形。要「写了不生成」，用上面那两种写法，别用这一种赌位置。
  **扫描边界从来是实测划的**（放标记文件编译一次，看哪个进产物）：自动发现时代被扫到的是 `src/**`、`docs/**`、`changelog.d/**`、`tests/**`（`tests/**` 那一格是补测出来的 —— 一枚只在用例夹具里出现的字面字号，调用点清零之后产物里那条规则还在），而 gitignored 的 `.workbuddy/`、`.next/` 从来不进；**现在生产只认上面那两棵根**，其余目录一律不进。
  **量具的样本串不是账本**：下一条接受的是*碎片*里那些「写清楚当年收掉了哪些字面量」的账本（改写账本 = 伪造历史）。判据里的自验样本没有这个约束 —— 换一枚**调用点仍在用**的字面量、或把串拆开拼，信息代价为零，所以那种死规则该修。
  **两笔「已接受的代价」已经被默认拒绝退掉了**：#1480 / #1536 两份碎片为了描述当时收掉了哪些字面量而把被收的类名写全；本文讲「12px 只许用 `text-xs`」这条禁令时也必须点名被禁的写法。这两批从前都在产物里各留着一条谁都不用的规则 —— **现在不再进产物**（账本与正文都不在根内），所以：**账本照旧不改写**（硬规则 14 / §13.10.5），但**别再拿「几条 20 字节的死规则换账本可信度」当决策依据**，那笔交易已经不发生了。要核对调用点存量，一律按 `src` 数（本库所有相关判据都是这么实现的）。

**主题**

- ✅ 新增一个颜色：先在 `@theme` 加 `--color-*` 并**两态各取值**，再看 `ui/` 基元要不要别名转发。
- ❌ 别用 Tailwind 默认色板凑气氛（`bg-slate-800` / `from-yellow-500/20` / `text-zinc-400`）：颜色一律走语义 token。框架色板只在类型色 / 终端 ANSI 色里按文件登记使用，且计数只许降（`scripts/gates/check-design-slop.cjs`，规范 03 §3.16.1）。
- ❌ 别做渐变文字（`bg-clip-text` + `text-transparent`）：强调用字重 / 字号 / `text-brand`（同一判据，硬 0）。
- ❌ 别给 token 挑「深色下大概能看」的浅色兜底值（这一条现在有机器执行者，见上面「颜色」那节的兜底条与规范 03 §3.6.1.1）；别把相邻的两颗 token「顺手统一成一种写法」（`--color-canvas-grid-dot` 把 α 烤进 token，`--color-canvas-grid-line` 只给色相、α 留在调用处 `color-mix()`——因为前者强度是设计定死的、后者是**用户在画布设置里调的**，形态不同是有意的）。
- ❌ 浅色档不要用裸 `:root`（03 §3.6.3）。`:root` 与 `.dark` 特异性相同（0-1-0），**谁写在后面谁生效** ⇒ 裸 `:root` 的浅色档会在深色下恒定胜出。项目 token 用「浅色在 `@theme`、深色在 `.dark`」的源码顺序；别名只需转发一次、不按主题分叉。

**布局与交互**

- ✅ 一排控件防压扁三件套：`whitespace-nowrap` + `shrink-0` + `leading-none`。收窄顺序：收内边距 → 降一档字号（且必须在断点处回升）→ 整排 `flex-wrap` → 溢出滚动。**绝不压扁控件**。可缩容的兄弟块要有**贴着按钮组实测宽度的 min-width 下限**，否则永远等不到换行。
- ✅ 层级从刻度表挑档，不从 0 往上试。
- ✅ 间距从十档挡位里挑（03 §3.14）；组内 ≤ 组间的一半；内距只在容器上写一次。❌ 一次性像素（`p-[13px]` / `gap-[14px]` 这类）：写不出「它是什么角色的几何」就别留。
- ✅ 一屏只有一枚 `primary-solid` / `gradient`（03 §3.15）。❌ 列表条目里的动作做成实心按钮 —— 十行十枚紫按钮等于没有主次。
- ✅ 装饰层 `pointer-events-none` + `aria-hidden` + `fixed -z-10`。
- ✅ CSS 走静态文件。❌ 渲染路径上注入 `<style>`（`scripts/gates/check-inline-style.cjs` 硬闸，无按文件豁免——同一个形态本仓库犯过两次）。
- ✅ 图标统一 `lucide-react`；静态直接 import，动态/可序列化 key 走 `<Icon name>`（新增图标先在 `ui/icon.tsx` 的 `ICON_MAP` 登记）。

**分层**

- ❌ 视图层（`src/components/**`、`src/app/**` 除 `api/`）不得出现 `fetch(` / `vanillaApi.` / `api.x.y.useQuery`——逻辑进 `<feature>/hooks/`，网络层进 `src/lib/<domain>-client.ts`（规范 17，棘轮已在 pre-commit）。
- ✅ 改 `src/lib/**` 前先读规范 18；`lib` 不得 import 视图层。

**可访问性**

- ✅ 正文对比度 ≥ **4.5:1**，大字（≥18px 或 ≥14px bold）≥ **3:1**，**图形对象**（图标、状态点、网格线）≥ **3:1**（WCAG 1.4.11）。这些数字在本仓库是**真量出来的**，不是引用标准：`tests/sidebar-state-contrast.test.ts` 从编译产物量侧栏两档；`e2e/theme-token-consumers.spec.ts` 在真浏览器里量 seed 图标对它**实际所托表面**（`bg-node-accent`）的对比度。
- ✅ 状态色不只靠颜色传达，须配文字或图标。
- ✅ 每屏一个 `.u-title-page` 的 `h1`（读屏按标题跳转），副说明走 `.text-sm text-ink-muted`。

**界面评审**

- ✅ 改完一屏界面后跑 `pnpm design:audit` 并用 `--screen` 限定到那一屏复核读数（按屏读数 + 03 §3.16.2 第 7–11 条的评审项候选）；全仓体检直接跑 `pnpm design:audit`。执行者 = `scripts/gates/screen-audit.cjs`（ISSUE #6085），口径见 03 §3.16.4。**它只出候选、不判级** —— 候选要逐条读代码确认，判级与取舍仍归人（P0–P3 见 03 §3.16.3）。
- ✅ 要**实测值**时（命中区几像素、对比度几比几、焦点环看不看得见、文字截没截）跑渲染态那一层 `pnpm design:audit:render`，并用 `--screen` 限定到那一屏（ISSUE #6134）：它起真应用、在真浏览器里逐屏跑 axe 全规则、Tab 走一遍比焦点环、量真截断与页面横向溢出，并出明暗两态截图。执行者 = `scripts/devtools/screen-render.mjs`，不进门禁（按需召唤），读数与截图落本机 `log/design-audit/`。**它同样只出候选、不判级**。

---

## Responsive Behavior

- **桌面优先**：画布/编辑器类页面以 `lg:` 为主档（03 §3.8）。桌面壳最小窗口下的**变形**比溢出更常见，所以上面那套「防压扁三件套」比断点本身更重要。
- **移动优先**：公开落地页/文档页从 `sm:` 起步。
- 关键布局至少覆盖 `sm` / `md` / `lg` 三档。
- 所有 `absolute` 浮层（抽屉、popover、tooltip）需测试 **≤1280px** 视口下不溢出。
- 壳态几何（ISSUE #3807 + #4770 + #3824）：主窗口的标题行落在**内容列顶部**（`x=侧栏右缘`），侧栏与内容列都从视口 y=0 起 —— 首页贴顶；顶部页签栏已退役（ISSUE #4770），已打开页签改在侧栏「临时页签」组列出。**全应用窗口 chrome 样式契约**（ISSUE #3824）：`TitleBar`（主窗口）与 `WindowTitleBar`（整屏路由页：错误 / 404 / 登录 / 挂载加载态）共用一份 `WINDOW_CHROME_CLASS`——`h-title-bar` + `relative z-chrome` + `bg-sidebar/40` + `border-border` + `border-b` + `px-2` + `shrink-0` + `select-none`；两者的差别只在**几何覆盖范围**（`x=160` 起 vs 整窗 `x=0`），由「有没有侧栏」自然导出。整屏路由页在根节点打 `data-chrome-layout="full"` 表达这一布局形态，取代此前那个既当形态标签又当 CSS 让位前缀、语义含糊的 `data-shell`。`globals.css` 里 `[data-shell] [data-slot="sidebar-container"] { top: var(--spacing-title-bar); … }` 的让位规则与本单一起删除——它从来没被命中过：`Sidebar` 只在 `AppShell` 渲染，整屏页子树内没有它，Portal 类浮层默认落在 `document.body` 也不在该子树内；浏览器 / dev 形态两种壳都不画标题行。

---

## Conflicts and Open Decisions

### 冲突 1：圆角有两套定义，`@theme` 那套从来没生效 —— 已落地

- **原状**：`@theme` 写 `--radius-sm/md/lg/xl: 8/12/16/20px`，`@theme inline` 又用同名写 `calc(var(--radius) * 0.6 / 0.8 / — / 1.4)`。实测（把 `globals.css` 真编译一次，读产物里 `:root` 的声明）每个名字**只有 1 份声明**且是 calc 版本 ⇒ `@theme` 那四行是**死声明**，注释说 16px、渲染 12px。
- **为什么没人拦**：规范 03 §3.6.4 的 T2「`@theme inline` 不许重名」判据只匹配 `--color-` 前缀，圆角命名空间不在覆盖面内。形状和当年 `--color-muted` 被别名顶掉一模一样（浅色下拿到 `#f7f8fa` 表面而不是 `#6b6b76` 文字灰，tsc/eslint/主题扫描全绿），只是换了个命名空间所以判据看不见。
- **签字过程**（2026-10-03 签「认 8/12/16/20 为设计意图」→ 2026-10-04 改签「改乘数，不动机制」）：第一次签的做法是**让 `@theme` 的字面量生效**（删掉 `@theme inline` 那几行）。落地前 master 合进了「外观两档」，设置页那颗圆角档靠的正是 `@theme inline` 的派生 —— 删了派生，`--radius` 就变成死控件，`e2e/appearance-steps.spec.ts`（@critical，读 `getComputedStyle`）当场会红。所以机制反过来走：**保留派生，把系数改成让默认档正好落在设计意图那串整数上**。
- **落地**：基数 `--radius: 1rem`（16px）+ 系数 `0.5 / 0.75 / 1 / 1.25 / 1.5 / 1.75 / 2` ⇒ 默认档实测 **8 / 12 / 16 / 20 / 24 / 28 / 32px**，七档齐、相邻档统一 **+4px**；旧表在基数 12px 下相邻档差得不匀（sm→lg 差 2.4px、lg 之后差 4.8px）且全是小数（7.2 / 9.6 / 16.8 / 21.6…）。若只让 `@theme` 生效、后三档仍走 calc，会得到 `8/12/16/20` 接 `21.6/26.4/31.2` —— `xl → 2xl` 只差 1.6px、肉眼分不出档，那个接缝也一并消掉了。`@theme` 里那四行死字面量删除。设置页四档（12/16/20/24px）改基数，整条刻度等比缩放 —— 这是它原有的能力，这次没被拿走。
- **影响面**（本轮复量，去 story/test/snap，`src/**` 的 `.ts`/`.tsx`/`.css`）：Tailwind 半径类共 **785 处**跟着挪 —— `rounded-lg` **365**（12→16）、`rounded-md` **224**（9.6→12）、`rounded-xl` **108**（16.8→20）、`rounded-2xl` **73**（21.6→24）、`rounded-sm` **11**（7.2→8）、`rounded-3xl` / `rounded-4xl` 各 **2**（26.4→28 / 31.2→32）。另有直接吃基数的两处：`ui/input-group.tsx` 的 `calc(var(--radius) - 3px)`（9→13px）与 `ui/sonner.tsx` 的 `--border-radius`（12→16px）。
- **防回潮**：新增 T4 一组判据（`tests/theme-token-single-source.test.ts`），四条各管一件事 —— `@theme` 里不许再长出 `--radius-*`；七档必须由 `var(--radius)` 派生；基数 × 系数必须等于设计意图那串整数；设置页默认档的值必须等于基数（否则「没设置过」与「选了默认档」会渲染出两套圆角）。解系数的正则另配一条反向验证（喂一份「六档派生 + 一档字面 px」的源码，必须只解出六条），防的是判据自己空转。

### 冲突 2 → 已收口：规范 06 §6.7 的 reduced-motion 硬要求，实现里曾经是 0

- 规范：「所有 `transition` / `animation` 必须有 `prefers-reduced-motion` 降级」，唯一例外是 AutoAnimate。
- 实测：`src/`、`public/`、`.storybook/` 里 `prefers-reduced-motion` **0 次**；`src/**` 有 **125 行** `transition-*`（仅 13 行带显式时长），真·infinite 循环 **7 处 / 6 文件**，整屏级滑入只有 `ui/sheet.tsx:66` 一处。
- **已签字（2026-10-03，本轮）**：按**三档分治**收 —— infinite 循环与大位移补降级、112 行默认 150ms 的短程 hover 反馈明确豁免，并把 §6.7 那句「所有 `transition` / `animation`」收窄成这三档。§2.7 的 8 处 layout 动画**另开一笔**，不混修。
- **这不是文档笔误，是缺口**（这句是**立案时的原话**，留着是为了记「当时它被当成文档笔误」这个动作；两个出路后来**都做了**，别把它读成还敞着的选择题）：要么补一条 `@media (prefers-reduced-motion: reduce)` 全局降级（对 `infinite` 那两条尤其必要），要么把 §6.7 改成「按场景要求」并登记豁免。**别把规范留着当「已达成」**。
  ⇒ 实际落的是「补降级块 + 同步收窄条文」两件事一起做：`src/app/globals.css:1392` 起那块 `@media (prefers-reduced-motion: reduce)`（`grep -rn prefers-reduced-motion src public .storybook` 现在命中 **3 行**，其中 1 行是 `@media` 本体、2 行是它的说明注释），§6.7 收窄成三档，执行者 `tests/reduced-motion-tiers.test.ts`（在 pre-commit 的 C 组固定清单里）。复算入口见本文「取证方法」第 5 条——它此前还写着「缺口 / 0」，已按当前实测改掉。
- **决策人**：a11y owner。

### 待定 3 → 已签字：`--font-title` 的首选字体不随包分发，且**从来没在任何机器生效过**

`Sarasa Gothic SC` 既没有 `@font-face`、也不在 `next/font` 里（`layout.tsx` 只加载了 Geist）。⚠️ 本机复验把「开发机装了、装机才回退」这个直觉**否掉了**：`C:\Windows\Fonts`（563 个文件，可读）与用户级字体目录里**都没有 Sarasa** ⇒ 那 15 处 `font-title` 调用点一直渲染的是 Geist + 系统 CJK。

**已落地（同批）**：只嵌 **Bold 一档**（`public/fonts/SarasaGothicSC-Bold.woff2`）+ `@font-face`，`font-title` 的全部落点都是 700（`font-bold` 或 `.u-title-page`），没有 600 档在用，所以单档够用；许可 **SIL OFL 1.1**，全文随字体放在 `public/fonts/OFL-Sarasa-Gothic.txt`。文件走 **git-lfs**，接线两条：`.githooks/pre-push`（本仓库 `core.hooksPath=.githooks` 会整目录覆盖 `.git/hooks`，LFS 装在那里的钩子不会被调用）与 `scripts/install-git-hooks.mjs` 里的 `git lfs install --local --manual`（新克隆没有全局 `filter.lfs.*` ⇒ 规则落空、字体按原字节进历史）。执行者 = `tests/embedded-title-font.test.ts`（在 C 组固定清单里），它判四环是否都还接得上，并核 index 里确实是指针、指针 `size` 与工作树字节数一致。

> **载体：TTF 23,892,196 字节 → woff2 8,624,828 字节**（36.1%）。字形逐点无损（woff2 的 `glyf` 压缩是可逆的那一半），Chromium 里同一段中英混排文本两种载体各截一图，**逐字节相同**；反向对照也真跑过（故意改名后截图不同，回退栈的字面肉眼可辨）。代价只有一次：woff2 **解不回**原 TTF，重生成得从上游再转一次，所以仓库里不再保留那份 23 MB 源文件。`public/` 会被 `build-desktop` 整树内嵌进桌包 —— 这 15.3 MB 省的是**安装包**上的字节，不只是缓存。
>
> **同批补的一条**：`next.config.js` 的 `headers()` 给 `/fonts/:path*` 加了 `Cache-Control: public, max-age=31536000, immutable` —— Next 对 `/_next/static/**` 自带长缓存，`public/` 下**没有**，于是这 8.6 MB 此前每次进界面都重新协商一次。

> ⚠️ 订正我先前的一句话：**「换成系统 Noto」不是一条已验证的零成本路**。`NotoSansSC-VF.ttf` 确实在本机字体目录里，但我没有区分它是 Windows 自带还是后来装的——若它是后者的话，「改用 Noto」等于把「从来没生效」换成「装机大概率也没生效」。中文 Windows 必然自带的是微软雅黑，而它**本来就在**回退栈里。结论：**只有内嵌才真正保证观感**。

### 待定 4 → 已落地：`.btn-gradient` 三颗星改走品牌 token，并补出 `variant="gradient"`

原来 `globals.css` 里是三条字面量 `#7c3aed → #c026d3 → #ec4899`，注释写明是「扁平规范中的有意例外」。实测它的**两端与当时的 token 逐字同值**（`#7c3aed` = 那时的 `--color-primary-600`、`#ec4899` = `--color-accent-soft` 的浅档，后者至今未变），只有中间那颗没有对应 token。
**「当时」这一半要紧**：品牌紫深化那一刀把 `--color-primary-600` 改成 `#7a3fd0`，所以这条渐变的**起点像素变了** —— 而正因为这里收成了 `var()`，它是**跟着改的那一处**（改动前若还是字面量，这里就会悄悄留在旧紫上）。这是 token 化的既定收益，不是回归。

**签字口径 = token 化 + 出一支变体**，本轮已落地：新增 `--color-accent-deep: #c026d3`（**两态同值**，理由写在 `@theme` 那条注释里：品牌渐变不随主题换色相），`.btn-gradient` 三段全改成 `var()` 引用 ⇒ **改品牌色时渐变跟手**；`Button` 补 `variant="gradient"`（= `btn-gradient text-on-brand`，刻意不带 hover 底色类，否则 utilities 层会把 `.btn-gradient` 的 transition 整条洗掉），4 处 `<Button>` 调用点收进变体。

**一处要接受的观感变化**：终点 `--color-accent-soft` 自带深档 `#ff8ac4`，所以**暗色主题下的 CTA 渐变会比以前亮一档**（浅色主题逐字不变）。这是「跟着品牌 token 走」的直接后果，不是笔误。

`CanvasNodePrimitives.tsx` 里那处**不是 Button**（画布节点内的共享 class 常量），仍直接写 `btn-gradient` —— 定义只有一处这件事已经成立，那一档没有可套的变体。

---

## Known Gaps

- **光晕（halo）已收口成一族，规则是「色相走 `--color-glow-*`（四颗、两态）、强度由调用处 `color-mix` 定」**：#1514 第一次收的时候把这档定成了**单值浅彩**（`#34d399` / `#fb7185`），理由是「它们与基准色不是同一个颜色，别并回去」。那句话只对了一半 —— 把两个候选各压到真实背景上算对比（α=0.8；bar 底 = `--color-panel`，浅色 `#ffffff` / 深色 `#14141a`）：

  | 光晕色                          | 浅色档                 | 深色档             |
  | ------------------------------- | ---------------------- | ------------------ |
  | 基准 success / warning / danger | 2.53 / 2.51 / 4.11     | 4.07 / 4.09 / 2.78 |
  | 400 档浅彩                      | **1.71 / 1.51 / 2.23** | 6.47 / 7.37 / 4.74 |

> **上表读完之后的三条诊断**（它们是这张表的「为什么」，不是表行）：
>
> - ⇒ **单一取值在某一态必然偏弱**：浅彩压在白底上只有 1.5–2.2:1，光晕基本等于看不见，而被看见正是光晕唯一的作用。所以这四颗 token 必须两态，且浅色档**直接写成 `var(--color-…)`**（不是抄一份基准色的 hex —— 抄了就会和源头各自漂移），深色档才用 400 档浅彩。这也是对 #1514 那句「两态同值：原裸值本来没有 `.dark` 分叉」的订正：**把「旧代码只有一个值」当成「设计上不需要两个值」，是拿事故当设计**。
> - 顺带收掉的两处：同一栏里 `fpsDotColor` 三档原先是基准色 α=1（隔壁 devServer 那点已经是浅彩）—— 同尺寸、同语义的两个点两套配方，现在都是 80% 走同一族；`canvas/CanvasSettingsButton.tsx` 那颗品牌点与 4 处连线光晕的裸值（`rgba(167,139,250,0.7)` / `rgba(124,92,252,0.6)`）也并进这一族，连线直接用 `var(--color-primary)`（收口那一刻 `#7c5cfc` 逐字节就是那个值 ⇒ 零像素；品牌深化后这颗跟着 token 变成 `#8557de` —— **是「跟手」的证据，不是漂移**）。判据从「禁某两个裸值」升级成**按形状归零**：`shadow-[ 0_0_…rgba(…) ]` 与任何 `shadow-[ …#hex ]` 都判红，并用反向样本钉住两条边界 —— 投影必有偏移或扩散（`0_0_` 不判投影，投影走下面这条），同一档浅彩在别处是合法的角色色（`#34D399` 当类别色）。
> - **带偏移的投影里那批裸 `rgba()` 曾一度对两层判据都不存在**（`0_0_` 那条按形状不收它，而 `theme:check` 因为正则里的 `\b` 也收不到它 —— Tailwind 候选名用 `_` 代替空格，`px_rgba(` 前面是单词字符、当场匹配不到；口径见规范 03 §3.6.2 末段「认的是源码里写了字面色值」）。修好判据后那批 6 处逐处定性：**5 处入 token**（画布节点与模型卡 hover 引 `var(--color-shadow-strong)`、两枚生成按钮的投影与库卡选中内描边改 `color-mix(… var(--color-primary*))` ⇒ 品牌一改就跟手），**1 处登记为固定暗色豁免**（`ui/water-fill-progress` 百分比白字压着预览内容的那道 `drop-shadow`，与它同文件已登记的「极小面积叠层」同判据）。其余裸值的权威清单不在本文抄条数，由 `pnpm theme:check` 逐文件打印「处数 + 为什么可以留」。

- **故事面已经全覆盖，缺口挪到了单元层**（订正：本文件此前写「Storybook 覆盖 29/83、核心交互件里 input/dialog/select/card/… 无 story」—— 那组读数被 `331b38c2` → `b9cbd762` → `82480021` 三连补覆盖否掉了，`82480021` 那次就把理由表清成了 0 条）。现在 `node scripts/devtools/storybook-check.mjs` 报的是**覆盖率与它自己的基线同值、理由表 0 条**（缺 title 0 / 未接真组件 0 / 分组偏离 0）⇒ 「明暗两态长什么样」这一层契约在**每一个**组件上都可以在故事面被核验。**这里只留形状不留数字**：`x/y` 的分母随新增件变、故事份数随新增 story 变（上一批写下 89/89 与 122 份，同一轮落地后 3 小时就被 `ed881689` 推成 90/90 与 123 份），要读数就现跑那条命令 —— 有基线顶着的是「覆盖率 = 基线」这件事，不是某个具体数。
  剩下的洞不是「没 story」而是**没单测**。复算（列出还缺同名单测的组件）：
  ```bash
  git ls-files src/components/ui | grep '\.tsx$' | grep -v '\.stories\.\|\.test\.' | while read f; do
    [ -e "${f%.tsx}.test.tsx" ] || echo "$f"; done
  ```
  缺名里含 `card`、`input`、`switch`、`checkbox`、`dropdown-menu`、`context-menu`、`menubar`、`navigation-menu`、`popover` 这些交互件；`dialog` / `select` / `tabs` 已在 #1651 补上。**注意口径**：上面那条判的是「有没有**同名** `.test.tsx`」，而故事面判据按组件导出计数 —— 所以 `input` / `switch` / `checkbox` 虽然没有自己的 `.stories.tsx`，仍被算进覆盖率（它们的 story 挂在同族的别份里）。这类组件的行为契约（受控/非受控、焦点、键盘、开合）此前只有故事面能看见，而**故事面不比断言** —— 要补的是交互用例，不是再多加故事。
  那三份各自钉住的、**读源码看不出来**的几件：`dialog` —— 自绘关闭却不传 `showCloseButton={false}` 就是两枚 ✕ 重叠（内置那枚吃点击、间隙成死区），以及**本体并不渲染 Backdrop**（遮罩是要调用处显式铺的另一层，`DialogOverlay` 目前在仓里零消费点；同族的 `SheetContent` 恰恰自带 `<SheetOverlay />` —— 两件同族、行为不同）；`select` —— 层级必须给在 Positioner 上（默认 `z-popup isolate`，给在 Popup 上解决不了「画得出来收不到指针」），且 `SelectValue` 显示的是 **value 本身**而不是选项文案（要显示人话必须调用处映射，`ui/select-menu` 就是在做这件事）；`tabs` —— 键盘是 **manual activation**（方向键只移焦点、Enter 才换选中），且非活动面板**被卸载**（所以调用处不能把表单状态放在面板里）。四处做过变异复核（`alignItemWithTrigger` 默认改回 true、把 `sm:max-w-sm` 加回来、`showCloseButton` 默认改成 false、`tabs-trigger` 改名），每一处都让对应那条当场变红；其余几条（`SelectValue` 显示 value、manual activation、面板卸载、本体无 Backdrop）是**实测读回来的现状**，没有各自的变异 —— 它们证明的是「今天长这样」，不是「有人守着他不变」。
- **`.u-*` 扁平工具层全仓零消费者**（实测，量具自证：同一把 grep 在 `u-title` 上抓到 **53** 行、`u-title-page` **18** 行，所以那排 0 不是解析失效）：`u-card` / `u-card-hover` / `u-input` / `u-ghost` / `u-chip` / `u-surface` / `u-border` / `u-avatar` 各 **0** 处，只在 `globals.css` 的 `@layer components` 里有定义。三件后果要如实记下：① 上一版本文件把 `.u-input` 写成「与 `ui/input.tsx` 并存的第二种输入形态」——**错了**，实际输入框只有一种（`ui/input.tsx`：`bg-transparent` + `border-input` + `rounded-lg` + `px-2.5 py-1` + `h-8` + `text-base md:text-sm`）；② 「标题档」那节的论证依赖 `.u-title*` 在被用，那**一组确实有消费者**（按类名 token 精确计数：`u-title` **31** 处、`u-title-page` 18 处、`u-title-stage` 4 处），所以 §3.10 的判据不受影响。**两处数字之间差的是口径不是漏网**：上面那把 `\b` 界定的 grep 里连字符算词边界，所以 `u-title` 的 53 行把两枚兄弟名一起数了（31 + 18 + 4 = 53，逐 token 精确计数相加正好对上）⇒ 拿它当「`u-title` 单独的量」会虚高，拿逐 token 计数当「grep 跑出来的数」又对不上，两个都要写明。**这几枚数本身随新增屏漂移**，权威口径是本文「取证方法」第 8 条那段循环（跑一次就拿到当前的两个口径），别引用这里的 —— 这一族不变的是那条「逐 token 相加 = 宽松口径」的自证关系，它证明量具没坏，而不是证明某个数；③ §3.6.4 讲 T2 重名事故时举的证据是「`.u-chip` / `.u-ghost` 的小字在浅色下几乎看不见」——那两个类今天**不渲染**，该事故的另一半（`WorkflowNodeJsonPopover`）才是可见现场。**别把这几条类当活代码复用**：要用就照 `ui/` 基元的形状来，不要在视图里捡 `.u-*`。
- **屏级页头的「新屏手搓」这一格此前没有执行者，现已补上（ISSUE #1668 收尾）**：`ui/page-header` 与规范 16 §16.2.4.73 落了之后，真正在守的是 `tests/page-name-single-source.test.ts`，而它的消费者清单是一份**具名文件表**（现列 10 屏 —— ISSUE #1751 补进「模型适配 / 模式契约」那两屏）—— 它拦的是「这几屏别退回手抄」，**拦不住第 8 个新屏自己拼 `h1` + 副说明 + 动作组**；P83 只判字阶档是不是 `.u-title-page`，手抄照样能过。更要紧的一条对不上：规范 16 的判据表里占着 **P86** 这一行（视图层手搓屏级页头 → 用 `PageHeader`，并标注「不进硬闸」），而 `scripts/gates/check-ui-primitives.cjs` 里的编号**最大到 P85**、全 `scripts/` 对 `\bP86\b` 命中 **0** —— 表里那一行既不是硬闸也不是棘轮，是**占了编号的未实现**（与 §13.5.12 立的案同族）。**出路选了「真做成一条按形态取锚的判据」**：P86 落地为硬闸，锚 `.u-title-page` 与 `mt-1 text-sm` 副说明在 8 行窗口内**同现**（色类不进锚 —— 见下），引入时的唯一存量 `src/app/(main)/models/page.tsx` 同批迁到 `PageHeader` 后清零。选它的理由不是措辞偏好：那份具名清单**当时就已经漏了第 8 屏** —— `models/page.tsx` 手抄的 `h1` 写的是「模型库」而注册表里这一项叫「模型」，一屏两名（ISSUE #1423 的原始形态）、且「模型库」不在任何屏名集合里，所以 `page-name-single-source` 对它天然无感；形状这一半不收口，同一件事就会再发生一次。**两条口径记在这里**：① 色类不进锚 —— 那个样本的副说明色类是 `text-muted-foreground` 而基元里是 `text-ink-muted`，写进锚会恰好漏掉唯一的现成样本、落在 0 上永远绿；② 窗口按行不按整文件，否则一个屏里同时有页头与别的说明行时会误抓。判据的两半分工（名字口径 = 具名清单 + `pageHeaderTitle`；形状 = P86 全库形态锚）见规范 16 §16.2.4.73。
  **还有一处同款现场（ISSUE #1673，上面那一刀的收尾）**：`/workspace` 链路的
  `src/components/studio/ModelLibrary.tsx` 写着 `title="模型库"` —— 它**走了基元**，
  所以 P86（形态锚）放行；字面量又搬进了 prop，所以第 4 条（锚 `<h1 …>纯文本</h1>`）
  也看不见。两名并存（注册表「模型」/ 页头「模型库」）而无任何东西会红。
  本次把它接回 `pageHeaderTitle("models")`。**「prop 里的屏名字面量」这一类当前仍没有
  执行者** —— 要不要补一条按 prop 取锚的判据是另一条线的口径，本条只留现场与复算入口
  （见规范 16 §16.2.4.73 末段；还有一处同名不同源的 `ConsoleView` 也留在那里）。
- **圆角的自动化覆盖是「相对变化」而不是「绝对形状」**：读 `borderTopLeftRadius` 的断言有 **4 处**，全在 `e2e/appearance-steps.spec.ts`，判的是「改档之后它变了没 / 刷新后还在不在」—— **变了**这件事有覆盖。
  「变成什么形状」这一格**现在没有自动判据**：曾经那一层（5 份视觉 spec / 10 处
  `toHaveScreenshot` + 两档平台基线）已整档撤掉，理由见规范 11 §11.8（结论只在录过基线的那台
  机器上成立 + 平台名担保不了字体栈 + 每屏输入面要登记 + 每次过期都要人工定性，收益比不成立）。
  ⇒ 绝对形状**靠 review 看图**，别把它读成「有人管」—— 这是有意的空白。
  **2026-10-10 的现场也一并作废**：本文上一版记着「win32 档 10 张里 5 张红、逐张归因到
  旧 dev 实例 / 模型屏改动 / 固定 id 项目没隔离 / 日志面板未归因」—— 那是像素档存在时的账，
  现在整档不存在，那批读数不再可复算（`node scripts/pixel-run.mjs` 已经不是一条命令了）。
- **frontmatter 只能表达一态**，而本库的取值规则是两态。上面的 `colors` / `rounded` / `components` 全部取**浅色档**（因为 `@theme` 写的就是浅色），而**默认主题是 Dark**。任何人拿 frontmatter 当「应用现在的样子」会得出反的结论——两态对照请看 Colors 表。
- **`var(--radius-*)` 在产物里是半个幽灵**：`@theme inline` 的语义是「值内插进工具类，变量本身只在被 `var()` 引用到时才发」，实测真编译下 `:root` 里只有 `--radius-md` / `--radius-lg` 两颗（它们被 `.u-input` / `.u-card` 引用着才存活），`sm` / `xl` / `2xl` / `3xl` / `4xl` **声明数为 0**。现在没有代码去读它们，所以还不出事；但**一旦有人在 `style={{}}` 里写 `var(--radius-xl)`，拿到的是空值** —— 圆角要用就走类名（`rounded-xl`），要写 `var()` 就只能引基数 `var(--radius)`。
- **有一整片字号不走排版档**（三处来路：调用点的 arbitrary 字面量、`@theme` 之外的裸声明、markdown 渲染器拼的内联样式串）—— 它们**不跟设置页的字阶总闸**，这是已知边界而不是待修项；逐值与角色见 §Typography「内容尺寸：住在 `@theme` 之外的那一片」，那张词汇表有机器执行者。
- **`--shimmer-` 那条白名单不是「死豁免」，是「读错了文件」**（订正上一版的说法）：`tests/theme-token-single-source.test.ts:146` 登记着 `--shimmer-` 前缀，而它读的是 `src/app/globals.css` 的**源码文本**——那里确实没有 `--shimmer-*`。但**编译产物里有** `--shimmer-angle`（在 `src-tauri/static/.next/static/chunks/*.css` 里可见），来源钉在 `node_modules/shadcn/dist/tailwind.css:620` —— 即 `globals.css:3` 那句 `@import "shadcn/tailwind.css"` 带进来的。所以那条登记**有真实出处、不该按「死豁免 = 负债」删掉**；真正要记的是判据的口径边界：**它只核本文件里的裸声明，看不见依赖带进来的同名变量**。

---

## 取证方法（任何人可以复算）

本文件每个数字的来源。**不要用命名推断替代这些测量**——上面两条冲突都是「看起来对、实测反」的形态。

```bash
# 1. 圆角谁赢：复用仓库现成的编译路径，数 :root 里每个 --radius-* 的声明次数
#    （tests/helpers/theme-tokens.ts 的 compiledGlobalsCss() 已经把 globals.css
#     用 @tailwindcss/postcss 真编译一次；起一条一次性用例读它的产物即可）
#    实测：每个名字 **1 次**，值来自 @theme inline 的 calc；@theme 那 4 行不在产物里
#    2026-10-04 复算（基数改 1rem 之后）：:root 里 --radius=1rem，工具类编成
#    border-radius: calc(var(--radius) * 0.5 / 0.75 / — / 1.25 / 1.5 / 1.75 / 2)
#    ⇒ 默认档 8/12/16/20/24/28/32px；@theme 里那四行死字面量已删，T4 拦住它长回来

# 2. token 规模（当前 master 实测：@theme 93 / @theme inline 27 / .dark 77 / :root 49 / 唯一 --color-* 名 120）
#    ⚠️ 后两条的口径要先看清：globals.css 里有 **三个 `:root {`**（636 / 1015 / 1241）和
#    **三个 `.dark {`**（350 / 639 / 1045），而 awk 的 `/^X \{/,/^\}/` 区间**会重复起段**
#    ⇒ 下面这两条 awk 数的是**同名各段之和**，不是「第一个块」。
#    `:root` 那条数的是块内**全部 `--` 声明**（含非 --color 的那几枚），与 --color 口径不同。
#    这几个数随新增 token 单调漂移，别引用本文的值，要现跑。
awk '/^@theme \{/,/^\}/' src/app/globals.css | grep -cE "^\s+--color-[a-z0-9-]+:"
awk '/^\.dark \{/,/^\}/' src/app/globals.css | grep -cE "^\s+--color-[a-z0-9-]+:"

# 3. T2 的实际覆盖面（只比 --color-，所以圆角不在里面）
sed -n '167,192p' tests/theme-token-single-source.test.ts

# 4. 基元库是谁（Radix 命中应为 0）
grep -rn "@radix-ui" src | wc -l
grep -rln "@base-ui/react" src/components/ui | wc -l   # 35

# 5. reduced-motion：判「降级块在不在」，不是判「缺口在不在」（订正：这条曾经标成「缺口 / 0」）
grep -rn "prefers-reduced-motion" src public .storybook | wc -l   # 3（1 行 @media 本体 + 2 行说明注释）
grep -rn "transition-" src/components | wc -l                     # 122
#    ⇒ 三档分治那块在 `src/app/globals.css:1392` 起；执行者 = tests/reduced-motion-tiers.test.ts
#      （登记在 scripts/affected-tests/affected-tests.mjs 的固定清单里），所以这一格不再是「没有执行者」的账

# 6. 视图层写死色的权威结论（不是本文件的估计）
pnpm theme:check

# 7. oklch 落 sRGB：两颗 destructive 都超出 sRGB 色域，必须让浏览器自己算
#    （getComputedStyle 在较新 Chromium 里会把计算值原样序列化回 oklch()，读不到 rgb；
#     可行做法是 canvas 2d：fillStyle = oklch(...) → getImageData 取回真实字节）
# 8. 输入框只有一种形态：`.u-*` 扁平层的消费者计数（八枚 0 才是结论）
for c in u-input u-card u-card-hover u-ghost u-chip u-surface u-avatar u-border; do printf "%s " "$c"; grep -rn "\b$c\b" src --include=*.tsx --include=*.ts | wc -l; done
#    ↑ 先用量具自证：同法在 u-title 上给 52、u-title-page 给 19，所以那排 0 不是解析坏了
#      （`\b` 把连字符当词边界 ⇒ 52 里含三枚兄弟名，逐 token 精确计数是 28/19/4/1；
#       别在这条 grep 后面再 `grep -vc globals.css`——`--include` 已经把它挡在外面了）
# 9. transition 存量的正确数法（行数、并分开显式时长）
grep -rn "transition-" src --include=*.tsx --include=*.ts | grep -vc "\.stories\.\|\.test\.\|__snapshots__"   # 125
grep -rn "duration-[0-9]" src --include=*.tsx | grep -vc "\.stories\.\|\.test\."                              # 显式时长那一小撮
#    ⚠️ 别只 grep animate-spin / animate-pulse 就报 infinite 存量：四个命中里两个是注释
# 10. 标题字体到底有没有在任何机器生效过（本机两个目录都查，且要报出目录非空）
ls /c/Windows/Fonts | wc -l && ls /c/Windows/Fonts | grep -ci sarasa   # 563 / 0
ls "/c/Users/yuedu/AppData/Local/Microsoft/Windows/Fonts" | grep -ci sarasa
# 11. --shimmer- 的来源（判据读本文件源码，声明在依赖里）
grep -rn -- "--shimmer-angle:" node_modules/shadcn/dist/tailwind.css
```

**维护约定**：改了 `globals.css` 的 token、或改了 `docs/standards/03`/`06`/`16` 的样式判据，**同步改本文件**。本文件的正文与 frontmatter 若与 CSS 不一致，**以 CSS 为准**，并把它当一次回归来修——这正是它上面那些冲突能被发现的原因。

**这条约定有执行者**：`tests/design-md-contract-sync.test.ts`（在 pre-commit 的 C 组固定清单里）核两件事——本文件引用的每一颗裸 `--color-*` 在编译产物里有声明，以及上面那张语义角色表里所有单一 hex 的格子等于产物解析出的两态取值。它管不到的边界写在文件头：frontmatter 的压平值、并列多颗 token 的单元格、`oklch … ⇒ #hex` 那种形态都不做等值断言。
