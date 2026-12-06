import { memo, useState } from "react";
import {
  ChevronDown,
  Copy,
  FileText,
  FolderOpen,
  FolderPlus,
  Maximize2,
  MoreHorizontal,
} from "lucide-react";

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { ProgressBar } from "~/components/ui/progress-bar";
import { TruncatedText } from "~/components/ui/truncated-text";
import { TimeAgo } from "~/components/ui/time-ago";
import { isVideo } from "~/lib/media/media";
import { mediaPreviewUrl } from "~/lib/media/media-url";
import { clampPct } from "~/lib/progress";
import { cn } from "~/lib/utils";

import type { TaskItem } from "./history-types";
import { activityAtOf, modelLabelOf, modeLabelOf, taskDurationTextOf } from "./history-list-derive";
import { QUEUED_STATUS_STYLE, STATUS_STYLE } from "./history-utils";

type HistoryTaskCardProps = {
  /** 这一条的动作（输出目录 / 复制去重投）正在进行吗——按钮禁用态，判据在 controller。 */
  busy: boolean;
  /**
   * 悬停才显示错误条与底部动作排（#5415 的实验开关）。
   * 开启后两组信息默认不可见；卡片高度不变，避免悬停时整行跳动。
   */
  hoverReveal: boolean;
  /** 「把这条的产物加入资产库」（ISSUE #4868）：打开归属 / 分类选择弹窗。 */
  onAddToLibrary: (task: TaskItem) => void;
  onCancel: (id: string) => void;
  /** 「复制去重投」：把本次提交内容复制到剪贴板，回画布改完再投。 */
  onCopyForReprint: (task: TaskItem) => void;
  onOpenDetail: (id: string) => void;
  /** 打开这一条的产物目录（comfyapp:// 深链）。 */
  onOpenFolder: (task: TaskItem) => void;
  /** 打开这一条的执行日志弹窗（与队列页同一份）。 */
  onOpenLog: (task: TaskItem) => void;
  onRemove: (id: string) => void;
  onRetry: (task: TaskItem) => void;
  /** 切换这一条的批量选择（#5704）。 */
  onToggleSelected: (id: string) => void;
  /** 进行中任务的模拟进度（0-100）。 */
  progress: number;
  /** 重试请求是否进行中（按钮禁用态）。 */
  retrying: boolean;
  /** 这一条是否被批量选中（#5704）。 */
  selected: boolean;
  task: TaskItem;
};

/** 失败卡的错误警示条（ISSUE #4665 / 用户反馈 #4710）：折叠态**只留单行**
 *  （truncate），「展开」开关与错误**同一行**放在行尾；点「展开」看完整错误 +
 *  修复建议 + 结构化校验清单。完整文案始终在 DOM 里（读屏可读、可选中复制）。 */
function CardErrorBar({
  message,
  suggestion,
  validationErrors,
}: {
  message: string;
  /** 失败原因 → 可行动建议（`建议：…`），无建议时为 null。 */
  suggestion: string | null;
  validationErrors: TaskItem["validationErrors"];
}) {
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
        {/* 展开态才出现的附加信息：建议 + 结构化校验清单。 */}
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
      {/* 展开 / 收起用图标表达（用户反馈 #4710）： chevron 旋转 180° 即状态，
          只动 transform（规范 §2.7）；可达名走 aria-label，状态走 aria-expanded。 */}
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
}

