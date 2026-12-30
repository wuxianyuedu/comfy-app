import {
  memo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { ChevronDown, Maximize2 } from "lucide-react";

import { Hint } from "~/components/ui/hint";
import { ViewableImage } from "~/components/ui/image-viewer";
import { ViewableVideo } from "~/components/ui/video-viewer";
import { ValidationErrorList } from "~/components/ui/validation-error-list";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { ProgressBar } from "~/components/ui/progress-bar";
import { TruncatedText } from "~/components/ui/truncated-text";
import { TimeAgo } from "~/components/ui/time-ago";
import { SpriteCardCover } from "~/components/studio/effects/SpriteSheetPreview";

import { isKeyIn } from "~/lib/keyboard";
import { isVideo } from "~/lib/media/media";
import { mediaPreviewUrl } from "~/lib/media/media-url";
import { clampPct } from "~/lib/progress";
import { isRetryableTaskStatus, isTerminalTaskStatus } from "~/lib/task-state";
import { cn } from "~/lib/utils";

import { HistoryTaskMetaRow } from "./HistoryTaskMetaRow";

import type { TaskItem } from "./history-types";
import { activityAtOf, modelLabelOf, modeLabelOf, taskDurationTextOf } from "./history-list-derive";
import { outputUnitOf, QUEUED_STATUS_STYLE, STATUS_STYLE, type StatusStyle } from "./history-utils";
import { HistoryTaskActionBar, type HistoryTaskCardProps } from "./HistoryTaskCardParts";

/** 失败卡的错误警示条：折叠态只留单行（truncate），「展开」开关与错误同一行放在行尾；
 *  点「展开」看完整错误 + 修复建议 + 结构化校验清单。完整文案始终在 DOM 里。 */
const CardErrorBar = ({
  message,
  suggestion,
  validationErrors,
}: {
  message: string;
  /** 失败原因 → 可行动建议（`建议：…`），无建议时为 null。 */
  suggestion: string | null;
  validationErrors: TaskItem["validationErrors"];
}) => {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="bg-destructive/10 flex items-center gap-2 px-4 py-2" role="alert">
      <span aria-hidden className="bg-destructive size-1.5 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <p
          className={`text-destructive text-xs leading-relaxed break-words ${
            expanded ? "" : "truncate"
          }`}
        >
          <span className="font-semibold">错误：</span>
          {message}
        </p>
        {expanded && suggestion !== null && (
          <p className="text-warning-strong/90 text-2xs mt-1 leading-relaxed">{suggestion}</p>
        )}
        {expanded && validationErrors && validationErrors.length > 0 && (
          <div className="border-destructive/20 mt-1.5 rounded border px-2 py-1.5">
            <div className="text-destructive text-3xs mb-1 font-semibold">
              节点配置校验（{validationErrors.length} 项）
            </div>
            <ValidationErrorList className="text-destructive/90" errors={validationErrors} />
          </div>
        )}
      </div>
      {/* 展开 / 收起用图标表达，只动 transform；可达名走 aria-label，状态走 aria-expanded。 */}
      <Button
        aria-expanded={expanded}
        aria-label={expanded ? "收起错误详情" : "展开错误详情"}
        className="text-destructive/80 hover:bg-destructive/10 hover:text-destructive shrink-0 rounded-md"
        onClick={() => {
          setExpanded((prev) => !prev);
        }}
        size="icon-xs"
        variant="ghost"
      >
        <ChevronDown
          aria-hidden
          className={cn("size-3.5 transition-transform duration-200", expanded && "rotate-180")}
          data-icon="inline-start"
        />
      </Button>
    </div>
  );
};

/** 首行：进度 + 可见状态文字 + 模式 / 模型 + 耗时 / 相对时间。 */
const HistoryTaskCardHeader = ({
  progress,
  st,
  task,
}: {
  progress: number;
  st: StatusStyle;
  task: TaskItem;
}) => (
  <div className="flex items-center gap-2 whitespace-nowrap">
    {st.showProgress && (
      <span className="text-primary-strong text-3xs shrink-0 tabular-nums">
        {clampPct(progress)}%
      </span>
    )}
    {/* 状态文字可见、不依赖颜色；左缘色条与它同出 history-utils 的状态样式表。 */}
    <span className={`${st.textCls} text-3xs shrink-0 font-medium`} data-slot="history-task-status">
      {st.label}
    </span>
    <span className="bg-subtle text-ink-muted text-2xs shrink-0 rounded-full px-2 py-0.5">
      {modeLabelOf(task.type)}
    </span>
    <TruncatedText className="text-ink-strong min-w-0 truncate text-xs font-medium">
      {modelLabelOf(task)}
    </TruncatedText>
    <span className="text-ink-fainter ml-auto flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
      {taskDurationTextOf(task) !== null && (
        <Hint label="生成耗时（领取 → 终态；旧任务无领取时刻时含排队时间）">
          <span className="text-ink-muted text-2xs">耗时 {taskDurationTextOf(task)}</span>
        </Hint>
      )}
      {/* 水合安全口径：挂载前渲染稳定占位，挂载后再算相对时间。 */}
      <TimeAgo fallback="刚刚" value={activityAtOf(task)} />
    </span>
  </div>
);

