"use client";

/**
 * 侧栏「ComfyUI」页 · 第③层（纯视图，规范 17 §17.2）。
 * 两段顺序即读屏顺序：当前状态 → 启动日志。这一页的主角就是这两样：
 * 日志区弹性铺满剩余高度（fill）。
 * 启动路径 / 安装形态的完整出口在「设置 → 创作后端」，本页不重复（用户反馈 #4710）；
 * 屏名由 PageHeader 的 srTitle 给读屏。 */

import { useState } from "react";
import { ArrowRight, RefreshCcw } from "lucide-react";

import { emitAppEvent } from "~/lib/app-events";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { ViewActions } from "~/components/studio/ViewActions";
import { StatusDot } from "~/components/ui/status-dot";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { PageHeader } from "~/components/ui/page-header";
import { SettingsCard } from "~/components/ui/settings-card";
import { Hint } from "~/components/ui/hint";
import { RuntimeLogBox } from "~/components/studio/logs/RuntimeLogBox";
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
import {
  comfyConfigHint,
  comfyDotState,
  comfyDotTitle,
  comfyExternalInstanceNotice,
  comfyStatusParts,
  isComfyBusy,
} from "./comfyui-control-config";

type ConfirmAction = "stop" | "forceStop" | "unload" | "unloadCache";

