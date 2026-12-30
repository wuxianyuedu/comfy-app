"use client";

/* 对外参数卡片的**视觉本体**（无 React Flow 依赖）。消费方只有一个：库详情「画布
 * 节点」页签的卡片列（端点由连线层注入）；编辑器不再画卡片，落点编辑已收敛到库内。
 * 本文件不许 import `@xyflow/react`：端点由消费方挂在输出端口行右侧。卡片体 =
 * **一行一个端口：端点 + 参数名 + 类型**；此前另有一段「输入端口行」把同一批端口
 * 再列一遍（ISSUE #355 复审后删去），现在只留输出端口这一段（「全量候选出口」）。 */

import type { DOMAttributes, ReactNode } from "react";
import { RotateCcw } from "lucide-react";

import { Button } from "~/components/ui/button";

import type { ParamEntry, ParamOutputPort } from "~/lib/workflow/workflow-param-mapping";
import {
  PARAM_NODE_HEADER_H,
  PARAM_NODE_OUTPUT_ROW_H,
} from "~/lib/workflow/workflow-param-mapping";
import { paramClassStyle } from "../workflow-library/workflow-param-mapping-ui";
import { Hint } from "~/components/ui/hint";

export type WorkflowParamCardProps = {
  /** 「恢复默认」是否可用。只读消费处不传回调（按钮根本不渲染）。 */
  canReset: boolean;
  /** 是否允许连线：false 时卡片置灰。编辑器画布上恒为 true —— 对外参数卡片就是
   *  接线面板，**没有模式也要能连**（模式只是归属命名空间，不影响能否拖线）。
   *  注意与 `readOnly` 的区别：`canWire=false` 是「这张卡当前不可编辑」（如库内
   *  只读消费），**不等于**「没有模式所以不能连」—— 只读卡片不写任何编辑提示，
   *  否则会出现「节点已选单图生视频，卡片却说需要选模式」这种自相矛盾的提示。 */
  canWire: boolean;
  /** 分类中文名（悬停提示用）。 */
  classLabel: string;
  /** 卡片分类：对外**输入**参数用映射层的 `ParamClass`；对外**输出**参数用
   *  伪分类 `"output"`（输出不参与映射，见 `PARAM_OUTPUT_STYLE`）。两者只影响
   *  配色与展示名，不影响卡片结构。 */
  cls: ParamEntry["cls"] | "output";
  /** 该卡此刻无效（如尺寸来源生效时的尺寸卡）：整卡置灰、不接受选中与连线。 */
  dimmed?: boolean;
  /** **每一行**输出端口右侧的端点槽位（编辑器 = <Handle>，库里 = 只读圆点）。
   *
   *  每颗圆点各带自己的 handle id（见 `ParamOutputPort.handleId`），拖哪颗点就连到
   *  哪个候选端口。没有模式（返回 null）时该行不渲染端点 = 那个候选连不了。 */
  endpoint?: (port: ParamOutputPort, index: number) => ReactNode;
  entryId: string;
  /** 页脚说明（一句话说清这个口现在连上了没有、该怎么改）。只读消费不传。 */
  footNote?: string;
  /** 卡片头上的**状态徽标组**（#5345：库详情卡片列挂「必填 / 可选 + 未落点」）。
   *  视觉本体不关心徽标语义 —— 内容由消费方给（编辑器画布不传，头部与旧观感一致）。 */
  headerBadges?: ReactNode;
  hostNodeId: string;
  /** 鼠标进出卡片本体时的事件（节点渲染器用 useHoverElevation 生成）。 */
  hoverEvents?: DOMAttributes<HTMLDivElement>;
  /** 卡片元素的 ref（节点渲染器用 useHoverElevation 生成）—— 悬浮态由该钩子
   *  写到 React Flow 的节点外壳上，由 CSS 抬起层级压住连线（ISSUE #400）。
   *  命名刻意不含端点类关键字：本文件是**画布无关**的视觉本体（见
   *  workflow-canvas-io-isolation-guard 的守卫）。 */
  hoverRef?: (element: HTMLDivElement | null) => void;
  /** 契约口 id（`prompt` / `size` / `reference-image-2`…）。给了就在名字后面
   *  以弱化等宽字展示：配置 / 日志 / 代码里用的是 id，而契约口与适配器口是
   *  两套 id，只写中文对不上。 */
  idLabel?: string;
  label: string;
  onReset?: () => void;
  /** 点卡片本身 = 选中这个对外参数的口（库里据此高亮它那条线）。 */
  onSelect?: () => void;
  /** 该口子的**输出端口**（提示词 → STRING…）——一个候选一颗圆点。
   *
   *  由 `paramOutputPorts` 派生：类型是**这个口自己的**（按族 / 按尺寸形态），
   *  连没连线都一样 —— 口子不该因为连到了 `IMAGEUPLOAD` 的装载行就把自己说成
   *  IMAGEUPLOAD。落点那一行的声明类型在行 title 里可查（`targetType`）。 */
  outputPorts: ReadonlyArray<ParamOutputPort>;
  /** 只读消费（库内卡片列）：不渲染任何编辑提示。 */
  readOnly?: boolean;
  /** 该卡片（或被点选的那条线）当前是否被选中 —— 选中的卡片描边提亮，
   *  让「我选的是这个口」在两处（卡片与线）同时看得出来。 */
  selected?: boolean;
  /** 端点槽位在哪一侧：`"right"`（默认）= 对外输入卡片，圆点骑跨卡片**右**缘
   *  （线从卡片去宿主参数行）；`"left"` = 对外输出卡片，圆点骑跨**左**缘（线从
   *  宿主输出行进来）。两侧共用同一套视觉与几何常量（行高 / 圆点尺寸 / 骑跨偏移），
   *  输入卡与输出卡不会一边贴边、一边内缩；换的只是行内顺序与端点定位侧。 */
  side?: "right" | "left";
  /** 卡片底部内侧的附加行（如图片卡的「作为视频 / 图片尺寸」开关、尺寸卡的来源说明），
   *  位于卡片边框之内、与节点成为一体。 */
  trailing?: ReactNode;
  width: number;
  /** 该对外参数在当前模式下是否**已经落到了**宿主卡片的某一行。
   *
   *  只影响页脚的观感（已连 = 静默，未连 = 提示色）；文案由 `footNote` 给 ——
   *  卡片本体不替消费方拼句子。 */
  wired?: boolean;
};

