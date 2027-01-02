#!/usr/bin/env node
/**
 * 选中态用**框**，不用品牌色**当底**。
 *
 * ## 治的形态（ISSUE #5405 第三轮反馈 / #5454）
 *
 * 用户在 #5405 里第三次贴图：深色主题下工坊「剧本」这一段的选中行整块是品牌紫底，
 * 行内文字压在紫上读不清，口径是「选中态用紫色选中框就行了」。查下去这不是一处 ——
 * 选中态在仓里有 **两种** 写法，两种都把品牌色当成了**面**：
 *
 *   · `bg-primary/12`、`bg-primary/20` 这类「品牌原色 + alpha」当整块底
 *     （深色档压到近黑紫，文字对比度掉下来）；
 *   · `bg-primary-soft` 当选中底（浅色档 `#f2ecff` 把 11px 的 chip 文字压轻）。
 *
 * ## 判据
 *
 *   ① **选中档不许用品牌色当底**：一行里 `aria-selected:` / `aria-checked:` /
 *      `aria-pressed:` / `data-active:` / `data-pressed:` / `data-selected:` 任一前缀后面
 *      紧跟 `bg-primary…`（原色、`-soft`、`-500`…）即命中。选中态的品牌语义走
 *      「框 + 一档很淡的品牌调底」—— `--color-selection-edge` / `--color-selection-tone`
 *      （`src/app/globals.css` 的 `u-selection` 一类），本条不判它们，因为它们是**另一颗**
 *      token、不是 `--color-primary`。
 *   ② **未登记的品牌调底**：`bg-primary/N`（N ≤ 40）只许出现在 `TONE_ALLOW` 里登记过的文件。
 *      字母表本身不坏 —— 徽标、计数角标、类型 chip、拖放高亮都在用它。坏的是「它被当成
 *      一块区域 / 一行 / 一张卡的底」，而静态判据看不见盒子大小（与 §3.6.5 同一个边界）。
 *      所以这里判的是**新的一处必须有人做一次判断**：是记号（登记，写清是什么记号），
 *      还是面（改成 `bg-surface` / `bg-subtle` 那些中性表面 token）。
 *
 * ## 扫描面
 *
 * `src/**` 的 `.ts` / `.tsx`，**先剥注释再匹配**（注释里正在讨论这两种写法是常态），
 * 用例与 stories 不在内（它们断言的正是这些类名）。`bg-primary/N` 里 N > 40 的档
 * （`/50` 以上）是**实心**用法，不是「底」，不在本条面上。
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
const { stripComments } = require("../../tests/helpers/strip-comments.ts");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = process.cwd();
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");
const TAG = "[selection-tone]";

/** 扫描面：唯一会渲染出界面的那棵树。 */
const SCAN_ROOTS = [path.join(ROOT, "src")];
const SKIP_FILE_RE = /\.(?:test|spec|stories)\.tsx?$/;
const SOURCE_FILE_RE = /\.tsx?$/;

/** 判据①：选中态前缀 + 品牌色当底。 */
const SELECTED_STATE_RE =
  /(?:aria-selected|aria-checked|aria-pressed|data-active|data-pressed|data-selected):(?:[\w-]+:)*bg-primary(?:-[\w]+)?(?:\/\d+)?(?![\w-])/g;

/**
 * 判据②：`bg-primary/<N>`，N ≤ 40（实心档不在面上）。只取「底」的那一族 token：
 * `-soft` 是品牌浅底、裸 `primary` 是品牌原色、`-500/-600` 是实心档的中间值。
 * `border-*` / `ring-*` / `text-*` 不在这里 —— 描边与字色是另一件事（§3.6.5 的边界一段）。
 */
const BRAND_TONE_RE = /(?<![\w-])bg-primary(?:-(?:soft|500|600))?\/(?:[1-9]|[1-3]\d|40)(?![\w-])/g;

/**
 * ②的登记面：**存量**（不是「记号」）。这一条的引入（#5454）只治用户当轮点到的那几处
 * 选中态；全库其余 `bg-primary/N` 仍是面的写法，逐处判读不是这一轮的活（§13.10.9：一条
 * 诉求一张单）。存量按文件登记，**只减不增**：
 *
 *   · 新增一处 `bg-primary/N`（含新文件）当场红 —— 那时才有人做「这是记号还是面」的判断；
 *   · 把某文件里的用法全改掉之后，**同批删掉它这一行**（留着的行会在 `--stale` 盘点里报出来）。
 *
 * 「只减不增」的棘轮与 `check-ui-primitives` 那一族同形：登记面是欠账，不是许可。
 */