function HistoryTaskActionBar({
  busy,
  failed,
  onAddToLibrary,
  onCancel,
  onCopyForReprint,
  onOpenDetail,
  onOpenFolder,
  onOpenLog,
  onRemove,
  onRetry,
  retrying,
  st,
  task,
  terminal,
}: {
  busy: boolean;
  failed: boolean;
  onAddToLibrary: (task: TaskItem) => void;
  onCancel: (id: string) => void;
  onCopyForReprint: (task: TaskItem) => void;
  onOpenDetail: (id: string) => void;
  onOpenFolder: (task: TaskItem) => void;
  onOpenLog: (task: TaskItem) => void;
  onRemove: (id: string) => void;
  onRetry: (task: TaskItem) => void;
  retrying: boolean;
  st: (typeof STATUS_STYLE)[string];
  task: TaskItem;
  terminal: boolean;
}) {
  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t px-4 py-1.5">
      <Button
        aria-label="详情：查看这一条的任务"
        className="text-ink-faint hover:text-primary-strong h-auto gap-1"
        onClick={() => {
          onOpenDetail(task.id);
        }}
        size="xs"
        variant="ghost"
      >
        <Maximize2 aria-hidden className="size-3" data-icon="inline-start" />
        详情
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="更多操作"
              className="text-ink-faint hover:text-primary-strong h-auto gap-1"
              size="xs"
              variant="ghost"
            />
          }
        >
          <MoreHorizontal aria-hidden className="size-3" data-icon="inline-start" />
          更多
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onClick={() => {
              onOpenLog(task);
            }}
          >
            <FileText aria-hidden className="size-4" />
            查看日志
          </DropdownMenuItem>
          {terminal ? (
            <>
              <DropdownMenuItem
                disabled={busy}
                onClick={() => {
                  onOpenFolder(task);
                }}
              >
                <FolderOpen aria-hidden className="size-4" />
                打开输出目录
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy}
                onClick={() => {
                  onCopyForReprint(task);
                }}
              >
                <Copy aria-hidden className="size-4" />
                复制去重投
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy}
                onClick={() => {
                  onAddToLibrary(task);
                }}
              >
                <FolderPlus aria-hidden className="size-4" />
                加入资产库
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="ml-auto flex items-center gap-1.5">
        {st.isActive && (
          <Button
            className="h-auto rounded-lg px-2.5 py-1"
            onClick={() => {
              onCancel(task.id);
            }}
            size="xs"
            variant="warning"
          >
            取消
          </Button>
        )}
        {(failed || task.status === "SUCCEEDED") && (
          <Button
            className="border-primary/40 text-primary-strong hover:bg-primary/10 h-auto rounded-lg border px-2.5 py-1"
            disabled={retrying}
            onClick={() => {
              onRetry(task);
            }}
            size="xs"
            variant="ghost"
          >
            {retrying ? "提交中…" : "↻ 重试"}
          </Button>
        )}
        <Button
          className="text-ink-faint hover:text-danger-strong h-auto rounded-lg px-2.5 py-1"
          onClick={() => {
            onRemove(task.id);
          }}
          size="xs"
          variant="ghost"
        >
          删除
        </Button>
      </div>
    </div>
  );
}

/** 历史记录列表中的单条任务卡片（缩略图 + 状态 + 模型/模式 + 提示词 + 错误 + 操作区）。
 *
 *  布局按 ISSUE #4619 重排：主行显示「模式 + 模型名 + 时间」
 *  （不再显示工作流名——模型标签才是用户认任务的锚点）；底部一排是
 *  队列页同款的「日志 / 输出目录 / 复制去重投」靠左，取消 / 重试 / 删除
 *  靠右下角（用户反馈 #4710），视觉上「看」与「做」两层分开。
 *  视觉按 ISSUE #4630 轻量化：状态改「左缘短条」表达、失败错误内嵌为卡底警示条。
 *
 *  提示词块（用户反馈 #4710）：背景框 + 定高（h-24）+ 块内纵向滚动（长提示词
 *  不撑开卡片）；字号降到 xs；右上角一枚展开按钮，点开大弹窗看全文。
 *  状态只由左缘色条表达（角标圆点撤掉），读屏文本保留在卡内。
 *
 *  `memo` 是这一页渲染预算的一半（ISSUE #4559）：进度定时器每拍只动 RUNNING 卡的
 *  `progress` 一个数字，其余卡的 props（task / 回调 / 布尔）引用与值都稳定 ——
 *  不 memo 时「加载更多」累积的几十上百张静止卡每 1.5s 陪跑一次整树 diff。 */