/** 输出端口行的悬停提示：这个口叫什么、自己是什么类型、落到哪一行。
 *
 *  芯片恒写口自己的类型（不许跟着连线漂），于是「落点那一行声明成什么」只剩
 *  这一处可查 —— 首帧图片落到 `IMAGEUPLOAD` 的装载口是常态，不补这一句就再也
 *  读不到两者类型不同。 */
function rowTitle(port: ParamOutputPort, side: "right" | "left"): string {
  const which = side === "left" ? "输入端口" : "输出端口";
  const head = `${which} ${port.display ?? port.name} · ${port.type}`;
  if (!port.ioKey) {
    return head;
  }
  const target =
    port.targetType !== undefined && port.targetType !== "" && port.targetType !== port.type
      ? `${port.ioKey}（声明 ${port.targetType}）`
      : port.ioKey;
  return `${head} → 落到 ${target}`;
}

/** 卡片头：分类圆点 + 对外参数名 + 徽标 + 「恢复默认」。 */
const ParamCardHeader = ({
  canReset,
  classLabel,
  color,
  entryId,
  headerBadges,
  hostNodeId,
  idLabel,
  label,
  onReset,
}: {
  canReset: boolean;
  classLabel: string;
  color: string;
  entryId: string;
  headerBadges?: ReactNode | undefined;
  hostNodeId: string;
  idLabel?: string | undefined;
  label: string;
  onReset?: (() => void) | undefined;
}) => (
  <div
    className="flex shrink-0 items-center gap-1.5 px-2"
    style={{
      height: PARAM_NODE_HEADER_H,
      borderBottom: "1px solid var(--color-border-subtle)",
      background: `${color}14`,
    }}
  >
    <span
      className="size-1.5 shrink-0 rounded-full"
      style={{ background: color, boxShadow: `0 0 6px ${color}` }}
    />
    <Hint label={`${classLabel} · ${hostNodeId}`}>
      <span className="text-ink-bright text-2xs min-w-0 flex-1 truncate font-semibold">
        {label}
        {idLabel !== undefined && idLabel !== "" && (
          <span className="text-ink-faint text-3xs ml-1 font-mono font-normal">{idLabel}</span>
        )}
      </span>
    </Hint>
    {headerBadges}
    {onReset && (
      <Hint
        label={
          canReset
            ? "恢复默认：撤销该对外参数在当前模式下的连线，回到自动探测的默认线"
            : "已是默认连线状态"
        }
        wrap
      >
        <Button
          aria-label="恢复默认"
          /* 卡片上的小圆钮沿用自己这套尺寸与内边距：基元 `size` 变体写死了
           *  h/w，必须 `h-auto w-auto` 让回来（16 §16.2.4.2 第 3 条）。 */
          className={`nodrag nopan h-auto w-auto shrink-0 rounded p-0.5 ${
            canReset
              ? "text-ink-soft hover:bg-subtle hover:text-ink-bright"
              : "text-ink-fainter cursor-default"
          }`}
          data-testid={`param-node-reset-${entryId}`}
          disabled={!canReset}
          onClick={onReset}
          size="icon-xs"
          variant="ghost"
        >
          <RotateCcw data-icon="inline-start" size={11} />
        </Button>
      </Hint>
    )}
  </div>
);

