"use client";

/* WorkflowLibraryIoPanel 的展示层子件：标题条、模式页签行、参数表单区与页脚提示。
 * 只接 props 渲染；草稿、落库与派生状态全部在 use-workflow-library-io-panel hook 里。 */
import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
import { defaultInputValues, type WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { RequiredSummary } from "~/components/studio/panels/RequiredSummary";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MultiModeSelect } from "~/components/ui/multi-mode-select";
import type { WorkflowIOSource } from "~/lib/workflow/workflow-io-effective";
import type { WorkflowLibraryIoReorderHandler } from "../hooks/use-workflow-library-io-panel";
import { modeLabel } from "../workflow-library-config";

/** 标题条：IO 预览标题、条目计数、来源徽标、说明与「恢复默认」。 */
export const WorkflowLibraryIoPanelHeader = ({
  ioSource,
  ioCount,
  hasModeOverrides,
  effectiveMode,
  onReset,
}: {
  effectiveMode: string | null;
  hasModeOverrides: boolean;
  ioCount: number;
  ioSource: WorkflowIOSource;
  onReset: () => void;
}) => {
  return (
    <div className="border-border-strong flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="bg-info size-2 shrink-0 rounded-full" />
        <span className="text-ink-bright truncate text-xs font-semibold">IO 预览</span>
        <span className="bg-subtle text-ink-soft text-3xs rounded-full px-1.5 py-px font-mono">
          {ioCount}
        </span>
        <Badge size="xs" tone={ioSource === "appMode" ? "primary" : "neutral"}>
          {ioSource === "appMode" ? "App Mode 配置" : "应用内配置"}
        </Badge>
        <span className="text-ink-faint text-2xs truncate">
          {ioSource === "appMode"
            ? "引脚以工作流 App Mode 为准；这里只调显示名 / 必填 / 默认值"
            : "在这里调整显隐 / 默认值 / 必填 / 显示名，改动即时保存"}
        </span>
      </div>
      {hasModeOverrides && (
        <Hint
          label={
            effectiveMode
              ? `恢复模式「${modeLabel(effectiveMode)}」的默认参数，并清除自定义显示名与排序`
              : "恢复默认参数，并清除自定义显示名与排序"
          }
        >
          <Button
            /* 与面板里其余小按钮同一刻度（24px）：`h-auto + py-0.5` 时这颗按
               11px 字撑出 18.5px，旁边 `/api` 徽标行里的 chip 一并变矮，整条
               标题行看着参差不齐。 */
            className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright text-2xs h-6 shrink-0 rounded-md px-1.5"
            onClick={onReset}
            size="xs"
            variant="outline"
          >
            恢复默认
          </Button>
        </Hint>
      )}
    </div>
  );
};

/** 模式页签行：左侧切模式，右侧「选择模式」下拉做增删模式的事务式编辑。 */
export const WorkflowLibraryIoPanelModes = ({
  modes,
  effectiveMode,
  defaultMode,
  onActiveModeChange,
  onModesChange,
}: {
  defaultMode: string;
  effectiveMode: string | null;
  modes: Array<string>;
  onActiveModeChange: (mode: string) => void;
  onModesChange: (modes: Array<string>, defaultMode: string) => void;
}) => {
  /* `h-6` 而不是 `py-1 + h-auto`：11px 正文字高 16.5px 时，`py-1` 撑出来的是
   *  24.5px 的**小数**高度，同一行里并排的几枚页签各自的文字高度细化值不同，
   *  取整方向就不同 —— 实测会出现「这枚 25px、那枚 24px」的 1px 错位。钉成整数
   *  刻度后，页签行与右侧「选择模式」下拉（`size="xs"` = 24px）同高。 */
  const tabClass = (active: boolean) =>
    `h-6 shrink-0 rounded-md border px-2 text-2xs transition-colors ${
      active
        ? "border-info/50 bg-info/15 text-info-strong"
        : "border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright"
    }`;
  return (
    /* 模式行：模式页签只负责「切到哪个模式就编哪个模式的覆盖层」。增删模式
     *  一律走右侧「选择模式」下拉：面板内不再给每个页签挂 × 删除按钮——它和
     *  下拉里的取消勾选是同一件事，两处入口会让用户拿不准哪个才作数；下拉本身
     *  就是带「保存」的事务式编辑，取消勾选即撤掉模式。 */
    <div className="border-border-strong flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
      {modes.map((code) => (
        <Hint key={code} label={code}>
          <Button
            className={tabClass(effectiveMode === code)}
            onClick={() => {
              onActiveModeChange(code);
            }}
            size="xs"
            variant="ghost"
          >
            {modeLabel(code)}
          </Button>
        </Hint>
      ))}
      <span className="ml-auto shrink-0">
        <MultiModeSelect
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
          defaultMode={defaultMode ?? modes[0] ?? ""}
          hideExtraBadge
          modes={modes}
          onChange={onModesChange}
        />
      </span>
    </div>
  );
};

