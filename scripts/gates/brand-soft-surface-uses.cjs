#!/usr/bin/env node
// @ts-nocheck -- 品牌浅底用法的判据（供 .githooks/pre-commit 调用；口径见规范 03 §3.6.5）
/**
 * 品牌浅底（`bg-primary-soft` / `bg-accent-soft`）只能当**记号**，不能当**面**。
 *
 * ## 治的形态（ISSUE #5433）
 *
 * #5405 把深色档的结构性表面 token 收成中性灰之后，`ScriptGenerator` 的「生成剧本」
 * 卡与 `ExtractToolbar` 的「提取」卡**整块背景还是紫的** —— 它们用的是
 * `bg-primary-soft/30` + `border-primary-soft`，而 `bg-primary-soft` 不在
 * `tests/surface-neutrality.test.ts` 的 `SURFACE_TOKENS` 白名单里。于是
 * 「token 值中性」那一层全绿，用户却在深色下看见一整片品牌紫。
 *
 * 根因不是判据写错，而是**判据分层缺一层**：既有那一条判的是「表面 token 的**值**染没
 * 染回蓝紫」，没有一条判「**结构性表面**有没有把品牌语义色当**底**用」。前者绿
 * 推不出后者对 —— 这是实测漏过一次的地方，代价是用户二次反馈。
 *
 * ## 判据（两条，都必须过）
 *
 *   ① **alpha 顶格**：`bg-primary-soft/<数字>` 这类被调淡的品牌浅底一律阻断
 *      `dark` 与 `700`。理由不是审美：调 alpha 唯一的语义就是「要在它下面压一层
 *      别的底」，那正是「面」的用法；而顶格（不调 alpha）在仓里稳定对应「记号」——
 *      徽标 / chip / 胶片 / 图标托底（见 `docs/standards/03-样式与-tailwind.md` §3.6.5
 *      的口径与 #5405、#5426 两轮的实测）。
 *   ② **记号白名单**：顶格的 `bg-primary-soft` 只许出现在登记过的文件里。新文件要
 *      用它（多半是新的徽标 / chip），在 `MARK_FILES` 登记一行并说明它是什么记号 ——
 *      这一步是**判断**，不是格式。
 *
 * 判据刻意不按「整行长什么样」猜意图：`bg-primary-soft` 是"面"还是"记号"取决于它
 * 挂在多大的盒子上，而静态判据看不见盒子大小（走查时逐处读过一遍，结论写在 §3.6.5）。
 * 所以这里判的是**两条可判的形状**，把「是不是面」留给登记与走查。
 *
 * ## 扫描面
 *
 * 源码只认 `src/**`（`.ts` / `.tsx`），**先剥注释再匹配** —— 注释里正在讨论被禁的
 * 写法（就像本文件头这一段），拿原文匹配就是自打自相（同 `tests/helpers/strip-comments`）。
 * 用例与 stories 不在扫描面里：`*.test.ts(x)` 断言的正是这些类名，`*.stories.tsx`
 * 是设计页的展台、不进任何运行路径。
 *
 * ## 三态
 *
 * 命中 ⇒ 退 1（硬闸）；干净 ⇒ 退 0；`--staged` 档读不到暂存清单 ⇒ 退 2（判据没跑成，
 * 不冒充「未触及」）。`--report` 只出清单，供盘点用。
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  readForScan,
  skipUnlessStagedTouches,
  vanishedNote,
  walkForScan,
} = require("./gate-scan-read.cjs");
const { gateFail, gatePass, indentItems } = require("../ci/ci-log.mjs");

const ROOT = process.cwd();
const ARGS = new Set(process.argv.slice(2));
const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");
const TAG = "[brand-soft]";

/** 扫描面：源码两棵树里唯一会渲染出界面的那一棵。 */
const SCAN_ROOTS = [path.join(ROOT, "src")];
/** 用例与 stories 不在面内（理由见头注）。 */
const SKIP_FILE_RE = /\.(?:test|spec|stories)\.tsx?$/;
const SOURCE_FILE_RE = /\.tsx?$/;

/** 品牌浅底的两颗 token —— 只列**当底**的那一对，`text-primary-soft` / `border-primary-soft`
 *  是另一回事（前者是"深底上的浅字"，后者随 box 走，见 §3.6.5 的边界一段）。 */
