#!/usr/bin/env node
// 不走 tsc 的类型检查，判据由各自的契约测试守着）
// 「哪些组件有故事」的台账（供 tests/storybook-component-coverage.test.ts 与
// 门禁 scripts/devtools/storybook-check.mjs 共用）。
//
// 为什么要它：`docs/guide-storybook.md` 的「它不做什么」写着「当前只有 3 个
// `ui/` 示例」—— 那是一个**会过期的事实**，而它过期时没有任何东西会红。
// F6 的「组件覆盖率」这一格此前就是这么挂着的：数字写在文档里，没人负责让它
// 变准。本模块把「事实」变成可枚举的：扫描 `*.stories.tsx`，算出**被一个 story
// 直接 import 的 `ui/` 组件**，再和下面这份理由表比。
//
// 理由表（`NO_STORY_REASON`）**不是赦免名单**：加一行就等于说清「为什么它现在
// 不该有 story」，且这个理由要能被读者复核。判据只认这一份，文档里的数字由它
// 派生，不再手写。
//
// 分母 = `ui/` 下「有可预览界面形态」的文件：**排除**测试 / 快照与被测 hook
// （`.test.ts(x)`、`.test.ts` 的兄弟 `.ts`）与 `use-*.ts` —— story 是「起工作台
// 看一眼」，hook 没有可看的东西，它的判据是单测。

import fs from "node:fs";
import path from "node:path";

/**
 * 分母之外的形态：**没有可预览的界面**，story 里只会多一行 `import`。
 *
 * 每一项都要能回答「那我怎么验它」，答案写在同一行里。
 */
export const NOT_A_UI_SURFACE = new Map([
  [
    ".test.ts(x) 与被测的 .ts 兄弟",
    "单测的执行者（`use-*.ts` 的判据在用例里，见规范 11 §11.7 的覆盖率门槛）",
  ],
  ["use-*.ts", "React hook：没有 DOM 形态，判据只能是用例（同上）"],
  [
    "纯口径模块（常量表 / 派生函数）",
    "没有可看的东西；加 story 等于把 import 抄一遍，见下面 NO_STORY_REASON",
  ],
]);

/** 理由表：落在分母内（有界面形态）但**当前没有** story 的文件 → 为什么可以先没有。
 *
 * **加一行之前先回答「没有 story 的代价是什么」**：若代价是「改了样子没人
 * 看得见」，它就该有 story（哪怕要用 Args 注入数据），不该进这张表。
 * 逐条写清代价与替代。
 *
 * ## 这张表现在是**空的**，而且空是这一批的成果
 *
 * 本批之前它有 5 条，逐条都是「它确实没有可看的形态」—— 而 5 条这一批都补上了
 * story，说明「加一行之前先回答代价」这道门槛是真的会被回头算账的：
 *
 * - `progress` 此前记「形态由 `progress-bar` 承载」——只对了一半，
 *   `ProgressLabel` / `ProgressValue` 两个 slot 在那边看不到；已补「组合形态」
 *   那一档；
 * - `sonner` 此前记「只有真出 toast 才画得出东西」——那正是**补法**
 *   （story 里真调 `toast()`），不是「不能有 story」；
 * - `error-boundary` 此前记「要靠一个会抛的兄弟组件」——那也正是补法
 *   （story 里配一个 `Boom`）；
 * - `dialog-overlay` / `dialog-width` 是**纯常量 / 派生函数模块**（无 DOM），
 *   按 `ui/media-drag-source` 的先例补齐：出口**算出来的字符串就是它的对外面**，
 *   把那张串摆在画布上、写清它为什么长这样，比「没有 story」更值。
 *
 * 表空之后，「判据在空转」这个信号落回**实测**那一侧 —— 分子分母都非空由
 * `uiCoverage` 现算、「每个 story 都真的 import 到了组件」由用例核。
 * `storybook-check.mjs` 因此改成「**表空 ⟺ 覆盖率满**」的双向不变式
 * （两边单独成立都不合法）。
 *
 * ## 为什么写成一个空的 `new Map()` 而不是 `new Map([])`
 *
 * 空数组字面量会把 `Map` 推成 `Map<any, any>`，于是用例里读 `reason.length`
 * 变成 `@typescript-eslint/no-unsafe-member-access`（判据自己的红会拦下所有
 * 人的提交 —— 本仓发生过）。`@type` 注解必须写在**这个导出**上：写在中间函数
 * 上 `checkJs` 认、但类型化 eslint 规则读的是导出符号本身的类型。
 *
 * 「表为空 ⟺ 覆盖率已满」是双向不变式（用例里钉着）：给表加条目的同一批，
 * ui/ 里必然有对应的未覆盖文件 —— 两边要同真同假，单边动就是违规。
 *
 * @type {Map<string, string>} 文件 → 理由
 */
