"use client";

import type { StoreApi } from "zustand";
import type {
  WorkflowDetail,
  RawMetaEntry,
  IoRef,
  WorkflowIOParam,
  NodeJsonViewerContextValue,
  WorkflowIODropPosition,
} from "../workflow/workflow-types";
import type { WorkflowIOModeOverride } from "~/lib/workflow/workflow-io-types";
import { isPlainRecord } from "~/lib/is-record";
import { reportStaleStoreAction } from "~/lib/shell/stale-store-notify";

/** 调用 store 实例上的动作，**缺失时降级而非抛错**。实例挂载时创建一次，动作集合是
 *  那一刻取到的函数，而动作是本模块成员、会被 HMR 整体替换：dev server 长开或编辑器
 *  先已挂载时，`getState()` 返回旧实例、可能缺新动作，直接调用抛
 *  `xxx is not a function` → ErrorBoundary 把编辑器降级成错误页。故跳过本次调用并在
 *  `~/lib/stale-store-notify` 弹「重载即可恢复」通知 —— 降级**不得静默**（§10.1 L1）。 */
export function callStoreAction<S extends object>(
  store: StoreApi<S>,
  action: keyof S & string,
  call: (state: S) => void,
): boolean {
  const state = store.getState();
  if (typeof state[action] !== "function") {
    // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
    console.warn(
      `[wf-stores] 动作 ${action} 在当前 store 实例上不存在，已跳过本次调用` +
        `（多为热更新后未重载的陈旧实例，重载页面即恢复）`,
    );
    reportStaleStoreAction("missing-store-action");
    return false;
  }
  call(state);
  return true;
}

export type IOEditActions = {
  /** 批量摘掉所有 IO 条目上给定模式码的覆盖层（modes[mode]）。
   *  模式从工作流 `modes` 列移除后，条目里的覆盖必须跟着清掉，否则这些
   *  无主覆盖会一直跟着 workflowIO 落库往返（页签栏不再显示，纯脏数据）。
   *  返回清理后的 workflowIO 映射；没有任何覆盖命中时返回 null，调用方
   *  据此决定是否需要把清理结果落库。 */
  purgeModeOverrides: (codes: Array<string>) => Record<string, WorkflowIOParam> | null;
  reorderIO: (
    fromKey: string,
    targetKey: string | null,
    position: WorkflowIODropPosition,
    /** 组合参数块整块拖动时带上块内全部 ioKey（尺寸 / 视频），走组变换。 */
    fromKeys?: Array<string>,
  ) => void;
  /** 开关 IO 编辑模式。关闭时**一并关掉 IO 预览**（见下一条的耦合说明）；
   *  打开时不动预览。 */
  setIoEditMode: (on: boolean) => void;
  setIOLabel: (key: string, label: string) => void;
  /** 多模式：写入 / 清除某个参数在某一模式下的覆盖项。
   *  `patch` 为 null 表示删除该模式的覆盖（回到「通用默认值 + 默认可见」）。
   *  与 setIOLabel / toggleIORequired 同路径持久化：下一次 PATCH 整体
   *  workflowIO 时一起落库，无需改表。 */
  setIOModeOverride: (key: string, mode: string, patch: WorkflowIOModeOverride | null) => void;
  /** 开关 IO 预览面板。关闭时**一并退出 IO 编辑模式**：面板消失后再留着勾选框，作者
   *  只剩「看不到结果、只看到选择器」的半截状态；打开时**一并进入编辑模式**，让勾选
   *  框与面板同时可用。两个方向都收在这里，不在视图层手写 setState —— 顶栏与画布按钮
   *  都只调这一个动作（源码级守卫见 `workflow-editor-topbar-config.test.ts`）。 */
  setIoPreviewOpen: (open: boolean) => void;
  /** seed 类参数的「控件后行为」（fixed / increment / decrement / random）。 */
  setIOSeedMode: (key: string, mode: string) => void;
  toggleIO: (ref: IoRef) => void;
  toggleIORequired: (key: string) => void;
};

/** 父级 rawJson 的 `definitions.subgraphs` 表。 */
export function subgraphsOf(parentRawJson: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(parentRawJson)) {
    return undefined;
  }
  const definitions = parentRawJson["definitions"];
  if (!isPlainRecord(definitions)) {
    return undefined;
  }
  const subgraphs = definitions["subgraphs"];
  return isPlainRecord(subgraphs) ? subgraphs : undefined;
}

export type NodeJsonViewerStoreParams = {
  detail: WorkflowDetail | null;
  positions: Record<string, [number, number]> | null;
  rawMetaById: Record<string, RawMetaEntry>;
  subgraphRawContext: { parentRawJson: unknown; subUid: string } | null;
  subgraphStackLength: number;
};

/* 可变查找上下文 —— getNodeJson/getNodeView 每次调用都从 get() 读最新值，
 * 由 Provider 在 params 变化时同步，确保 drill-in 子图视图仍反射最新 detail。 */
export type NodeJsonViewerLookup = {
  detail: WorkflowDetail | null;
  positions: Record<string, [number, number]> | null;
  rawMetaById: Record<string, RawMetaEntry>;
  subgraphRawContext: { parentRawJson: unknown; subUid: string } | null;
  subgraphStackLength: number;
};

export type NodeJsonViewerActions = {
  dismiss: () => void;
  getNodeJson: NodeJsonViewerContextValue["getNodeJson"];
  getNodeView: NodeJsonViewerContextValue["getNodeView"];
  requestShow: NodeJsonViewerContextValue["requestShow"];
};

/* ─── IOEdit store ─── 原先在 wf-editor-inner 用 useState + useCallback 声明、
 * 经 IOEditContext.Provider 下发 ioEditMode / workflowIO / toggleIO 等；现把「状态 +
 * 动作」一起收进 store，消费方按需订阅。注意 `reorderIO` 会 PATCH 服务端、依赖
 * workflowId（故工厂参数携带它）；其余动作（toggleIO / setIOLabel / toggleIORequired /
 * setIOModeOverride / purgeModeOverrides）都是纯状态更新，与其它 30+ 画布 state 解耦。 */
export type IOEditState = {
  ioEditMode: boolean;
  ioPreviewOpen: boolean;
  workflowIO: Record<string, WorkflowIOParam>;
  /** 本地勾选态里的作者重命名（`label`）只由 `setIOLabel` 写入；勾选 / 取消
   *  勾选不再抄画布的显示名进库，因此这里没有「既不是作者命名、又要保留」的
   *  中间态，也不需要任何机器名判定。 */
};