const SOFT_BG_TOKENS = ["bg-primary-soft", "bg-accent-soft"];

/**
 * 判据①：`bg-primary-soft/30`、`hover:bg-accent-soft/40` 一律命中（调淡 = 当面用）。
 * 只看「token 紧跟一个 `/数字`」，变体前缀（`hover:` / `data-checked:`）不参与判定 ——
 * 那些前缀在本仓是选中态的写法，调不调 alpha 与「是不是面」无关。
 */
const ALPHA_USE_RE = new RegExp(
  String.raw`(?<![\w-])(?:${SOFT_BG_TOKENS.map((t) => t.replaceAll("-", String.raw`\-`)).join("|")})\/\d+(?![\w-])`,
  "g",
);

/**
 * 判据②：顶格使用只许出现在这些文件里。每一条都写明它是什么记号 ——
 * 「是不是记号」是判断（走查时逐处读过，结论见规范 §3.6.5 的分档表），
 * 判据只负责让**新增**的那一处必须有人做一次这个判断。
 */
const MARK_FILES = new Map(
  Object.entries({
    /* ── 设计系统基元：选中态 / 徽标 / chip 的配色只在基元里写一次 ── */
    "src/components/ui/select-chip.tsx": "单选 chip 选中态（aria-checked 档）",
    "src/components/ui/task-type-chip.tsx": "工作流类型 chip（image 档）",
    "src/components/ui/ui-kit-gallery-tokens.tsx": "设计页 token 展台",
    "src/components/ui/ui-kit-gallery-data.tsx": "设计页示例数据格",
    "src/components/studio/characters/character-status.ts": "角色状态徽标（generating 档）",
    "src/components/studio/project-canvas/WorkflowModelFilterChip.tsx": "模型筛选圆点（accent 档）",
    "src/components/studio/project-canvas/WorkflowModePickChip.tsx": "模式单选圆点",

    /* ── 选中项 / 当前项的底：一层行、面积小于行内文字块 ── */
    "src/app/(main)/settings/components/AppearanceSection.tsx": "设置页单选组选中态",
    "src/app/(main)/settings/components/LogCategorySection.tsx": "日志分类单选组选中态",
    "src/app/(main)/settings/components/SidebarTabSection.tsx": "侧栏页签单选组选中态",
    "src/components/settings/SettingsShell.tsx": "设置侧栏当前项",
    "src/components/studio/AppShell.tsx": "侧栏打开态胶片（图标托底）",
    "src/components/studio/ModelLibrary.tsx": "模型库当前项",
    "src/components/studio/assets/AssetFolderTree.tsx": "资产目录树选中行",
    "src/components/studio/characters/CharacterDetailModal.tsx": "立绘历史当前帧",
    "src/components/workshop/ModelTestTree.tsx": "模型树当前行",
    "src/components/workshop/ModelAdaptersView.tsx": "适配器列表当前项",
    "src/components/workshop/WorkshopAside.tsx": "工坊侧栏当前选择",
    "src/components/workshop/mode-contract/dialog/ModeContractModeNav.tsx": "模式导航当前项",

    /* ── 徽标 / 标签 / 角标：一行里的短文本 ── */
    "src/components/studio/assets/AssetCard.tsx": "素材归属角标",
    "src/components/studio/characters/CharacterCard.tsx": "原型 / 标签 chip",
    "src/components/studio/queue/QueueMonitorView.tsx": "队列提示 chip",
    "src/components/studio/workflow-editor/WorkflowEditorCanvasOverlays.tsx": "编辑态横条左侧记号",
    "src/components/workshop/AttributeMultiSelect.tsx": "多选题已选项 chip",
    "src/components/workshop/ExtractToolbar.tsx": "日志级别徽标",
    "src/components/workshop/IndexDot.tsx": "序号圆（等宽高短索引）",
    "src/components/workshop/ModelTestView.tsx": "空态图标托底",
    "src/components/workshop/CharacterDesigner.tsx": "AI 润色按钮的选中态底",
  }),
);

/** 顶格用法（去掉 `hover:` 一类的变体前缀后仍是裸 `bg-primary-soft`）。 */
const MARK_USE_RE = new RegExp(
  String.raw`(?<![\w-])${SOFT_BG_TOKENS.map((t) => t.replaceAll("-", String.raw`\-`)).join("|")}(?![\/\w-])`,
  "g",
);