export const NO_STORY_REASON = new Map([
  /* ── UI 控件总览页（/ui-kit，ISSUE #3525 / #4110 / #4125）的十二件 ──
   * 它们不是基元，是「把全部基元摆到一屏」的演示分组：这页本身就是活的
   * 展示载体（真实主题链路下渲染全部控件），再加 story 等于把页内每个
   * 演示格抄进工作台、还多出一条会漂的第二事实来源。
   * 「怎么验」：tests/ui-kit-gallery.test.tsx 钉分组齐全 / token 墙在页 /
   * 主题开关初值；颜色错档的观察面就是 /ui-kit 路由本身（命令面板可直达）。 */
  [
    "ui-kit-gallery.tsx",
    "UI 控件总览页本体（见上）：验收判据是冒烟用例与路由实测，story 会成为第二事实来源",
  ],
  [
    "ui-kit-gallery-parts.tsx",
    "总览页的演示脚手架（GallerySection / GalleryCell / GalleryGrid）：纯布局壳，由总览页用例覆盖",
  ],
  ["ui-kit-gallery-tokens.tsx", "总览页的 token 墙分组：数据驱动的色票清单，由总览页用例覆盖"],
  [
    "ui-kit-gallery-primitives.tsx",
    "总览页的基元 UI 速览分组（#4110）：核心基元各一态的紧凑清单，由总览页用例覆盖",
  ],
  ["ui-kit-gallery-actions.tsx", "总览页的按钮 / 徽标分组：只是基元调用清单，由总览页用例覆盖"],
  ["ui-kit-gallery-forms.tsx", "总览页的输入 / 选择分组：只是基元调用清单，由总览页用例覆盖"],
  ["ui-kit-gallery-overlays.tsx", "总览页的浮层 / 对话框分组：只是基元调用清单，由总览页用例覆盖"],
  ["ui-kit-gallery-navigation.tsx", "总览页的导航 / 布局分组：只是基元调用清单，由总览页用例覆盖"],
  ["ui-kit-gallery-status.tsx", "总览页的反馈 / 状态分组：只是基元调用清单，由总览页用例覆盖"],
  ["ui-kit-gallery-data.tsx", "总览页的数据展示分组：只是基元调用清单，由总览页用例覆盖"],
  [
    "ui-kit-gallery-nav.tsx",
    "总览页的左侧大类导航（#4125）：分区锚点清单的简单列表，由总览页用例覆盖",
  ],
  [
    "ui-kit-gallery-categories.ts",
    "总览页分区清单的常量表（#4125）：只有 id / 标题数据、无 UI 形态，由总览页用例覆盖",
  ],
  [
    "view-tab-active.tsx",
    "页签可见性的 Context Provider（#4598）：无 DOM 形态，判据在 use-interval.test.ts 与 ViewActions.test.tsx（同 use-*.ts「只测不看」的口径）",
  ],
  [
    "media-viewer-frame.tsx",
    "图片 / 视频查看器的**外壳**（弹窗 + 头部缩放工具 + 画布 + 底部提示）：单独 story 只能摆一个没有媒体的空壳，缩放 / 拖拽还要真实自然尺寸与指针交互才成立。行为判据由 image-viewer.test.tsx / video-viewer.test.tsx 覆盖（两者都走同一份外壳），视觉验收走两边的真实运行截图",
  ],
  [
    "trusted-html.tsx",
    "已消毒 HTML 的唯一注入点（#6444 清账批）：输出全靠调用方给的 html 字符串，story 只能摆一段假 HTML、看不出「消毒器接上了没有」；真正的判据是输入契约（markdownToHtml → DOMPurify）与三处调用点的渲染用例（WorkflowEditorNodes / ScriptMarkdownEditor / WorkshopStageBody）",
  ],
  /* ── 侧栏一族（#6471 从 `sidebar.tsx` 拆出的五份）──
   * `sidebar.stories.tsx` 一次把整族摆进工作台（Provider + 框架 + 分组 + 菜单都在
   * 那一份 story 里活起来），逐份再各写一条 story 只会把同一份摆法抄五遍，还多出四条
   * 会漂的第二事实来源。判据在 `sidebar-auto-collapse.test.tsx` 与 `ui/` 的
   * 组件覆盖率用例本身。 */
  [
    "sidebar-context.tsx",
    "侧栏的契约层（常量 / context / useSidebar）：无 DOM 形态，由 sidebar.stories.tsx 整族覆盖",
  ],
  [
    "sidebar-provider.tsx",
    "侧栏的开合态编排：story 由 sidebar.stories.tsx 整族覆盖（单独摆等于没有侧栏的空壳）",
  ],
  ["sidebar-frame.tsx", "侧栏本体与头尾四件：story 由 sidebar.stories.tsx 整族覆盖"],
  ["sidebar-group.tsx", "侧栏的分组与列表骨架：story 由 sidebar.stories.tsx 整族覆盖"],
  ["sidebar-menu.tsx", "侧栏的菜单件：story 由 sidebar.stories.tsx 整族覆盖"],
  [
    "video-viewer.tsx",
    "查看器要真实可播放的视频源才有东西看；`.storybook/assets/` 只生成静态图（见 `.storybook/data-sources.tsx` 的 media 值源），story 只能摆一个永远失败的壳。行为判据在 video-viewer.test.tsx，视觉验收走历史页真实视频产物的截图",
  ],
  [
    "json-viewer-parts.ts",
    "JsonViewer 的搜索 / 高亮纯 DOM 辅助与 props 类型（自 json-viewer.tsx 拆出的实现分片）：入口由 json-viewer.stories.tsx 渲染，行为判据在 json-viewer.test.tsx，单独 story 只会摆一份无界面的辅助函数",
  ],
  [
    "json-viewer-toolbar.tsx",
    "JsonViewer 的顶栏与搜索条（自 json-viewer.tsx 拆出的子组件）：入口由 json-viewer.stories.tsx 渲染，行为判据在 json-viewer.test.tsx，单独 story 会重复同一套数据与搜索交互",
  ],
]);

