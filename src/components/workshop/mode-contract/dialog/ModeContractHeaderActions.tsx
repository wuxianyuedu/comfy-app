"use client";

// ── 模式契约页头的全局操作区 ──────────────────────────────────────────
// 保存状态与「导出全部」属于整个面板，不挂在某个模式卡片里：
// 状态统一在页头播报（保存中 / 已保存 / 保存失败），全局导出带明确反馈。

import { useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { downloadJson } from "~/lib/browser-io";
import { defaultsDiffAgainst } from "~/lib/workshop/mode-contract-export";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

function saveStatusOf(controller: ModeContractEditorController): { text: string; tone: string } {
  if (controller.saveError !== null) {
    return { text: "保存失败", tone: "text-danger-strong" };
  }
  if (controller.saving || controller.dirty) {
    return { text: "保存中…", tone: "text-warning-strong" };
  }
  if (controller.saved) {
    return { text: "已保存", tone: "text-success-strong" };
  }
  return { text: "自动保存", tone: "text-ink-muted" };
}

export const ModeContractHeaderActions = ({
  controller,
}: {
  controller: ModeContractEditorController;
}) => {
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const saveStatus = saveStatusOf(controller);
  /* 其它模式的未写回变化只在全局提示里说一句，不混进当前模式的历史 / JSON 区块。 */
  const otherPending = useMemo(() => {
    const diff = defaultsDiffAgainst(controller.stored, controller.configured);
    const modes = [...diff.changed.map((c) => c.mode), ...diff.deleted];
    return modes.filter((mode) => mode !== controller.mode).length;
  }, [controller.configured, controller.mode, controller.stored]);

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {controller.mode !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-atomic="true"
            aria-live="polite"
            className={`text-2xs font-medium ${saveStatus.tone}`}
            role="status"
          >
            {saveStatus.text}
          </span>
          {controller.saveError !== null && (
            <span aria-live="assertive" className="text-danger-strong text-2xs" role="alert">
              自动保存失败：{controller.saveError}
            </span>
          )}
          {controller.saveError !== null && (
            <Button
              aria-label="重试保存"
              onClick={() => {
                void controller.save();
              }}
              size="xs"
              variant="outline"
            >
              重试保存
            </Button>
          )}
        </div>
      )}
      {otherPending > 0 && (
        <span className="text-ink-muted text-2xs">另有 {otherPending} 个模式有未写回改动</span>
      )}
      <Button
        onClick={() => {
          const ok = downloadJson(controller.stored, "mode-contracts.json");
          setExportStatus(
            ok
              ? `已导出全部 ${controller.stored.length} 个模式`
              : "导出未触发：当前环境不支持文件下载",
          );
        }}
        size="sm"
        variant="outline"
      >
        导出全部
      </Button>
      {exportStatus !== null && (
        <span aria-live="polite" className="text-ink-muted text-2xs" role="status">
          {exportStatus}
        </span>
      )}
    </div>
  );
};