/** 输出端口行：每行 = 一个对外口 + 它自己的圆点；类型恒取这个口自己的。 */
const ParamCardOutputPorts = ({
  color,
  endpoint,
  entryId,
  outputPorts,
  side,
}: {
  color: string;
  endpoint?: ((port: ParamOutputPort, index: number) => ReactNode) | undefined;
  entryId: string;
  outputPorts: ReadonlyArray<ParamOutputPort>;
  side: "right" | "left";
}) => (
  <div className="flex flex-col px-2 pb-1">
    {outputPorts.map((port, index) => (
      <Hint key={`${port.name}-${index}`} label={rowTitle(port, side)}>
        <div
          /* `relative` 是端点定位的锚：注入的端点（画布上的 <Handle>、库内
           *  的只读圆点）都以**这一行**为参照居中，而不是整张卡片 —— 否则
           *  多行输出端口时圆点会全部叠在卡片中线，看不出连的是哪一行。 */
          className={`text-2xs relative flex min-w-0 items-center gap-1.5 ${
            side === "left" ? "justify-start" : "justify-end"
          }`}
          data-testid={`param-node-out-${entryId}-${index}`}
          style={{ height: PARAM_NODE_OUTPUT_ROW_H }}
        >
          {/* 端点槽位与「名字 + 类型」的相对顺序跟着端点所在的一侧走：
            圆点在左时槽位在前（DOM 顺序 = 视觉顺序），在右时槽位在后。 */}
          {side === "left" ? endpoint?.(port, index) : null}
          <span
            className={`min-w-0 truncate ${port.connected ? "text-ink-soft" : "text-ink-fainter"}`}
          >
            {port.display ?? port.name}
          </span>
          <span
            className="text-4xs shrink-0 rounded px-1 font-mono leading-3.5"
            data-testid={`param-node-out-type-${entryId}-${index}`}
            style={{
              color,
              background: `${color}1f`,
              border: `1px solid ${color}44`,
            }}
          >
            {port.type}
          </span>
          {side === "right" ? endpoint?.(port, index) : null}
        </div>
      </Hint>
    ))}
  </div>
);