/**
 * 剥注释（与 `tests/helpers/strip-comments.ts` 同口径的轻量版）：块注释整段去掉、
 * 整行 `//` 去掉，字符串原样保留。判据只需要「别把注释里的类名算成代码」。
 */
function stripComments(src) {
  const out = [];
  let inBlock = false;
  let quote = null;
  let blankBefore = true;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    const next = src[i + 1];
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false;
        i += 1;
      }
      continue;
    }
    if (quote !== null) {
      out.push(c);
      if (c === "\\") {
        i += 1;
        if (i < src.length) {
          out.push(src[i]);
        }
        continue;
      }
      if (c === quote) {
        quote = null;
      }
      if (c === "\n") {
        quote = null;
      }
      continue;
    }
    if (c === "/" && next === "*") {
      inBlock = true;
      i += 1;
      continue;
    }
    if (c === "/" && next === "/" && blankBefore) {
      while (i < src.length && src[i] !== "\n") {
        i += 1;
      }
      out.push("\n");
      blankBefore = true;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
    }
    out.push(c);
    blankBefore = c === "\n" || (blankBefore && (c === " " || c === "\t"));
  }
  return out.join("");
}

/** 相对仓库根的 POSIX 路径。 */
function relOf(abs) {
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

function collectFiles() {
  const files = [];
  for (const dir of SCAN_ROOTS) {
    if (!fs.existsSync(dir)) {
      continue;
    }
    for (const abs of walkForScan(dir, SOURCE_FILE_RE)) {
      if (SKIP_FILE_RE.test(abs)) {
        continue;
      }
      files.push(abs);
    }
  }
  return files;
}

function main() {
  if (STAGED) {
    skipUnlessStagedTouches({ roots: ["src"], tag: TAG, what: "源码扫描面" });
  }
  if (REPORT_ONLY) {
    console.log(`${TAG} --report：只出清单，不判失败。`);
  }

  const files = collectFiles();
  const items = [];
  let vanished = 0;
  let alphaHits = 0;

  for (const abs of files) {
    const raw = readForScan(abs);
    if (raw === null) {
      vanished += 1;
      continue;
    }
    const rel = relOf(abs);
    const code = stripComments(raw);
    const lines = code.split("\n");
    const registered = MARK_FILES.get(rel);

    lines.forEach((line, index) => {
      /* ① 调淡的品牌浅底：任何文件都不许。 */
      for (const hit of line.match(ALPHA_USE_RE) ?? []) {
        alphaHits += 1;
        items.push(`${rel}:${index + 1}  调淡的品牌浅底（当「面」用）→ ${hit}`);
      }
      /* ② 顶格的品牌浅底：只许出现在登记过的记号文件里。 */
      if (registered !== undefined) {
        return;
      }
      for (const hit of line.match(MARK_USE_RE) ?? []) {
        items.push(
          `${rel}:${index + 1}  未登记的品牌浅底记号 → ${hit}` +
            `（若确实是徽标 / chip / 图标托底，在 scripts/gates/brand-soft-surface-uses.cjs 的 MARK_FILES 登记）`,
        );
      }
    });
  }

  const tail = vanishedNote(vanished);
  if (items.length > 0) {
    if (REPORT_ONLY) {
      console.log(indentItems(items));
      return 0;
    }
    gateFail(TAG, items, {
      subject: "结构性表面误用品牌浅底",
      hint:
        "卡片 / 面板这类「面」走中性表面 token（bg-surface / bg-subtle / bg-card…）；" +
        "品牌色只当记号（徽标 / chip / 图标托底）。口径见 docs/standards/03-样式与-tailwind.md §3.6.5。",
    });
    return 1;
  }
  if (REPORT_ONLY) {
    console.log(`${TAG} 扫描 ${files.length} 个源文件：0 处误用（调淡 0 / 未登记记号 0）${tail}`);
    return 0;
  }
  gatePass(
    TAG,
    `扫描 ${files.length} 个源文件：品牌浅底没有当「面」用（调淡 0、未登记记号 0、登记 ${MARK_FILES.size} 个记号文件）${tail}`,
    { subject: "结构性表面误用品牌浅底" },
  );
  return 0;
}

process.exit(main());