/**
 * 收集 `src/components/**` 下的故事文件。
 * @param {string} componentsRoot
 * @returns {string[]}
 */
export function collectStories(componentsRoot) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") {
          continue;
        }
        walk(full);
      } else if (entry.name.endsWith(".stories.tsx")) {
        out.push(full);
      }
    }
  };
  walk(componentsRoot);
  return out.sort();
}

/**
 * 故事文件 import 的 `ui/` 组件（`./badge` 或 `~/components/ui/badge`）。
 *
 * 为什么不直接按文件名配对：真正的契约是「这份 story 讲的是哪个组件」，而那件
 * 事只由 `import` 表达 —— `badge.stories.tsx` 讲 `./badge` 是命名约定，而
 * `simple-key-handler.stories.tsx` 讲的是 `simple-key-handler.ts`（无 JSX）。
 * 咬住 import 让两种形态共用一条判据，也顺带挡住「story 建了、却没 import 任何
 * 组件」这种空转 —— 那样它既不是「这个组件的 story」，也不该给它记一分。
 *
 * 两种说明符都认：同目录相对路径（`./x`）与仓库别名（`~/components/ui/x`）。
 * 别名写法是 `~` 前缀的约定（规范 §12.2），实际 story 用它更多；只认相对路径
 * 会让判据整体返回 0，而那正好是「判据在场、什么都没判」的静默失效。
 *
 * @param {string} storyFile
 * @param {string} source 已读入的源码
 * @param {string} repoRoot
 * @returns {string[]} 命中真实文件的绝对路径
 */
export function componentTargetsOf(storyFile, source, repoRoot) {
  /** @type {string[]} */
  const out = [];
  const dir = path.dirname(storyFile);
  const re = /from\s+"(?<specifier>[./~][^"]*)"/g;
  for (const match of source.matchAll(re)) {
    const spec = match.groups?.["specifier"] ?? "";
    const bases = spec.startsWith("~/")
      ? [path.join(repoRoot, "src", spec.slice(2))]
      : spec.startsWith("./") || spec.startsWith("../")
        ? [path.join(dir, spec)]
        : [];
    for (const base of bases) {
      for (const ext of ["", ".tsx", ".ts"]) {
        const cand = base + ext;
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
          out.push(cand);
          break;
        }
      }
    }
  }
  return out;
}

/** 分母内的文件：`ui/` 下、不是故事、不是 `.test.*` 系列、不是 `use-*.ts`。 */
/** @param {string} name */
function isUiSurface(name) {
  if (name.endsWith(".stories.tsx")) {
    return false;
  }
  if (name.includes(".test.")) {
    return false;
  }
  if (name.startsWith("use-") && name.endsWith(".ts")) {
    return false;
  }
  return true;
}

/**
 * 算一遍 `ui/` 的组件覆盖率。
 * @param {{componentsRoot: string, uiDir?: string}} input
 * @returns {{total: number, covered: string[], uncovered: string[], stories: number, unknownSkip: string[], staleSkip: string[]}}
 */
export function uiCoverage({ componentsRoot, uiDir }) {
  const ui = uiDir ?? path.join(componentsRoot, "ui");
  const stories = collectStories(componentsRoot);

  /** @type {Set<string>} */
  const covered = new Set();
  for (const story of stories) {
    for (const target of componentTargetsOf(
      story,
      fs.readFileSync(story, "utf8"),
      path.resolve(componentsRoot, "..", ".."),
    )) {
      if (path.dirname(target) === ui) {
        covered.add(path.basename(target));
      }
    }
  }

  const files = fs
    .readdirSync(ui, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .filter(isUiSurface)
    .sort();

  return {
    total: files.length,
    covered: files.filter((f) => covered.has(f)),
    uncovered: files.filter((f) => !covered.has(f)),
    stories: stories.length,
    // 理由表里指向**不存在的文件**的项 = 过期条目（文件改名 / 搬走了）。
    unknownSkip: [...NO_STORY_REASON.keys()].filter(
      (f) => !files.includes(f) && !fs.existsSync(path.join(ui, f)),
    ),
    // 理由表里的文件其实已经有 story = 该删条目（否则它会静默放行未来的回归）。
    staleSkip: [...NO_STORY_REASON.keys()].filter((f) => files.includes(f) && covered.has(f)),
  };
}