export const WorkflowParamCard = (props: WorkflowParamCardProps) => {
  const {
    canReset,
    canWire,
    classLabel,
    cls,
    dimmed = false,
    endpoint,
    entryId,
    footNote,
    headerBadges,
    hostNodeId,
    hoverEvents,
    hoverRef,
    idLabel,
    label,
    onReset,
    onSelect,
    outputPorts,
    readOnly = false,
    selected = false,
    side = "right",
    trailing,
    width,
    wired = false,
  } = props;
  const style = paramClassStyle(cls);
  const disabled = !canWire || readOnly;
  /* 描边配色：选中 → 分类色；**可编辑但当前不可连**（没有模式语境）→ 灰，
   * 那是「现在改不了」的提示；只读呈现（`readOnly`，如右侧的对外输出
   * 参数卡片）→ 照常按分类上色，它不是「不可用」，只是没有可改的口。 */
  const borderColor = selected
    ? style.color
    : disabled && !readOnly
      ? "color-mix(in srgb, var(--color-ink-faint) 28%, transparent)"
      : `${style.color}66`;

  return (
    /* `onSelect` 只做**选中高亮**（真正可交互的是 React Flow 的边），卡片是
       鼠标便捷落点 —— 卡上的动作按钮是 `<Button>`（§6.11 的 EXEMPT_SITES）。 */
    /* oxlint-disable-next-line jsx_a11y/click-events-have-key-events, jsx_a11y/no-static-element-interactions -- 选中高亮的便捷落点，不是交互本体 */
    <div
      className={`bg-card shadow-card relative flex flex-col rounded-lg border ${dimmed ? "opacity-60 grayscale" : ""}`}
      data-dimmed={dimmed ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
      onClick={dimmed ? undefined : onSelect}
      /* 悬浮态由消费方（画布节点）的钩子写到 React Flow 外壳上 —— 抬层级的是
       *  外壳（它自带 position:absolute + z-index，自成层叠上下文），不是这张
       *  卡片（见 HoverElevation 的注释）。 */
      ref={hoverRef}
      style={{ width, borderColor, isolation: "isolate" }}
      {...hoverEvents}
      data-testid={`param-node-${entryId}`}
    >
      <ParamCardHeader
        canReset={canReset}
        classLabel={classLabel}
        color={style.color}
        entryId={entryId}
        headerBadges={headerBadges}
        hostNodeId={hostNodeId}
        idLabel={idLabel}
        label={label}
        onReset={onReset}
      />
      {/* ── 输出端口 ── 每行 = 一个对外口 + 它自己的圆点：圆点出去是什么类型、叫什么
          名字看这一行即可；端点压在行右端，「类型 + 名称」整组右对齐到端点。 */}
      <ParamCardOutputPorts
        color={style.color}
        endpoint={endpoint}
        entryId={entryId}
        outputPorts={outputPorts}
        side={side}
      />

      {/* 卡片内底部附加行：与卡片边框一体，避免开关/说明浮在节点外面。 */}
      {trailing !== undefined && (
        <div className="border-border-subtle flex items-center border-t px-2 py-1">{trailing}</div>
      )}

      {/* 页脚说明由消费方给出（`footNote`）：卡片本体是画布无关的视觉本体，它
          不该知道「连线手势怎么用」。库内只读消费不传它 —— 那里没有可做的操作。
          没有这段说明，卡片上就只剩一颗圆点：「默认线」「作者改过的线」「一个候选
          都落不上」三种状态读起来一模一样（ISSUE #355：「对外参数卡片连不了线，
          点击端点拉线会出现禁用标记」）。 */}
      {!readOnly && footNote !== undefined && footNote !== "" && (
        <div
          className={`text-3xs px-2 pb-1.5 leading-relaxed ${
            wired ? "text-ink-fainter" : "text-warning-strong/90"
          }`}
          data-testid={`param-node-hint-${entryId}`}
        >
          {footNote}
        </div>
      )}
    </div>
  );
};
