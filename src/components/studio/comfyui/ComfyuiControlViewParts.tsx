"use client";

/**
 * ComfyuiControlView 的展示子块（规范 17 §17.2 第③层：纯视图，自身不取数）。
 * 拆成小块只为让每块职责单一、行数可控；DOM 结构与文案与原视图一致。 */

import { ArrowRight, RefreshCcw } from "lucide-react";

import { emitAppEvent } from "~/lib/app-events";
import { ViewActions } from "~/components/studio/panels/ViewActions";
import { StatusDot } from "~/components/ui/status-dot";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Hint } from "~/components/ui/hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
  STATUS_ACTIONS_CLASS,
  STATUS_TEXT_CLASS,
  StatusButton,
} from "~/components/ui/service-status-row";

import type { ComfyuiControlController } from "./hooks/use-comfyui-control";
import type { ComfyRuntimeStatus, ComfyStatusParts } from "./comfyui-control-config";
import { comfyDotState, comfyDotTitle } from "./comfyui-control-config";

export type ComfyuiConfirmAction = "stop" | "forceStop" | "unload" | "unloadCache";

/** 顶栏的「立刻再问一次」刷新按钮。 */
export const ComfyuiRefreshAction = ({ onRefresh }: { onRefresh: () => void }) => (
  <ViewActions>
    <Hint label="立刻再问一次本机后端的状态">
      <Button
        aria-label="刷新 ComfyUI 状态"
        className="border-border text-ink-faint hover:text-ink-bright gap-1.5 rounded-lg px-3"
        onClick={onRefresh}
        size="xs"
        variant="outline"
      >
        <RefreshCcw aria-hidden className="size-4" data-icon="inline-start" />
        刷新
      </Button>
    </Hint>
  </ViewActions>
);

/** 状态句 → 地址 → 启动命令行 三行摘要（不含动作按钮）。 */
export const ComfyuiStatusSummary = ({
  flags,
  running,
  status,
  statusError,
  statusParts,
  unreachable,
}: {
  flags: { opening: boolean; starting: boolean; stopping: boolean };
  running: boolean;
  status: ComfyRuntimeStatus | null;
  statusError: string | null;
  statusParts: ComfyStatusParts;
  unreachable: boolean;
}) => (
  <>
    <div className="flex items-center gap-2">
      {/* 绿点保留，运行中加呼吸：「它在跑」要一眼可见，但过渡态不呼吸——那不是稳定状态。 */}
      <StatusDot pulse={running} state={comfyDotState(status, flags, unreachable)} />
      {/* 状态行是**活区**：状态变了自己会刷，读屏得跟着播报。 */}
      <Hint label={unreachable ? statusError : comfyDotTitle(status)}>
        <span
          aria-live="polite"
          className={`text-ink/80 ${running ? "font-semibold" : ""} ${STATUS_TEXT_CLASS}`}
          role="status"
        >
          {statusParts.lead}
          {statusParts.via === null ? null : `·${statusParts.via}`}
        </span>
      </Hint>
    </div>
    {/* 地址单独一行、`break-all` 不截断：地址必须显示全。 */}
    {statusParts.url === null ? null : (
      <span className="text-ink-faint pl-4 font-mono text-xs break-all">{statusParts.url}</span>
    )}
    {/* 当前实例的启动命令行（含解释器与 main.py 路径）——「是谁启动的」要能看到证据。
        端口-only 且进程表定位不到时如实显示「未知」，不编造。 */}
    {running ? (
      <Hint label="当前 ComfyUI 实例的启动命令行">
        <span className="text-ink-faint pl-4 font-mono text-xs break-all select-all">
          {statusParts.commandLine
            ? `启动命令：${statusParts.commandLine}`
            : "启动命令：未知（进程表未能定位该实例）"}
        </span>
      </Hint>
    ) : null}
  </>
);

const isComfyProbing = (c: ComfyuiControlController): boolean => c.status?.probing === true;

const openDisabled = (c: ComfyuiControlController, opening: boolean, running: boolean): boolean =>
  opening || (!running && !isComfyProbing(c));

const openVariant = (c: ComfyuiControlController, running: boolean): "ghost" | "primary-solid" =>
  running || isComfyProbing(c) ? "primary-solid" : "ghost";

const lifecycleVariant = (
  c: ComfyuiControlController,
  running: boolean,
): "ghost" | "primary-solid" => (running || isComfyProbing(c) ? "ghost" : "primary-solid");

const startDisabled = (
  c: ComfyuiControlController,
  busy: boolean,
  running: boolean,
  unreachable: boolean,
): boolean => busy || running || unreachable || (!!c.instance && !c.instance.pathConfigured);

const startLabel = (c: ComfyuiControlController): string =>
  c.starting || c.status?.starting === true ? "启动中…" : "启动 ComfyUI";