/** 封面缩略图：失败项红描边、多产物角标、进度条与批量选择框。 */
const HistoryTaskCardCover = ({
  failed,
  onToggleSelected,
  progress,
  selected,
  st,
  task,
}: {
  failed: boolean;
  onToggleSelected: (id: string) => void;
  progress: number;
  selected: boolean;
  st: StatusStyle;
  task: TaskItem;
}) => {
  const outputCount = task.outputCount ?? 0;
  const outputUnit = outputUnitOf(task);
  return (
    <div
      className={`bg-panel-deep relative size-24 shrink-0 overflow-hidden rounded-xl ${
        failed ? "ring-destructive/50 ring-1" : ""
      }`}
    >
      {task.cover !== null && task.cover !== "" ? (
        isVideo(task.cover) ? (
          <ViewableVideo
            alt="任务产物"
            autoPlay={false}
            className="h-full w-full object-cover"
            label="任务产物"
            loop={false}
            src={task.cover}
          />
        ) : (
          <SpriteCardCover alt="任务产物" label="任务产物" params={task.params} src={task.cover} />
        )
      ) : (
        <span className="text-ink-fainter flex size-full items-center justify-center text-xs">
          {failed ? "失败" : "无图"}
        </span>
      )}
      {outputCount > 1 && (
        <span
          aria-label={`共 ${outputCount} 个产物`}
          className="bg-canvas-deep/85 text-ink-bright text-2xs pointer-events-none absolute top-1 right-1 rounded-full px-1.5 py-0.5 tabular-nums"
        >
          {outputCount} {outputUnit}
        </span>
      )}
      {st.showProgress && (
        <ProgressBar
          className="absolute inset-x-0 bottom-0"
          fillClassName="u-gradient-brand rounded-none duration-1000 ease-linear"
          showValue={false}
          trackClassName="bg-canvas-deep h-1 rounded-none"
          value={progress}
        />
      )}
      {task.status === "QUEUED" && (
        <div className="border-info/40 pointer-events-none absolute inset-0 rounded-xl border border-dashed" />
      )}
      <Checkbox
        aria-label={`选择任务 ${task.workflowName}`}
        checked={selected}
        className="bg-canvas-deep/85 z-base absolute top-2 left-2"
        onCheckedChange={() => {
          onToggleSelected(task.id);
        }}
      />
    </div>
  );
};

