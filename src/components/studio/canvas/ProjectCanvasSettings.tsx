"use client";
/**
 * 项目画布设置 —— **项目**画布（ProjectCanvas）右上角齿轮弹出的轻量右边缘抽屉。工作流编辑器
 * 已有自己的完整设置抽屉（网格 / 标尺 / minimap / 缩放，那是工作流画布的关切），故这里不重复；
 * 项目画布只需调试模式开关，状态经同一个 `useCanvasSettings()` store 共享（localStorage `v1`），两边即时互通。
 */
import { useState } from "react";
import { Settings, X } from "lucide-react";

import { useDebugMode } from "./hooks/use-canvas-settings";
import { useDebugStore } from "../debug/debug-store";
import { Hint } from "~/components/ui/hint";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { Button } from "~/components/ui/button";
import { Switch } from "~/components/ui/switch";
import { FieldLabel } from "~/components/ui/field";
import { ProjectFilmOutputSection } from "../project-canvas/ProjectFilmOutputSection";
import { ProjectWorkflowDefaultsSection } from "../project-canvas/ProjectWorkflowDefaultsSection";
import { useProjectFilmOutput } from "../project-canvas/hooks/use-project-film-output";
import { useProjectWorkflowDefaults } from "../project-canvas/hooks/use-project-workflow-defaults";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "../project-workspace/ProjectScope";

/* ── 开关（内联，镜像 CanvasSettingsPanel 的 ToggleRow 观感） ── */
const ToggleRow = ({
  label,
  hint,
  value,
  onChange,
  tooltip,
}: {
  hint?: string;
  label: string;
  onChange: (v: boolean) => void;
  tooltip?: string;
  value: boolean;
}) => {
  return (
    <Hint label={tooltip}>
      <FieldLabel className="border-border-strong bg-subtle hover:border-border-strong flex cursor-pointer items-center justify-between gap-3 rounded-md border px-3 py-2.5 transition-colors">
        <span className="flex min-w-0 flex-col">
          <span className="text-ink-bright text-xs font-medium">{label}</span>
          {hint !== undefined && hint !== "" && (
            <span className="text-ink-muted text-2xs mt-0.5">{hint}</span>
          )}
        </span>
        {/* 开关走 ui/switch（规范 16 §16.2.3）：此前这里自绘了一个
            「圆角底 + 绝对定位圆点」的开关，与 CanvasSettingsPanel 的另一份
            同形实现各自维护 —— 开关是**状态控件**，样式改动应当只发生在一处。 */}
        <Switch checked={value} className="shrink-0" onCheckedChange={onChange} />
      </FieldLabel>
    </Hint>
  );
};

/* ── Drawer ── */
export const ProjectSettingsDrawer = ({
  onClose,
  projectId: projectIdProp,
}: {
  onClose: () => void;
  projectId?: string | null;
}) => {
  /* 「渲染链路标签」开关走全局 debug-store（与工作流画布顶栏"调试"按钮、
   *  workflow-canvas ComfyNode 共用同一开关）；「日志面板」开关走
   *  useCanvasSettings.debugMode（与工作流画布设置抽屉共享）。 */
  const scopedProjectId = useScopedProjectId();
  const debugMode = useDebugStore((state) => state.debugMode);
  const toggleDebugMode = useDebugStore((state) => state.toggleDebugMode);
  const { debugMode: logPanelMode, setDebugMode: setLogPanelMode } = useDebugMode();
  const [fallbackProjectId] = useState<string | null>(() => getActiveId());
  const projectId =
    projectIdProp === undefined ? (scopedProjectId ?? fallbackProjectId) : projectIdProp;
  const filmOutput = useProjectFilmOutput(projectId);
  const workflowDefaults = useProjectWorkflowDefaults(projectId);

  /* 抽屉走 ui/sheet（规范 16 §16.2.3 P2）：Esc 关闭、点遮罩关闭、遮罩让出
     标题行此前是本文件手写的一份，`ui/sheet` 里还有一份同源实现。 */
  return (
    <Sheet
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <SheetContent
        aria-label="项目画布设置"
        className="bg-panel border-border-strong text-ink-bright w-85 gap-0 border-l sm:max-w-85"
        showCloseButton={false}
        side="right"
      >
        <SheetTitle className="sr-only">项目画布设置</SheetTitle>
        {/* Header */}
        <div className="border-border-strong flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Settings aria-hidden className="size-4" />
            <span className="text-ink-bright truncate text-xs font-semibold tracking-wide">
              项目画布设置
            </span>
          </div>
          <Button
            aria-label="关闭"
            className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright text-2xs rounded-md"
            onClick={onClose}
            size="icon-xs"
            variant="outline"
          >
            <X className="size-4" data-icon="inline-start" />
          </Button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <ProjectFilmOutputSection state={filmOutput} />
          <ProjectWorkflowDefaultsSection state={workflowDefaults} />
          <h3 className="text-ink-soft text-2xs px-1 font-semibold tracking-wider uppercase">
            调试
          </h3>
          <p className="text-ink-muted mb-3 px-1 text-xs leading-relaxed">
            「渲染链路标签」在节点卡片上叠加显示对应本项目代码模块的路径，点击可查看源码；
            「日志面板」在画布右上角显示执行日志入口按钮，点击以弹窗形式查看实时执行日志。两者相互独立。
          </p>
          <ToggleRow
            hint="节点卡片底部显示代码模块，点击查看源码"
            label="渲染链路标签"
            onChange={toggleDebugMode}
            tooltip="开启后每个节点卡片底部叠加显示渲染链路模块标签（如 workflow-node.tsx / CanvasNode.tsx），点击标签弹出对应源码"
            value={debugMode}
          />
          <div className="h-2" />
          <ToggleRow
            hint="弹窗形式查看执行日志 + file:line 调用位置"
            label="日志面板"
            onChange={setLogPanelMode}
            tooltip="开启后在画布右上角显示『执行日志』入口按钮，点击以弹窗形式查看实时执行日志，并在每条日志后标注调用代码位置（file:line）"
            value={logPanelMode}
          />
        </div>

        {/* Footer */}
        <div className="border-border-strong text-ink-muted text-2xs flex shrink-0 items-center justify-between gap-2 border-t px-4 py-3">
          <span>成片规格与默认工作流存项目；调试开关保存在本浏览器</span>
        </div>
      </SheetContent>
    </Sheet>
  );
};

/* ── 右上角齿轮按钮（位于居中工具栏右侧） ── */
export const ProjectSettingsButton = ({ onClick }: { onClick: () => void }) => {
  return (
    <Hint label="项目画布设置">
      <Button
        aria-label="项目画布设置"
        className="border-border-strong bg-panel text-ink-soft hover:text-ink-bright z-canvas-ui text-2xs pointer-events-auto absolute top-3 right-3 h-auto rounded-md px-2.5 py-1.5 font-medium tracking-tight shadow-lg select-none hover:border-white/25"
        data-testid="project-canvas-settings-button"
        onClick={onClick}
        variant="outline"
      >
        <Settings aria-hidden className="size-4" data-icon="inline-start" />
        设置
      </Button>
    </Hint>
  );
};