const stopLabel = (c: ComfyuiControlController): string =>
  c.stopping || c.status?.stopping === true ? "关闭中…" : "关闭 ComfyUI";

const ComfyuiOpenActions = ({ c, running }: { c: ComfyuiControlController; running: boolean }) => (
  <div className={STATUS_ACTIONS_CLASS}>
    <StatusButton
      disabled={openDisabled(c, c.opening, running)}
      onClick={() => {
        void c.openComfy();
      }}
      variant={openVariant(c, running)}
    >
      {c.opening ? "打开中…" : "打开查看"}
    </StatusButton>
    <StatusButton
      disabled={openDisabled(c, c.browserOpening, running)}
      onClick={() => {
        void c.openComfyInBrowser();
      }}
      variant={openVariant(c, running)}
    >
      {c.browserOpening ? "打开中…" : "在浏览器打开"}
    </StatusButton>
  </div>
);

const ComfyuiLifecycleActions = ({
  busy,
  c,
  onAskConfirm,
  running,
  unreachable,
}: {
  busy: boolean;
  c: ComfyuiControlController;
  onAskConfirm: (action: ComfyuiConfirmAction) => void;
  running: boolean;
  unreachable: boolean;
}) => (
  <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t pt-3">
    <StatusButton
      /* 已配置路径才允许启动：`comfyStart` 会拿库里的路径去 spawn，空路径的失败文案
         不如这里提前说清去哪配。状态读不到（`unreachable`）时也禁用——此刻连
         「有没有在跑」都不知道，贸然启动可能起第二个实例；先点顶栏「刷新」拿回状态。 */
      disabled={startDisabled(c, busy, running, unreachable)}
      onClick={() => {
        void c.startComfy();
      }}
      variant={lifecycleVariant(c, running)}
    >
      {startLabel(c)}
    </StatusButton>
    <StatusButton
      disabled={busy || !running}
      onClick={() => {
        onAskConfirm("stop");
      }}
      variant="danger"
    >
      {stopLabel(c)}
    </StatusButton>
    <StatusButton
      disabled={busy || !running}
      onClick={() => {
        onAskConfirm("forceStop");
      }}
      variant="danger"
    >
      强制关闭 ComfyUI
    </StatusButton>
  </div>
);

const ComfyuiMaintenanceActions = ({
  busy,
  c,
  onAskConfirm,
  running,
  runningHint,
}: {
  busy: boolean;
  c: ComfyuiControlController;
  onAskConfirm: (action: ComfyuiConfirmAction) => void;
  running: boolean;
  runningHint: string | null;
}) => {
  const freeDisabled = busy || c.freeing || !running;
  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t pt-3">
      <DropdownMenu>
        <Hint label="点开选择释放力度：仅卸载模型（释放显存里的模型权重，后续任务需重新加载）；或连同执行缓存一起释放（更彻底，但首次生成会更慢）。只释放资源，不会关闭 ComfyUI。">
          <DropdownMenuTrigger
            render={
              <Button
                className="border-border text-ink-muted hover:text-ink-strong rounded-lg px-3"
                disabled={freeDisabled}
                size="xs"
                variant="outline"
              />
            }
          >
            {c.freeing ? "释放中…" : "释放资源"}
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            disabled={freeDisabled}
            onClick={() => {
              onAskConfirm("unload");
            }}
          >
            卸载模型（仅释放模型显存）
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={freeDisabled}
            onClick={() => {
              onAskConfirm("unloadCache");
            }}
          >
            卸载模型和执行缓存（额外释放执行缓存）
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {runningHint === null ? null : (
        <span aria-live="polite" className="text-warning-strong text-2xs" role="status">
          {runningHint}
        </span>
      )}
    </div>
  );
};

/** 主行动 / 生命周期 / 维护 三组动作按钮 + 队列提示。 */
export const ComfyuiStatusActions = ({
  busy,
  c,
  running,
  runningHint,
  onAskConfirm,
  unreachable,
}: {
  busy: boolean;
  c: ComfyuiControlController;
  onAskConfirm: (action: ComfyuiConfirmAction) => void;
  running: boolean;
  runningHint: string | null;
  unreachable: boolean;
}) => (
  <div className="flex flex-col gap-3">
    {/* 动作分组：主行动 / 生命周期 / 维护分开，避免六枚同排同权重。 */}
    <ComfyuiOpenActions c={c} running={running} />
    <ComfyuiLifecycleActions
      busy={busy}
      c={c}
      onAskConfirm={onAskConfirm}
      running={running}
      unreachable={unreachable}
    />
    <ComfyuiMaintenanceActions
      busy={busy}
      c={c}
      onAskConfirm={onAskConfirm}
      running={running}
      runningHint={runningHint}
    />
  </div>
);