/** 参考图 + 提示词定高滚动框 + 全文弹窗。 */
const HistoryTaskCardPrompt = ({ task }: { task: TaskItem }) => {
  const [promptOpen, setPromptOpen] = useState(false);
  const referenceImages = task.referenceImages ?? [];
  return (
    <>
      {referenceImages.length > 0 && (
        <div aria-label="参考图" className="flex min-w-0 items-center gap-1.5">
          {referenceImages.slice(0, 3).map((name) => (
            <span
              className="border-border-subtle bg-panel-deep size-10 shrink-0 overflow-hidden rounded-md border"
              key={name}
            >
              <ViewableImage
                alt={`参考图 ${name}`}
                className="h-full w-full object-cover"
                label={`参考图 ${name}`}
                src={mediaPreviewUrl(name)}
              />
            </span>
          ))}
          {referenceImages.length > 3 && (
            <span className="text-ink-fainter text-3xs shrink-0">
              +{referenceImages.length - 3}
            </span>
          )}
        </div>
      )}
      {/* 非交互滚动区也要进 Tab 序（WCAG 2.1.1）：axe 的
          scrollable-region-focusable 要求可滚动内容可键盘访问。 */}
      {/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- 滚动区必须可聚焦，键盘才能读取被裁掉的提示词 */}
      <div className="bg-canvas border-border-subtle relative h-16 min-w-0 rounded-lg border">
        <p
          className="custom-scrollbar text-ink-strong focus-visible:ring-primary/50 h-full overflow-y-auto rounded-lg px-3 py-2 pr-8 text-xs leading-relaxed break-words whitespace-pre-wrap focus-visible:ring-2 focus-visible:outline-none"
          tabIndex={0}
        >
          {task.prompt || "（无提示词）"}
        </p>
        {/* oxlint-enable jsx-a11y/no-noninteractive-tabindex */}
        <Button
          aria-label="展开查看完整提示词"
          className="border-border bg-surface text-ink-faint hover:text-ink-strong absolute top-1 right-1 rounded-md"
          onClick={() => {
            setPromptOpen(true);
          }}
          size="icon-sm"
          variant="ghost"
        >
          <Maximize2 aria-hidden data-icon="inline-start" size={12} />
        </Button>
      </div>
      <Dialog onOpenChange={setPromptOpen} open={promptOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>任务提示词</DialogTitle>
            <DialogDescription>
              {modeLabelOf(task.type)} · {modelLabelOf(task)}
            </DialogDescription>
          </DialogHeader>
          {/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- 同卡片预览：滚动区必须可聚焦 */}
          <div
            className={cn(
              "custom-scrollbar text-ink-strong focus-visible:ring-primary/50 overflow-y-auto rounded-md text-sm leading-relaxed break-words whitespace-pre-wrap focus-visible:ring-2 focus-visible:outline-none",
              OVERLAY_MAX_HEIGHT,
            )}
            tabIndex={0}
          >
            {task.prompt || "（无提示词）"}
          </div>
          {/* oxlint-enable jsx-a11y/no-noninteractive-tabindex */}
        </DialogContent>
      </Dialog>
    </>
  );
};

/** 卡片容器样式：常规档裁切溢出，悬停档允许覆盖面板伸出到下方格子。 */
function cardContainerClass(hoverReveal: boolean, hoverPinned: boolean, selected: boolean): string {
  return cn(
    "group bg-card hover:bg-subtle border-border-subtle relative flex flex-col rounded-xl border transition-[transform,border-color,background-color,box-shadow] hover:-translate-y-0.5 hover:border-primary hover:shadow-lg hover:shadow-black/5 focus-within:border-primary dark:hover:shadow-black/25",
    selected && "border-primary/50 ring-primary/20 ring-1",
    hoverReveal
      ? "overflow-visible hover:z-base focus-within:z-base hover:rounded-b-none focus-within:rounded-b-none hover:border-b-0 focus-within:border-b-0"
      : "overflow-hidden",
    hoverReveal && hoverPinned && "z-base rounded-b-none border-b-0",
  );
}

/** 悬停档覆盖面板：错误条与动作排在悬停 / 聚焦 / 点按时盖住下方格子，卡片占位不变。
 *  错误条与动作都在面板内，卡片正文不再被它们撑高；触屏 / 无 hover 时点卡片固定展开。 */
const HistoryTaskCardHoverPanel = ({
  actionBar,
  errorBar,
  hoverPinned,
}: {
  actionBar: ReactNode;
  errorBar: ReactNode;
  hoverPinned: boolean;
}) => (
  <div
    className={cn(
      "bg-card group-hover:bg-subtle group-focus-within:bg-subtle border-border-subtle group-hover:border-primary group-focus-within:border-primary z-canvas-ui pointer-events-none absolute -inset-x-px top-full rounded-b-xl border-x border-b opacity-0 shadow-lg shadow-black/5 transition-opacity duration-200 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 motion-reduce:transition-none dark:shadow-black/25",
      hoverPinned && "bg-subtle border-primary pointer-events-auto opacity-100",
    )}
    data-hover-panel="true"
  >
    {errorBar}
    {actionBar}
  </div>
);

/** 卡片正文里这些元素自己消费点击：点它们不切换悬停面板固定态。 */
const CARD_INTERACTIVE_SELECTOR =
  'button,a,input,textarea,select,label,[role="button"],[role="checkbox"],[role="menuitem"],[contenteditable="true"]';

const isCardInteractiveTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(CARD_INTERACTIVE_SELECTOR) !== null;

const isCardToggleKey = (event: ReactKeyboardEvent<HTMLDivElement>): boolean =>
  event.target === event.currentTarget && isKeyIn(event.key, ["Space", "Enter"]);

function useHoverRevealPin(hoverReveal: boolean) {
  const [hoverPinned, setHoverPinned] = useState(false);
  const onCardClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (hoverReveal && !isCardInteractiveTarget(event.target)) {
      setHoverPinned((prev) => !prev);
    }
  };
  const onCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!hoverReveal || !isCardToggleKey(event)) {
      return;
    }
    event.preventDefault();
    setHoverPinned((prev) => !prev);
  };
  return { hoverPinned, onCardClick, onCardKeyDown };
}