const TONE_ALLOW = new Set([
  "src/app/(main)/settings/components/AppUpdateSection.tsx",
  "src/app/(main)/settings/components/AppearanceSection.tsx",
  "src/app/(main)/settings/components/AppearanceSectionParts.tsx",
  "src/app/(main)/settings/components/ComfyuiSection.tsx",
  "src/app/(main)/settings/components/LlmRemoteSection.tsx",
  "src/app/(main)/settings/components/UsageTestDialog.tsx",
  "src/app/error.tsx",
  "src/app/global-error.tsx",
  "src/components/data-location/DataLocationBadge.tsx",
  "src/components/message-center/MessageCenterButton.tsx",
  "src/components/message-center/MessageCenterPanel.tsx",
  "src/components/studio/film/FilmStudioShotListPanel.tsx",
  "src/components/studio/canvas/ProjectOutputsMetadataSheet.tsx",
  "src/components/studio/VideoQueueModal.tsx",
  "src/components/studio/workflow/WorkflowImportPanel.tsx",
  "src/components/studio/assets/AddToAssetLibraryDialog.tsx",
  "src/components/studio/canvas/IOEditContext.tsx",
  "src/components/studio/film/film-studio-config.ts",
  "src/components/studio/history/HistoryTaskCardParts.tsx",
  "src/components/studio/logs/LaunchTimingsPanel.tsx",
  "src/components/studio/logs/TaskLogTimeline.tsx",
  "src/components/studio/logs/log-row-style.ts",
  "src/components/studio/project-canvas/CanvasNode/SelectedToolbar.tsx",
  "src/components/studio/project-canvas/ContentAssetMediaPreview.tsx",
  "src/components/studio/project-canvas/StepLogRow.tsx",
  "src/components/studio/project-home/ProjectHomeStatus.tsx",
  "src/components/studio/workflow-editor/WorkflowEditorCanvasOverlays.tsx",
  "src/components/studio/workflow-editor/WorkflowEditorTopbar.tsx",
  "src/components/studio/workflow-editor/WorkflowEditorTopBarControls.tsx",
  "src/components/studio/workflow-form/AspectMegapixelControl.tsx",
  "src/components/studio/workflow-form/DimensionControl.tsx",
  "src/components/studio/workflow-library/CustomNodesSettings/SettingsParts.tsx",
  "src/components/studio/workflow-library/ParamOwnerTag.tsx",
  "src/components/studio/workflow-library/WorkflowLibraryCanvasParts.tsx",
  "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModal.tsx",
  "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModalParts.tsx",
  "src/components/studio/workflow-library/sections/DetailHeader.tsx",
  "src/components/studio/workflow-library/sections/MetaEditor.tsx",
  "src/components/studio/workflow-library/sections/WorkflowNotesTab.tsx",
  "src/components/ui/badge.tsx",
  "src/components/ui/button.tsx",
  "src/components/ui/confirm-dialog.tsx",
  "src/components/ui/multi-mode-select.tsx",
  "src/components/ui/multi-select-menu.tsx",
  "src/components/ui/option-list-popover.tsx",
  "src/components/ui/select-chip.tsx",
  "src/components/ui/segment-popover.tsx",
  "src/components/ui/select-menu.tsx",
  "src/components/ui/select.tsx",
  "src/components/ui/ui-kit-gallery-data.tsx",
  "src/components/workshop/FinalComposerParts.tsx",
  "src/components/workshop/ModelTestInputRow.tsx",
  "src/components/workshop/ModelTestRequestDetail.tsx",
  "src/components/workshop/ReferenceImageField.tsx",
  "src/components/workshop/ReviewVerdictDialogButton.tsx",
  "src/components/workshop/ScriptMarkdownEditor.tsx",
  "src/components/workshop/StoryboardPlanner.parts.tsx",
  "src/components/workshop/StoryboardPlanner.tsx",
  "src/components/workshop/mode-contract/dialog/ContractInputCatalog.tsx",
]);

/** 相对仓库根的 POSIX 路径。 */
/** @param {string} abs */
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
  /** @type {string[]} */
  const items = [];
  let vanished = 0;

  for (const abs of files) {
    const raw = readForScan(abs);
    if (raw === null) {
      vanished += 1;
      continue;
    }
    const rel = relOf(abs);
    const code = stripComments(raw);
    const registered = TONE_ALLOW.has(rel);

    code.split("\n").forEach((line, index) => {
      for (const hit of line.match(SELECTED_STATE_RE) ?? []) {
        items.push(
          `${rel}:${index + 1}  选中态用品牌色当底 → ${hit}` +
            `（选中态用框：\`u-selection\` / \`u-selection-tone\`，见规范 03 §3.6.6）`,
        );
      }
      if (registered) {
        return;
      }
      for (const hit of line.match(BRAND_TONE_RE) ?? []) {
        items.push(
          `${rel}:${index + 1}  未登记的品牌调底 → ${hit}` +
            `（是记号就在 scripts/gates/selection-tone-uses.cjs 的 TONE_ALLOW 登记这一处；` +
            `是「面」就换中性表面 token：bg-surface / bg-subtle / bg-card）`,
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
      subject: "选中态误用品牌色当底",
      hint:
        "选中态 = 一圈品牌色框（--color-selection-edge）+ 很淡的品牌调底（--color-selection-tone），" +
        "行内文字回到中性 --color-ink。口径见 docs/standards/03-样式与-tailwind.md §3.6.6。",
    });
    return 1;
  }
  if (REPORT_ONLY) {
    console.log(
      `${TAG} 扫描 ${files.length} 个源文件：0 处选中态品牌底（存量登记 ${TONE_ALLOW.size} 个文件）${tail}`,
    );
    return 0;
  }
  gatePass(
    TAG,
    `扫描 ${files.length} 个源文件：选中态没有用品牌色当底（存量登记 ${TONE_ALLOW.size} 个文件）${tail}`,
    { subject: "选中态误用品牌色当底" },
  );
  return 0;
}

process.exit(main());