export function ComfyuiControlView({ c }: { c: ComfyuiControlController }) {
  /* 破坏性动作的二次确认（#5818）：关闭会中断生成，卸载会释放显存 / 执行缓存。
   * 弹窗保持到动作落地（pending 转 spinner），不点一下就把确认框收掉。 */
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const queueTotal = c.queueRunning + c.queuePending;
  const runningHint =
    c.queueRunning > 0
      ? `当前有 ${String(c.queueRunning)} 条在跑${c.queuePending > 0 ? ` · ${String(c.queuePending)} 条排队` : ""}`
      : c.queuePending > 0
        ? `当前有 ${String(c.queuePending)} 条排队`
        : null;
  const closeConfirm = () => {
    setConfirmAction(null);
  };
  const runConfirmed = () => {
    if (confirmAction === "stop") {
      void c.stopComfy().finally(closeConfirm);
      return;
    }
    if (confirmAction === "forceStop") {
      void c.stopComfy({ force: true }).finally(closeConfirm);
      return;
    }
    if (confirmAction === "unload") {
      void c.unloadModels().finally(closeConfirm);
      return;
    }
    if (confirmAction === "unloadCache") {
      void c.unloadModelsWithCache().finally(closeConfirm);
    }
  };
  /* 三个进行态收成一份：三处派生（圆点 / 状态文案 / 按钮禁用）读的是同一份
   * 快照，各传各的必然会有一处漏掉某面旗（ISSUE #423 的形态）。 */
  const flags = {
    starting: c.starting,
    stopping: c.stopping,
    opening: c.opening,
  };
  const busy = isComfyBusy(c.status, flags);
  const running = c.status?.up === true;
  /* 状态查询本身失败（#6096）：既不能断言「未运行」（那会让用户去起第二个实例），
   * 也要禁用「启动 ComfyUI」——此刻连「有没有在跑」都不知道。 */
  const unreachable = c.statusError !== null;
  const configHint = comfyConfigHint(c.instance);
  const statusParts = comfyStatusParts(c.status, flags, unreachable);
  /* 提示条判据收在 config（#4891 立题、#4959 修正）：视图只渲染，不自拼文案。 */
  const externalInstanceNotice = comfyExternalInstanceNotice(running, c.log.sessions[0]);

  return (
    /* 弹性列（min-h-full）：内容不足一屏时「运行日志」吃满剩余高度（重设计稿），
       超过一屏时整列照常滚动 —— 滚动锚仍是 DocumentFrame 的 document-scroll 层。 */
    <DocumentFrame
      className="flex min-h-full flex-col px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="medium"
    >
      {/* 屏名由页签给出，页头的可见标题那一行收掉（ISSUE #1693）。 */}
      <PageHeader srTitle={pageHeaderTitle("comfyui")} />

      {/* 状态刷新挂顶栏：状态本身事件驱动（变化即推），这颗按钮是「我不信刚才那一
          拍，立刻再问一次」的出口 —— 与队列/历史那边同款。 */}
      <ViewActions>
        <Hint label="立刻再问一次本机后端的状态">
          <Button
            aria-label="刷新 ComfyUI 状态"
            className="border-border text-ink-faint hover:text-ink-bright h-auto gap-1.5 rounded-lg px-3 py-1.5"
            onClick={() => {
              void c.refreshStatus();
            }}
            size="xs"
            variant="outline"
          >
            <RefreshCcw aria-hidden className="size-4" data-icon="inline-start" />
            刷新
          </Button>
        </Hint>
      </ViewActions>

      {/* 标题与正文之间的留白收紧（用户反馈 #4710：标题下空白过大）——
          覆盖 SettingsCard 的默认节奏：根 gap 16→8、标题行 pb 12→8、正文 pt 16→12。 */}
      <SettingsCard
        className="gap-2 [&_[data-slot=card-content]]:pt-3 [&_[data-slot=card-header]]:pb-2"
        title="运行状态"
      >
        {/* 纵向三行：状态句 → 地址 → 按钮排。不再共用一条会互相挤压的 flex 行 ——
            按钮多，一挤就把状态句裁出省略号（用户反馈 #4710 的现场）。 */}
        <div className="mb-3 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            {/* 绿点保留，运行中加呼吸（ISSUE #4631）：「它在跑」要一眼可见，
                但过渡态（busy/probing）不呼吸——那不是稳定状态。 */}
            <StatusDot pulse={running} state={comfyDotState(c.status, flags, unreachable)} />
            {/* 状态行是**活区**（规范 16 §16.2.4）：状态变了自己会刷，读屏得跟着播报。 */}
            <Hint label={unreachable ? c.statusError : comfyDotTitle(c.status)}>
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
          {/* 地址单独一行、`break-all` 不截断 —— 用户反馈 #4710：地址必须显示全。 */}
          {statusParts.url === null ? null : (
            <span className="text-ink-faint pl-4 font-mono text-xs break-all">
              {statusParts.url}
            </span>
          )}
          {/* #5647：当前实例的启动命令行（含解释器与 main.py 路径）——「是谁启动的」
              要能看到证据。端口-only 且进程表定位不到时如实显示「未知」，不编造。 */}
          {running ? (
            <Hint label="当前 ComfyUI 实例的启动命令行">
              <span className="text-ink-faint pl-4 font-mono text-xs break-all select-all">
                {statusParts.commandLine
                  ? `启动命令：${statusParts.commandLine}`
                  : "启动命令：未知（进程表未能定位该实例）"}
              </span>
            </Hint>
          ) : null}
          <div className="flex flex-col gap-3">
            {/* 动作分组（#5939）：主行动 / 生命周期 / 维护分开，避免六枚同排同权重。 */}
            <div className={STATUS_ACTIONS_CLASS}>
              <StatusButton
                disabled={c.opening || (!running && c.status?.probing !== true)}
                onClick={() => {
                  void c.openComfy();
                }}
                variant={running || c.status?.probing === true ? "primary-solid" : "ghost"}
              >
                {c.opening ? "打开中…" : "打开查看"}
              </StatusButton>
              <StatusButton
                disabled={c.browserOpening || (!running && c.status?.probing !== true)}
                onClick={() => {
                  void c.openComfyInBrowser();
                }}
                variant={running || c.status?.probing === true ? "primary-solid" : "ghost"}
              >
                {c.browserOpening ? "打开中…" : "在浏览器打开"}
              </StatusButton>
            </div>

            <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t pt-3">
              <StatusButton
                /* 已配置路径才允许启动：`comfyStart` 会拿库里的路径去 spawn，
                   空路径的失败文案（服务端给的）不如这里提前说清去哪配。
                   #6096：状态读不到（`unreachable`）时也禁用——此刻连「有没有在跑」都不
                   知道，贸然启动可能起第二个实例；先点顶栏「刷新」拿回状态。 */
                disabled={
                  busy || running || unreachable || (!!c.instance && !c.instance.pathConfigured)
                }
                onClick={() => {
                  void c.startComfy();
                }}
                variant={running || c.status?.probing === true ? "ghost" : "primary-solid"}
              >
                {c.starting || c.status?.starting === true ? "启动中…" : "启动 ComfyUI"}
              </StatusButton>
              <StatusButton
                disabled={busy || !running}
                onClick={() => {
                  setConfirmAction("stop");
                }}
                variant="danger"
              >
                {c.stopping || c.status?.stopping === true ? "关闭中…" : "关闭 ComfyUI"}
              </StatusButton>
              <StatusButton
                disabled={busy || !running}
                onClick={() => {
                  setConfirmAction("forceStop");
                }}
                variant="danger"
              >
                强制关闭 ComfyUI
              </StatusButton>
            </div>

            <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t pt-3">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      className="border-border text-ink-muted hover:text-ink-strong h-auto rounded-lg px-3 py-1.5"
                      disabled={busy || c.freeing || !running}
                      size="xs"
                      variant="outline"
                    />
                  }
                >
                  {c.freeing ? "释放中…" : "释放资源"}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    disabled={busy || c.freeing || !running}
                    onClick={() => {
                      setConfirmAction("unload");
                    }}
                  >
                    卸载模型（仅释放模型显存）
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={busy || c.freeing || !running}
                    onClick={() => {
                      setConfirmAction("unloadCache");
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
          </div>
        </div>

        {c.lastActionError ? (
          <div
            className="border-danger/30 bg-danger-soft/40 mb-3 rounded-lg border px-3 py-2"
            role="alert"
          >
            <p className="text-danger-strong text-xs leading-relaxed">
              {c.lastActionError.message}
            </p>
            <p className="text-ink-muted text-2xs mt-1 leading-relaxed">
              可能原因：ComfyUI 未启动、路径/端口配置不正确，或本机服务暂时不可达。
            </p>
            <Button
              className="border-danger/30 text-danger-strong hover:bg-danger-soft mt-2 h-auto gap-1 rounded-lg px-2.5 py-1"
              onClick={() => {
                void c.retryLastAction();
              }}
              size="xs"
              variant="outline"
            >
              重试
            </Button>
          </div>
        ) : null}

        {/* 未配置路径：说清后果 + 给出**唯一**能改它的地方。不做成禁用但不解释的
            按钮 —— 那种形态下用户只会反复点它。 */}
        {configHint !== null && configHint !== "" ? (
          <div className="border-warning/40 bg-warning/10 mb-3 rounded-lg border px-3 py-2">
            <p className="text-warning-strong text-xs leading-relaxed">{configHint}</p>
            <Button
              className="border-warning/40 text-warning-strong hover:bg-warning/10 mt-2 h-auto gap-1 rounded-lg px-2.5 py-1"
              onClick={() => {
                emitAppEvent("workspace:navigate", {
                  view: "settings",
                  /* 落点直接停在「创作后端」那一节（本页文案写的就是
                     「设置 → 创作后端」）：只切视图的话用户还得自己再找一次。 */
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
        ) : null}

        {/* 按什么启动的说明已按用户反馈（#4710）撤掉：安装形态 / 启动路径的
            完整出口在「设置 → 创作后端」，本页不再重复一遍。 */}
      </SettingsCard>

      {/* 破坏性动作二次确认（#5818）：文案按动作区分后果；有任务在跑时先报数量。 */}
      <ConfirmDialog
        confirmLabel={
          confirmAction === "stop"
            ? "仍要关闭"
            : confirmAction === "forceStop"
              ? "强制关闭"
              : confirmAction === "unloadCache"
                ? "仍要卸载缓存"
                : "仍要卸载"
        }
        danger
        description={
          confirmAction === "stop"
            ? `${
                queueTotal > 0
                  ? `ComfyUI 队列里还有 ${String(c.queueRunning)} 条在跑、${String(c.queuePending)} 条排队；关闭会中断它们。`
                  : "关闭会中断正在进行的生成。"
              }已生成的文件不受影响，之后可以重新启动。`
            : confirmAction === "forceStop"
              ? `${
                  queueTotal > 0
                    ? `ComfyUI 队列里还有 ${String(c.queueRunning)} 条在跑、${String(c.queuePending)} 条排队；`
                    : ""
                }强制关闭会终止已确认的 ComfyUI 进程树（包括非本应用启动的实例），正在进行的生成会中断；已生成的文件不受影响。只有能定位监听进程时才会执行，来源无法确认时会说明原因。`
              : confirmAction === "unloadCache"
                ? "卸载模型和执行缓存会释放显存与执行缓存；后续任务需要重新加载并重新编译，首次生成会明显变慢。"
                : "卸载模型会释放显存；后续任务需要重新加载模型，首次生成可能变慢。"
        }
        onClose={closeConfirm}
        onConfirm={runConfirmed}
        open={confirmAction !== null}
        pending={c.stopping || c.freeing}
        title={
          confirmAction === "stop"
            ? "关闭 ComfyUI？"
            : confirmAction === "forceStop"
              ? "强制关闭 ComfyUI？"
              : confirmAction === "unloadCache"
                ? "卸载模型和执行缓存？"
                : "卸载模型？"
        }
      />

      {/* 外部拉起的实例无 stdout 捕获（#4891）：提示条与配置缺失提示同款样式。 */}
      {externalInstanceNotice === null ? null : (
        <div className="border-warning/40 bg-warning/10 mt-6 rounded-lg border px-3 py-2">
          <p className="text-warning-strong text-xs leading-relaxed">{externalInstanceNotice}</p>
        </div>
      )}

      {/* 启动日志：启动期间每秒跟随 log/services/comfyui-runtime.log，让「正在启动…」
          不再是个黑盒（硬规则 4 的用户可见出口）。右上角的下拉按「每次启动」切换
          （服务端按会话横幅切分），全屏按钮铺满标题行下方的内容区。
          这一页的主角就是「运行状态 + 日志」：日志区弹性铺满剩余高度（fill）。 */}
      <RuntimeLogBox
        className="mt-6"
        emptyHint={
          <>
            暂无日志 —— 点「启动 ComfyUI」后这里会实时输出拉起过程（spawn
            参数、模型加载与就绪状态）；也可点「刷新」查看最近一次运行日志。
          </>
        }
        fileName="comfyui-runtime.log"
        fill
        log={c.log}
      />
    </DocumentFrame>
  );
}