function errorBarOf(task: TaskItem, failed: boolean, st: StatusStyle): ReactNode {
  const errorMessage = failed ? (task.error ?? "") : "";
  if (errorMessage === "") {
    return null;
  }
  return (
    <CardErrorBar
      message={errorMessage}
      suggestion={st.failureSuggestion?.(errorMessage) ?? null}
      validationErrors={task.validationErrors}
    />
  );
}

/** 历史记录列表中的单条任务卡片（缩略图 + 状态 + 模型/模式 + 提示词 + 错误 + 操作区）。
 *
 *  `memo` 是这一页渲染预算的一半：进度定时器每拍只动 RUNNING 卡的
 *  `progress` 一个数字，其余卡的 props 引用与值都稳定 —— 不 memo 时静止卡
 *  每 1.5s 陪跑一次整树 diff。 */
const HistoryTaskCardContent = (props: HistoryTaskCardProps) => {
  const { busy, hoverReveal, retrying, selected, task } = props;
  const st = STATUS_STYLE[task.status] ?? QUEUED_STATUS_STYLE;
  const terminal = isTerminalTaskStatus(task.status);
  const failed = isRetryableTaskStatus(task.status);
  /* hoverReveal 下点卡片可固定展开：触屏无 hover，点一下卡片等同展开；
   * 再点一次收起。点击按钮/链接/输入等交互元素不触发切换。 */
  const { hoverPinned, onCardClick, onCardKeyDown } = useHoverRevealPin(hoverReveal);
  const errorBar = errorBarOf(task, failed, st);
  const actionBar = (
    <HistoryTaskActionBar
      actions={props}
      busy={busy}
      failed={failed}
      retrying={retrying}
      st={st}
      task={task}
      terminal={terminal}
    />
  );
  return (
    /* oxlint-disable jsx-a11y/no-static-element-interactions -- 悬停档下卡片根承载点按/键盘切换（同一分支才给 role="group" 与 tabIndex），内部交互元素不触发切换 */
    <div
      aria-label={hoverReveal ? "任务卡片操作" : undefined}
      className={cardContainerClass(hoverReveal, hoverPinned, selected)}
      data-hover-pinned={hoverReveal && hoverPinned ? "true" : undefined}
      data-hover-reveal={hoverReveal ? "true" : undefined}
      key={task.id}
      onClick={hoverReveal ? onCardClick : undefined}
      onKeyDown={hoverReveal ? onCardKeyDown : undefined}
      role={hoverReveal ? "group" : undefined}
      tabIndex={hoverReveal ? 0 : undefined}
    >
      {/* 左缘状态短条：辅助线索，状态另有可见文字（WCAG 2.1 SC 1.4.1）。 */}
      <div aria-hidden className={`absolute top-3 left-0 h-5 w-1 rounded-r-full ${st.toneCls}`} />

      <div className="flex flex-col gap-2 py-3 pr-3 pl-4">
        <HistoryTaskCardHeader progress={props.progress} st={st} task={task} />
        <div className="flex items-start gap-3">
          <HistoryTaskCardCover
            failed={failed}
            onToggleSelected={props.onToggleSelected}
            progress={props.progress}
            selected={selected}
            st={st}
            task={task}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <HistoryTaskCardPrompt task={task} />
            <HistoryTaskMetaRow task={task} />
          </div>
        </div>
      </div>

      {/* 错误条 + 底部动作区：常规档在卡片流内；悬停档全部收进绝对定位面板。 */}
      {hoverReveal ? (
        <HistoryTaskCardHoverPanel
          actionBar={actionBar}
          errorBar={errorBar}
          hoverPinned={hoverPinned}
        />
      ) : (
        <>
          {errorBar}
          <div className="mt-auto">{actionBar}</div>
        </>
      )}
    </div>
    /* oxlint-enable jsx-a11y/no-static-element-interactions */
  );
};
export const HistoryTaskCard = memo(HistoryTaskCardContent);