/** 最近一次动作失败的错误条（带重试）。 */
export const ComfyuiActionErrorBanner = ({
  error,
  onRetry,
}: {
  error: { message: string } | null;
  onRetry: () => void;
}) =>
  error === null ? null : (
    <div
      className="border-danger/30 bg-danger-soft/40 mb-3 rounded-lg border px-3 py-2"
      role="alert"
    >
      <p className="text-danger-strong text-xs leading-relaxed">{error.message}</p>
      <p className="text-ink-muted text-2xs mt-1 leading-relaxed">
        可能原因：ComfyUI 未启动、路径/端口配置不正确，或本机服务暂时不可达。
      </p>
      <Button
        className="border-danger/30 text-danger-strong hover:bg-danger-soft mt-2 gap-1 rounded-lg px-2.5"
        onClick={onRetry}
        size="xs"
        variant="outline"
      >
        重试
      </Button>
    </div>
  );

/** 未配置路径时的提示条：说清后果 + 给出唯一能改它的地方（设置 → 创作后端）。 */
export const ComfyuiConfigHintBanner = ({ hint }: { hint: string | null }) =>
  hint === null || hint === "" ? null : (
    <div className="border-warning/40 bg-warning/10 mb-3 rounded-lg border px-3 py-2">
      <p className="text-warning-strong text-xs leading-relaxed">{hint}</p>
      <Button
        className="border-warning/40 text-warning-strong hover:bg-warning/10 mt-2 gap-1 rounded-lg px-2.5"
        onClick={() => {
          emitAppEvent("workspace:navigate", {
            view: "settings",
            /* 落点直接停在「创作后端」那一节（本页文案写的就是「设置 → 创作后端」）：
               只切视图的话用户还得自己再找一次。 */
            section: "comfyui",
          });
        }}
        size="xs"
        variant="outline"
      >
        去设置里配置
        <ArrowRight aria-hidden className="size-4" data-icon="inline-end" />
      </Button>
    </div>
  );

/** 外部拉起的实例无 stdout 捕获时的提示条。 */
export const ComfyuiExternalInstanceNotice = ({ notice }: { notice: string | null }) =>
  notice === null ? null : (
    <div className="border-warning/40 bg-warning/10 mt-6 rounded-lg border px-3 py-2">
      <p className="text-warning-strong text-xs leading-relaxed">{notice}</p>
    </div>
  );

const confirmLabelFor = (action: ComfyuiConfirmAction | null): string =>
  action === "stop"
    ? "仍要关闭"
    : action === "forceStop"
      ? "强制关闭"
      : action === "unloadCache"
        ? "仍要卸载缓存"
        : "仍要卸载";

const confirmTitleFor = (action: ComfyuiConfirmAction | null): string =>
  action === "stop"
    ? "关闭 ComfyUI？"
    : action === "forceStop"
      ? "强制关闭 ComfyUI？"
      : action === "unloadCache"
        ? "卸载模型和执行缓存？"
        : "卸载模型？";

/* 文案按动作区分后果；有任务在跑时先报数量。 */
const confirmDescriptionFor = (
  action: ComfyuiConfirmAction | null,
  queueRunning: number,
  queuePending: number,
): string => {
  const queueTotal = queueRunning + queuePending;
  if (action === "stop") {
    return `${
      queueTotal > 0
        ? `ComfyUI 队列里还有 ${String(queueRunning)} 条在跑、${String(queuePending)} 条排队；关闭会中断它们。`
        : "关闭会中断正在进行的生成。"
    }已生成的文件不受影响，之后可以重新启动。`;
  }
  if (action === "forceStop") {
    return `${
      queueTotal > 0
        ? `ComfyUI 队列里还有 ${String(queueRunning)} 条在跑、${String(queuePending)} 条排队；`
        : ""
    }强制关闭会终止已确认的 ComfyUI 进程树（包括非本应用启动的实例），正在进行的生成会中断；已生成的文件不受影响。只有能定位监听进程时才会执行，来源无法确认时会说明原因。`;
  }
  if (action === "unloadCache") {
    return "卸载模型和执行缓存会释放显存与执行缓存；后续任务需要重新加载并重新编译，首次生成会明显变慢。";
  }
  return "卸载模型会释放显存；后续任务需要重新加载模型，首次生成可能变慢。";
};

/** 破坏性动作的二次确认弹窗（关闭会中断生成，卸载会释放显存 / 执行缓存）。 */
export const ComfyuiConfirmDialog = ({
  action,
  onClose,
  onConfirm,
  pending,
  queuePending,
  queueRunning,
}: {
  action: ComfyuiConfirmAction | null;
  onClose: () => void;
  onConfirm: () => void;
  pending: boolean;
  queuePending: number;
  queueRunning: number;
}) => (
  <ConfirmDialog
    confirmLabel={confirmLabelFor(action)}
    danger
    description={confirmDescriptionFor(action, queueRunning, queuePending)}
    onClose={onClose}
    onConfirm={onConfirm}
    open={action !== null}
    pending={pending}
    title={confirmTitleFor(action)}
  />
);
