"use client";

// 剧本阶段「历史版本」页签：列出版本、与当前剧本并排对比（增删高亮）、
// 回退到选中版本，并在本次回退后提供「撤销回退」。数据与动作在 useScriptRevisions。
import { useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { Toggle } from "~/components/ui/toggle";
import { useToast } from "~/components/studio/panels/ToastProvider";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "~/components/studio/project-workspace/ProjectScope";
import {
  describeScriptRevision,
  diffScriptLines,
  type ScriptDiffCell,
  type ScriptRevisionView,
} from "~/lib/production/script-revision";
import { SCROLLBAR_VISIBLE_CLASSES } from "~/components/workshop/ScriptMarkdownEditor.parts";

import { useScriptRevisions } from "./hooks/use-script-revisions";

export type ScriptRevisionPanelProps = {
  currentMarkdown: string;
  onRestored: (markdown: string) => void;
};

const CELL_CLASS: Record<ScriptDiffCell["kind"], string> = {
  same: "text-ink-subtle",
  removed: "bg-danger/10 text-danger-strong",
  added: "bg-success/10 text-success-strong",
  empty: "bg-subtle/40",
};

function formatTimestamp(iso: string): string {
  return iso.length >= 16 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso;
}

function snapshotSummary(version: ScriptRevisionView): string {
  const parts: Array<string> = [];
  if (version.snapshot.review) {
    parts.push(`当时评审：${version.snapshot.review.pass ? "通过" : "未过"}`);
  } else {
    parts.push("当时未评审");
  }
  if (version.snapshot.humanVerdict) {
    parts.push(`人工裁决：${version.snapshot.humanVerdict.pass ? "通过" : "否决"}`);
  }
  return parts.join(" · ");
}

export const ScriptRevisionPanel = ({ currentMarkdown, onRestored }: ScriptRevisionPanelProps) => {
  const scopedProjectId = useScopedProjectId();
  const [fallbackProjectId] = useState<string>(() => getActiveId() ?? "");
  const projectId = scopedProjectId ?? fallbackProjectId;
  const controller = useScriptRevisions(projectId, onRestored);
  const [selectedId, setSelectedId] = useState("");
  const toast = useToast();
  const { versions } = controller;
  const selected = versions.find((item) => item.id === selectedId) ?? versions[0] ?? null;
  const [now] = useState(() => new Date());
  const rows = useMemo(
    () => (selected ? diffScriptLines(currentMarkdown, selected.markdown) : []),
    [currentMarkdown, selected],
  );
  const selectedCharCount = selected
    ? currentMarkdown.replaceAll(/\s+/g, "").length - selected.charCount
    : 0;

  const handleRestore = async (revisionId: string, isUndo = false) => {
    const result = await controller.restore(revisionId);
    if (!result) {
      return;
    }
    if (isUndo) {
      controller.clearUndo();
      toast.success("已撤销回退，剧本恢复到回退前的内容");
    } else if (result.undoRevisionId === null) {
      toast.info("该版本与当前剧本一致，无需回退");
    } else {
      toast.success("已回退到该版本；当前内容已留档，可点「撤销回退」恢复");
    }
  };

  if (controller.loading && versions.length === 0) {
    return <p className="text-ink-muted p-6 text-sm">正在加载剧本历史版本…</p>;
  }

  if (versions.length === 0) {
    return (
      <div className="text-ink-muted flex min-h-80 flex-1 flex-col items-center justify-center gap-2 p-6 text-sm">
        <p>还没有历史版本</p>
        <p className="text-2xs text-ink-muted">
          AI 改写或回退覆盖前会自动在这里留档（默认最多保留最近 30 版）。
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {controller.error !== "" && (
        <p className="border-danger/30 bg-danger/10 text-danger-strong mx-4 mt-3 rounded-lg border px-3 py-1.5 text-xs">
          {controller.error}
        </p>
      )}
      {controller.undoRevisionId !== null && (
        <div className="border-info/30 bg-info/10 text-ink mx-4 mt-3 flex items-center gap-3 rounded-lg border px-3 py-2 text-xs">
          <span>回退前的剧本已留档。</span>
          <Button
            className="px-2.5 py-1 text-xs"
            disabled={controller.restoringId !== null}
            onClick={() => {
              void handleRestore(controller.undoRevisionId ?? "", true);
            }}
            type="button"
            variant="ghost"
          >
            撤销回退
          </Button>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-[270px_minmax(0,1fr)]">
        <aside
          aria-label="历史版本列表"
          className={`${SCROLLBAR_VISIBLE_CLASSES} border-border min-h-0 overflow-y-auto border-r p-3`}
        >
          <p className="text-ink-muted mb-2 text-xs">
            共 {versions.length} 个版本（新的在前，最多保留最近 30 版）
          </p>
          <ul className="flex flex-col gap-2">
            {versions.map((version) => {
              const active = selected?.id === version.id;
              return (
                <li
                  className={`border-border rounded-xl border p-2.5 ${
                    active ? "border-info/50 bg-info/5" : "bg-surface"
                  }`}
                  key={version.id}
                >
                  <Toggle
                    className="flex h-auto w-full flex-col items-start justify-start gap-0 rounded-none px-0 py-0 text-left whitespace-normal hover:bg-transparent aria-pressed:bg-transparent"
                    onPressedChange={(pressed) => {
                      if (pressed) {
                        setSelectedId(version.id);
                      }
                    }}
                    pressed={active}
                  >
                    <span className="text-ink block text-xs font-medium">
                      {describeScriptRevision(version, now)}
                    </span>
                    <span className="text-ink-muted text-2xs mt-1 block">
                      {formatTimestamp(version.at)}
                    </span>
                    <span className="text-ink-muted text-2xs mt-1 block">
                      {snapshotSummary(version)}
                    </span>
                  </Toggle>
                  <Button
                    aria-label={`回退到 ${formatTimestamp(version.at)} 的版本`}
                    className="mt-2 w-full px-3 py-1 text-xs"
                    disabled={controller.restoringId !== null}
                    onClick={() => {
                      void handleRestore(version.id);
                    }}
                    type="button"
                    variant="ghost"
                  >
                    {controller.restoringId === version.id ? "正在回退…" : "回退到此版"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </aside>

        <section
          aria-label="版本对比"
          className={`${SCROLLBAR_VISIBLE_CLASSES} bg-bg/40 min-h-0 overflow-auto p-4`}
        >
          {selected && (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h4 className="u-title text-sm">当前剧本 vs 历史版本</h4>
                <span className="text-ink-muted bg-subtle text-2xs rounded-full px-2 py-0.5">
                  {formatTimestamp(selected.at)}
                </span>
                <span className="text-ink-muted text-2xs">
                  {selectedCharCount === 0
                    ? "字数无变化"
                    : selectedCharCount > 0
                      ? `当前多 ${selectedCharCount} 字`
                      : `当前少 ${Math.abs(selectedCharCount)} 字`}
                </span>
                <Button
                  className="ml-auto px-3 py-1 text-xs"
                  disabled={controller.restoringId !== null}
                  onClick={() => {
                    void handleRestore(selected.id);
                  }}
                  type="button"
                  variant="ghost"
                >
                  回退到选中版本
                </Button>
              </div>
              <div className="border-border overflow-hidden rounded-xl border text-xs leading-6">
                <div className="bg-subtle grid grid-cols-2 border-b">
                  <div className="text-ink-muted border-border border-r px-3 py-2 font-medium">
                    当前剧本
                  </div>
                  <div className="text-ink-muted px-3 py-2 font-medium">
                    历史版本（{describeScriptRevision(selected, now)}）
                  </div>
                </div>
                <div className="font-mono">
                  {rows.map((row, index) => (
                    <div
                      className="border-border/60 grid grid-cols-2 border-b last:border-b-0"
                      key={`${String(index)}-${row.left.text.slice(0, 16)}-${row.right.text.slice(0, 16)}`}
                    >
                      <div
                        className={`border-border border-r px-3 break-words whitespace-pre-wrap ${CELL_CLASS[row.left.kind]}`}
                      >
                        {row.left.text || "\u00a0"}
                      </div>
                      <div
                        className={`px-3 break-words whitespace-pre-wrap ${CELL_CLASS[row.right.kind]}`}
                      >
                        {row.right.text || "\u00a0"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