export const HistoryTaskCard = memo(function HistoryTaskCard({
  task,
  progress,
  retrying,
  busy,
  hoverReveal,
  selected,
  onAddToLibrary,
  onOpenDetail,
  onCancel,
  onRetry,
  onRemove,
  onOpenLog,
  onOpenFolder,
  onCopyForReprint,
  onToggleSelected,
}: HistoryTaskCardProps) {
  const st = STATUS_STYLE[task.status] ?? QUEUED_STATUS_STYLE;
  const terminal =
    task.status === "SUCCEEDED" || task.status === "FAILED" || task.status === "CANCELLED";
  const failed = task.status === "FAILED";
  const [promptOpen, setPromptOpen] = useState(false);
  /* hoverReveal 下点卡片可固定展开（#5937）：触屏无 hover，点一下卡片等同展开；
   * 再点一次收起。点击按钮/链接/输入等交互元素不触发切换。 */
  const [hoverPinned, setHoverPinned] = useState(false);
  /* 错误条内嵌在卡片底部、占满卡宽（ISSUE #4630）：错误是这条任务的内部信息，
   * 不再做成悬浮在主体旁的独立色块 —— 悬浮块抢视线且把卡片纵向中线打乱。 */
  const errorMessage = failed ? (task.error ?? "") : "";
  const showError = failed && errorMessage !== "";
  /* 列表接口随行带来的三项元数据（同时用于详情弹窗的同一派生口径）。 */
  const referenceImages = task.referenceImages ?? [];
  const sizeText = task.sizeText ?? null;
  const durationText = task.durationText ?? null;
  /* 产物数量（#5702）：task.images 已随列表装载，卡片只读行数做角标；
   * 单产物不显示，多产物才在封面右上角标「N 张 / N 个」。 */
  const outputCount = task.outputCount ?? 0;
  const outputUnit =
    task.mediaType === "video" ||
    task.mediaType === "audio" ||
    (task.mediaType === undefined && task.cover !== null && isVideo(task.cover))
      ? "个"
      : "张";
  /* 实验开关（#5415 / #5607 用户反馈）：悬停展开的**内容不改卡片占位**。
   * 旧做法用 `grid-rows-[0fr] → [1fr]` 在卡内展开，行高跟着变；现在错误条与
   * 动作排收进一个绝对定位面板，悬停 / 键盘聚焦时盖在卡片下方的格子之上。
   * 内容全程留在 DOM 与无障碍树里，Tab / focus-within 同样能唤出。 */
  const errorBar = showError ? (
    <CardErrorBar
      message={errorMessage}
      suggestion={st.failureSuggestion?.(errorMessage) ?? null}
      validationErrors={task.validationErrors}
    />
  ) : null;
  /* 底部动作区：拆到同文件组件，避免 HistoryTaskCard 超过函数长度硬闸（#5937）。 */
  const actionBar = (
    <HistoryTaskActionBar
      busy={busy}
      failed={failed}
      onAddToLibrary={onAddToLibrary}
      onCancel={onCancel}
      onCopyForReprint={onCopyForReprint}
      onOpenDetail={onOpenDetail}
      onOpenFolder={onOpenFolder}
      onOpenLog={onOpenLog}
      onRemove={onRemove}
      onRetry={onRetry}
      retrying={retrying}
      st={st}
      task={task}
      terminal={terminal}
    />
  );
  return (
    <div
      className={cn(
        "group bg-card hover:bg-subtle border-border-subtle relative flex flex-col rounded-xl border transition-[transform,border-color,background-color,box-shadow] hover:-translate-y-0.5 hover:border-primary hover:shadow-lg hover:shadow-black/5 focus-within:border-primary dark:hover:shadow-black/25",
        selected && "border-primary/50 ring-primary/20 ring-1",
        hoverReveal
          ? "overflow-visible hover:z-base focus-within:z-base hover:rounded-b-none focus-within:rounded-b-none hover:border-b-0 focus-within:border-b-0"
          : "overflow-hidden",
        hoverReveal && hoverPinned && "z-base rounded-b-none border-b-0",
      )}
      data-hover-pinned={hoverReveal && hoverPinned ? "true" : undefined}
      data-hover-reveal={hoverReveal ? "true" : undefined}
      key={task.id}
    >
      {/* 左缘状态短条：颜色即状态语义（ISSUE #4630）——整卡通高的粗边条让每张卡
          都像「被标了一刀」，缩短后只做状态提示。**它只是辅助线索**：状态另有
          一份可见文字（首行那枚状态标签，#5698 / WCAG 2.1 SC 1.4.1 不许只靠
          颜色传达信息），所以这里不再挂 sr-only 文本（会与可见文字重复朗读）。 */}
      <div aria-hidden className={`absolute top-3 left-0 h-5 w-1 rounded-r-full ${st.toneCls}`} />

      <div className="flex flex-col gap-2 py-3 pr-3 pl-4">
        {/* ── 首行：模式 + 模型 + 时间 ── 固定一排不换行（用户反馈 #4710）。 */}
        <div className="flex items-center gap-2 whitespace-nowrap">
          {st.showProgress && (
            <span className="text-primary-strong text-3xs shrink-0 tabular-nums">
              {clampPct(progress)}%
            </span>
          )}
          {/* 状态文字：**可见**、不依赖颜色（#5698）。左缘色条退为辅助线索，
              两处颜色同出 `history-utils` 的 `STATUS_STYLE`（状态 → 语义色单点）。 */}
          <span
            className={`${st.textCls} text-3xs shrink-0 font-medium`}
            data-slot="history-task-status"
          >
            {st.label}
          </span>
          <span className="bg-subtle text-ink-muted text-2xs shrink-0 rounded-full px-2 py-0.5">
            {modeLabelOf(task.type)}
          </span>
          <TruncatedText className="text-ink-strong min-w-0 truncate text-xs font-medium">
            {modelLabelOf(task)}
          </TruncatedText>
          <span className="text-ink-fainter ml-auto flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
            {/* 生成耗时（ISSUE #5115）：与详情弹窗同一份派生 / 格式，终态才显示。 */}
            {taskDurationTextOf(task) !== null && (
              <Hint label="生成耗时（领取 → 终态；旧任务无领取时刻时含排队时间）">
                <span className="text-ink-muted text-2xs">耗时 {taskDurationTextOf(task)}</span>
              </Hint>
            )}
            {/* 水合安全口径（ISSUE #4852）：挂载前渲染稳定占位，挂载后再算相对时间。 */}
            <TimeAgo fallback="刚刚" value={activityAtOf(task)} />
          </span>
        </div>

        {/* ── 产物缩略图 + 右侧信息列：参考图在上、提示词在中、尺寸/时长在下。
            提示词定高压到 h-16（用户反馈：视频任务要腾出参考图的位置）。 */}
        <div className="flex items-start gap-3">
          {/* 缩略图（头像）：失败项加红色描边；点开走图片查看器（看大图），
              详情入口与它分开放在底部动作区（用户反馈：点图不该弹任务详情）。 */}
          <div
            className={`bg-panel-deep relative size-24 shrink-0 overflow-hidden rounded-xl ${
              failed ? "ring-destructive/50 ring-1" : ""
            }`}
          >
            {task.cover !== null && task.cover !== "" ? (
              isVideo(task.cover) ? (
                /* 视频卡片默认**静态封面**（#5705）：不自动播放、不循环，避免
                   虚拟列表 overscan 行同时解码多条视频；点开走统一查看器后由用户
                   主动播放。`preload=metadata` 由 MediaThumbnail 统一给。 */
                <ViewableVideo
                  alt="任务产物"
                  autoPlay={false}
                  className="h-full w-full object-cover"
                  label="任务产物"
                  loop={false}
                  src={task.cover}
                />
              ) : (
                <ViewableImage
                  alt="任务产物"
                  className="h-full w-full object-cover"
                  label="任务产物"
                  src={task.cover}
                />
              )
            ) : (
              <span className="text-ink-fainter flex size-full items-center justify-center text-xs">
                {failed ? "失败" : "无图"}
              </span>
            )}
            {/* 多产物数量角标（#5702）：只读列表已装载的 images 行数，不新增请求。
                单产物不显示；点角标与点封面一样穿透到查看器。 */}
            {outputCount > 1 && (
              <span
                aria-label={`共 ${outputCount} 个产物`}
                className="bg-canvas-deep/85 text-ink-bright text-2xs pointer-events-none absolute top-1 right-1 rounded-full px-1.5 py-0.5 tabular-nums"
              >
                {outputCount} {outputUnit}
              </span>
            )}
            {/* 进行中：底部进度条（卡片下缘的一条装饰条：无轨道底色、方角，
                宽度下限与文字百分比分列两处，观感与收口前一致）。 */}
            {st.showProgress && (
              <ProgressBar
                className="absolute inset-x-0 bottom-0"
                fillClassName="u-gradient-brand rounded-none duration-1000 ease-linear"
                showValue={false}
                trackClassName="bg-canvas-deep h-1 rounded-none"
                value={progress}
              />
            )}
            {/* 排队中：虚线边框 + 计时图标 */}
            {task.status === "QUEUED" && (
              <div className="border-info/40 pointer-events-none absolute inset-0 rounded-xl border border-dashed" />
            )}
            {/* 批量选择（#5704）：放在缩略图最上层，键盘 Tab 可达；点它只切换选择，
                不触发缩略图的查看器。 */}
            <Checkbox
              aria-label={`选择任务 ${task.workflowName}`}
              checked={selected}
              className="bg-canvas-deep/85 z-base absolute top-2 left-2"
              onCheckedChange={() => {
                onToggleSelected(task.id);
              }}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            {/* 参考图（用户反馈：视频生成有参考图也要在卡片上直接看到，放在提示词上方）。
                最多铺三张，多余的用 +N 明说；每张都走同一个可放大查看器。 */}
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
            {/* 提示词背景框：定高 h-16 + 块内滚动，长提示词不再撑开卡片；
                右上角展开按钮点开大弹窗看全文（用户反馈 #4710）。 */}
            {/* 非交互滚动区也要进 Tab 序（WCAG 2.1.1）：axe 的
                scrollable-region-focusable 要求可滚动内容可键盘访问，而
                jsx-a11y/no-noninteractive-tabindex 的通用判据不认这个形态。 */}
            {/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- 滚动区必须可聚焦，键盘才能读取被裁掉的提示词（#6160） */}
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
            {/* 尺寸与视频时长（用户反馈：不用点详情就能看到）。缺哪项就不显示哪项。 */}
            {(sizeText !== null || durationText !== null) && (
              <div className="text-ink-faint text-3xs flex min-w-0 flex-wrap items-center gap-x-2.5">
                {sizeText !== null && <span className="truncate">尺寸 {sizeText}</span>}
                {durationText !== null && <span>时长 {durationText}</span>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── 错误条 + 底部动作区：常规档在卡片流内（ISSUE #4630 / #4665）；
          悬停档（#5607）收进绝对定位面板，悬停 / 键盘聚焦 / 点按时盖住下方格子，
          卡片自身占位不变。失败卡的错误首行仍默认可见（#5937）。 */}
      {hoverReveal ? (
        <>
          {errorBar}
          <div className="px-4 pb-2">
            <Button
              aria-expanded={hoverPinned}
              aria-label={hoverPinned ? "收起操作按钮" : "显示操作按钮"}
              className="text-ink-faint hover:text-ink-strong h-auto px-2 py-1"
              onClick={() => {
                setHoverPinned((prev) => !prev);
              }}
              size="xs"
              variant="ghost"
            >
              {hoverPinned ? "收起操作" : "显示操作"}
            </Button>
          </div>
          <div
            className={cn(
              "bg-card group-hover:bg-subtle group-focus-within:bg-subtle border-border-subtle group-hover:border-primary group-focus-within:border-primary z-canvas-ui pointer-events-none absolute -inset-x-px top-full rounded-b-xl border-x border-b opacity-0 shadow-lg shadow-black/5 transition-opacity duration-200 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 motion-reduce:transition-none dark:shadow-black/25",
              hoverPinned && "bg-subtle border-primary pointer-events-auto opacity-100",
            )}
            data-hover-panel="true"
          >
            {actionBar}
          </div>
        </>
      ) : (
        <>
          {errorBar}
          <div className="mt-auto">{actionBar}</div>
        </>
      )}

      {/* ── 提示词全文弹窗（用户反馈 #4710）：提示词很多时，卡片里只滚动预览，
          点右上角展开按钮在这里看全文。 */}
      <Dialog onOpenChange={setPromptOpen} open={promptOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>任务提示词</DialogTitle>
            <DialogDescription>
              {modeLabelOf(task.type)} · {modelLabelOf(task)}
            </DialogDescription>
          </DialogHeader>
          {/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- 同卡片预览：滚动区必须可聚焦（#6160） */}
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
    </div>
  );
});
