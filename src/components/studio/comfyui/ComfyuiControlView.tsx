"use client";

/**
 * 侧栏「ComfyUI」页 · 第③层（纯视图，规范 17 §17.2）。
 * 两段顺序即读屏顺序：当前状态 → 启动日志。这一页的主角就是这两样：
 * 日志区弹性铺满剩余高度（fill）。
 * 启动路径 / 安装形态的完整出口在「设置 → 创作后端」，本页不重复；
 * 屏名由 PageHeader 的 srTitle 给读屏。 */

import { useState } from "react";

import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems.tsx";
import { PageHeader } from "~/components/ui/page-header";
import { SettingsCard } from "~/components/ui/settings-card";
import { RuntimeLogBox } from "~/components/studio/logs/RuntimeLogBox";

import type { ComfyuiControlController } from "./hooks/use-comfyui-control";
import {
  comfyConfigHint,
  comfyExternalInstanceNotice,
  comfyStatusParts,
  isComfyBusy,
} from "./comfyui-control-config";
import {
  ComfyuiActionErrorBanner,
  ComfyuiConfigHintBanner,
  ComfyuiConfirmDialog,
  ComfyuiExternalInstanceNotice,
  ComfyuiRefreshAction,
  ComfyuiStatusActions,
  ComfyuiStatusSummary,
  type ComfyuiConfirmAction,
} from "./ComfyuiControlViewParts";

export const ComfyuiControlView = ({ c }: { c: ComfyuiControlController }) => {
  /* 破坏性动作的二次确认：关闭会中断生成，卸载会释放显存 / 执行缓存。
   * 弹窗保持到动作落地（pending 转 spinner），不点一下就把确认框收掉。 */
  const [confirmAction, setConfirmAction] = useState<ComfyuiConfirmAction | null>(null);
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
   * 快照，各传各的必然会有一处漏掉某面旗。 */
  const flags = {
    starting: c.starting,
    stopping: c.stopping,
    opening: c.opening,
  };
  const busy = isComfyBusy(c.status, flags);
  const running = c.status?.up === true;
  /* 状态查询本身失败：既不能断言「未运行」（那会让用户去起第二个实例），
   * 也要禁用「启动 ComfyUI」——此刻连「有没有在跑」都不知道。 */
  const unreachable = c.statusError !== null;
  const configHint = comfyConfigHint(c.instance);
  const statusParts = comfyStatusParts(c.status, flags, unreachable);
  /* 提示条判据收在 config：视图只渲染，不自拼文案。 */
  const externalInstanceNotice = comfyExternalInstanceNotice(running, c.log.sessions[0]);

  return (
    /* 弹性列（min-h-full）：内容不足一屏时「运行日志」吃满剩余高度（重设计稿），
       超过一屏时整列照常滚动 —— 滚动锚仍是 DocumentFrame 的 document-scroll 层。 */
    <DocumentFrame
      className="flex min-h-full flex-col px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="medium"
    >
      {/* 屏名由页签给出，页头的可见标题那一行收掉。 */}
      <PageHeader srTitle={pageHeaderTitle("comfyui")} />

      {/* 状态刷新挂顶栏：状态本身事件驱动（变化即推），这颗按钮是「我不信刚才那一
          拍，立刻再问一次」的出口 —— 与队列/历史那边同款。 */}
      <ComfyuiRefreshAction
        onRefresh={() => {
          void c.refreshStatus();
        }}
      />

      {/* 标题与正文之间的留白收紧（用户反馈）：覆盖 SettingsCard 的默认节奏：
          根 gap 16→8、标题行 pb 12→8、正文 pt 16→12。 */}
      <SettingsCard
        className="gap-2 [&_[data-slot=card-content]]:pt-3 [&_[data-slot=card-header]]:pb-2"
        title="运行状态"
      >
        {/* 纵向三行：状态句 → 地址 → 按钮排。不再共用一条会互相挤压的 flex 行 ——
            按钮多，一挤就把状态句裁出省略号。 */}
        <div className="mb-3 flex flex-col gap-2">
          <ComfyuiStatusSummary
            flags={flags}
            running={running}
            status={c.status}
            statusError={c.statusError}
            statusParts={statusParts}
            unreachable={unreachable}
          />
          <ComfyuiStatusActions
            busy={busy}
            c={c}
            onAskConfirm={setConfirmAction}
            running={running}
            runningHint={runningHint}
            unreachable={unreachable}
          />
        </div>

        <ComfyuiActionErrorBanner
          error={c.lastActionError}
          onRetry={() => {
            void c.retryLastAction();
          }}
        />

        {/* 未配置路径：说清后果 + 给出**唯一**能改它的地方。不做成禁用但不解释的
            按钮 —— 那种形态下用户只会反复点它。 */}
        <ComfyuiConfigHintBanner hint={configHint} />

        {/* 按什么启动的说明已撤掉：安装形态 / 启动路径的完整出口在
            「设置 → 创作后端」，本页不再重复一遍。 */}
      </SettingsCard>

      {/* 破坏性动作二次确认：文案按动作区分后果；有任务在跑时先报数量。 */}
      <ComfyuiConfirmDialog
        action={confirmAction}
        onClose={closeConfirm}
        onConfirm={runConfirmed}
        pending={c.stopping || c.freeing}
        queuePending={c.queuePending}
        queueRunning={c.queueRunning}
      />

      {/* 外部拉起的实例无 stdout 捕获：提示条与配置缺失提示同款样式。 */}
      <ComfyuiExternalInstanceNotice notice={externalInstanceNotice} />

      {/* 启动日志：启动期间每秒跟随 log/services/comfyui-runtime.log，让「正在启动…」
          不再是个黑盒（硬规则 4 的用户可见出口）。右上角的下拉按「每次启动」切换
          （服务端按会话横幅切分），全屏按钮铺满标题行下方的内容区。
          这一页的主角就是「运行状态 + 日志」：日志区弹性铺满剩余高度。 */}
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
};