/** 参数表单区：无 IO / 无模式时给出对应空态提示，否则渲染编辑态 DynamicWorkflowForm。 */
export const WorkflowLibraryIoPanelBody = ({
  ioSource,
  ioCount,
  modes,
  effectiveMode,
  previewIO,
  seedModes,
  onFormChange,
  onLabelChange,
  onReorder,
  onRequiredChange,
  onSeedModeChange,
  onVisibilityChange,
}: {
  effectiveMode: string | null;
  ioCount: number;
  ioSource: WorkflowIOSource;
  modes: Array<string>;
  onFormChange: (values: Record<string, unknown>) => void;
  onLabelChange: (key: string, label: string) => void;
  onReorder: WorkflowLibraryIoReorderHandler;
  onRequiredChange: (key: string, required: boolean) => void;
  onSeedModeChange: (key: string, seedMode: string) => void;
  onVisibilityChange: (key: string, visible: boolean) => void;
  previewIO: WorkflowIOMap;
  seedModes: Record<string, string>;
}) => {
  return (
    <div className="nodrag nopan text-ink-bright min-h-0 flex-1 overflow-y-auto px-3 py-3">
      {ioCount === 0 ? (
        <div className="border-border-strong bg-subtle text-ink-muted text-2xs rounded-lg border border-dashed px-3 py-4 text-center leading-relaxed">
          {ioSource === "appMode"
            ? "工作流里的 App Mode 选择没有匹配到当前图的节点 —— 请检查 App Mode 勾选，或「↻ 同步」源文件后再看。"
            : "这条工作流还没有暴露任何 IO —— 请在编辑器里勾选参数后再来这里调整。"}
        </div>
      ) : modes.length === 0 ? (
        /* 与编辑器 IO 面板同一句提示：没配模式如实说，出路是上方那枚「选择模式」——
         * 就地勾选后这里立即能用，不必去别处。 */
        <div className="border-warning/30 bg-warning/5 text-warning-strong/80 text-2xs rounded-lg border border-dashed px-3 py-4 text-center leading-relaxed">
          该工作流还没有配置模式 —— 请先在上方「模式」里勾选（文生图 / 图像编辑 /
          …），之后才能在这里配置参数。
        </div>
      ) : (
        <DynamicWorkflowForm
          compact
          emptyHint={null}
          io={previewIO}
          mode={effectiveMode}
          onChange={onFormChange}
          onLabelChange={onLabelChange}
          onReorder={ioSource === "inApp" ? onReorder : undefined}
          onRequiredChange={onRequiredChange}
          onSeedModeChange={onSeedModeChange}
          onVisibilityChange={ioSource === "inApp" ? onVisibilityChange : undefined}
          seedModes={seedModes}
          showHiddenInMode
          /* 同名参数（两行都叫 image）要靠来源节点名分辨：常驻显示，不只靠悬停。 */
          showNodeTitle
          showOutputs
          values={defaultInputValues(previewIO, effectiveMode)}
          visibilityMode={effectiveMode}
        />
      )}
    </div>
  );
};

/** 页脚：操作提示 + 必填汇总。 */
export const WorkflowLibraryIoPanelFooter = ({
  ioSource,
  previewIO,
  effectiveMode,
}: {
  effectiveMode: string | null;
  ioSource: WorkflowIOSource;
  previewIO: WorkflowIOMap;
}) => {
  return (
    <div className="border-border-strong text-ink-muted text-3xs shrink-0 border-t px-3 py-1.5">
      <span className="opacity-80">
        {ioSource === "appMode"
          ? "点击变量名称即可重命名；「必填 / 可选」切换是否在运行时强校验；引脚集合以 App Mode 为准。"
          : "点击变量名称即可重命名；👁 按当前模式保留可见性；「必填 / 可选」切换是否在运行时强校验。"}
      </span>
      <RequiredSummary io={previewIO} mode={effectiveMode} />
    </div>
  );
};
