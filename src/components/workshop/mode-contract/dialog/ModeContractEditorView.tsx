"use client";

// ── 「模式契约」编辑器：纯展示视图（规范 17 §17.2 第③层）。两个入口（工坊 / 工作流库）共用同一份表单；契约本身由
// `lib/workshop/model-mode-contract` 定义，展示分组与「已改」判据来自 `mode-contract-config`。
// ISSUE #1870：模式清单收成左侧树形页签（`ModeContractModeNav`，每类可折叠、默认展开），右栏 = 当前模式编辑区，两栏各自滚动。
// 三段口径说明收进可折叠的 `ui/disclosure`（默认收起）；选中态根因与修法见 `ui/select-chip.tsx` 文件头。

import { isModeContractCustomized } from "../mode-contract-config";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { PageHeader } from "~/components/ui/page-header";
import { SectionLabel } from "~/components/ui/section-label";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems";
import { SideNavShell } from "~/components/workshop/SideNavShell";
import { ModeContractHeaderActions } from "./ModeContractHeaderActions";
import { ModeContractModeNav } from "./ModeContractModeNav";
import { ModeContractDraftPanel } from "./ModeContractEditorViewParts-2";

export const ModeContractEditorView = ({
  controller,
  onRetryUsage,
  usage,
  usageError = null,
}: {
  controller: ModeContractEditorController;
  /** 重试读取使用量（失败档共用同一个重试出口）。 */
  onRetryUsage?: () => void;
  /** 各模式的使用量（第④层取数后传入；与影响面区块同一份数字，ISSUE #5755）。 */
  usage: ReadonlyMap<string, ModeUsage>;
  /** 使用量读数失败（#6096）：非 null 时那一行显示「读取失败」而非折算出的 0。 */
  usageError?: string | null;
}) => {
  const { mode, draft, stored } = controller;

  return (
    /* 两栏分屏：高度由外层 `WorkspaceFrame` 给，这里只是把它切成一左一右。
       `min-h-0` 让两栏都能在自己的滚动条里收缩（缺了它 flex 子项不会缩到内容以外）。 */
    <div className="flex h-full min-h-0 flex-col">
      {/* 页头走 `ui/page-header`（规范 03 §3.10 / 16 §16.2.4.73）。屏名已由页签给出，
          故按 ISSUE #1693 不传可见 `title`（退成 `sr-only`），契约口径说明挂成页眉
          右侧问号的悬浮「说明」（`viewHelp()`）。**不自绘关闭按钮**：「关」由页签承担。
          横向留白只在这一层（`px-4 sm:px-8`）；上内距收成 `pt-4 sm:pt-5`（ISSUE #1871：
          换 `WorkspaceFrame` 后外壳不再给内距，而页眉可见内容只有 sr-only 屏名）。 */}
      <div className="px-4 sm:px-8">
        <PageHeader
          actions={<ModeContractHeaderActions controller={controller} />}
          className="pt-4 pb-3 sm:pt-5"
          srTitle={pageHeaderTitle("mode-contract")}
        />
      </div>

      <div className="flex min-h-0 flex-1 gap-6 px-4 pb-5 sm:px-8">
        {/* 左栏：分类树（自己的滚动条，不推正文）。
            外壳与模型适配屏同一份 `SideNavShell`（#6108）。 */}
        <SideNavShell
          heading={
            /* 树的可见名（也是这一屏的稳定内容锚点）—— 不与 `aria-label` 重复，
                后者说的是「这个导航区块叫什么」，这里说的是「选什么」。 */
            <SectionLabel>选择要配置的模式</SectionLabel>
          }
          label="模式契约导航"
        >
          <ModeContractModeNav
            activeMode={mode}
            contracts={stored}
            failedModes={controller.failedModes}
            modeActions={{
              busy: controller.modeBusy,
              clearError: controller.clearModeError,
              error: controller.modeError,
              onCreate: controller.addMode,
              onDelete: controller.deleteMode,
            }}
            onBatchApply={(modes) => controller.applyToModes(modes)}
            onBatchReset={(modes) => controller.resetModes(modes)}
            onSelect={controller.selectMode}
            storedCustomized={(code) =>
              isModeContractCustomized(code, stored, controller.configured)
            }
            unsavedMode={controller.dirty ? mode : null}
            usage={usage}
          />
        </SideNavShell>

        {/* 右栏：当前模式的编辑区（自己的滚动条）。 */}
        <div className="custom-scrollbar mx-auto min-h-0 max-w-5xl min-w-0 flex-1 overflow-y-auto pb-6">
          {draft ? (
            <ModeContractDraftPanel
              controller={controller}
              draft={draft}
              key={draft.mode}
              onRetryUsage={onRetryUsage}
              usage={usage.get(draft.mode)}
              usageError={usageError}
            />
          ) : (
            <p className="text-ink-soft pt-2 text-sm">
              从左侧选一条模式，配置它对外有哪些统一输入。
            </p>
          )}
        </div>
      </div>

      {/* 修改即自动保存（#3949 需求 1）：草稿有改动就自动落本机覆盖，
          不再有「保存模式契约」按钮与切换确认弹窗。 */}
    </div>
  );
};
