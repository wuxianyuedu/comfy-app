"use client";

/* ── 画布节点预览的「就地生成」运行器 ──
 * 「提交 → SSE → 进度 → 产物 → 终态」是一条完整状态机，不是 UI：相位、结果图与
 * 两条订阅路径都收在这里，视图只读相位渲染。发起路径（executeRun）与恢复路径
 * （useWorkflowRunResume）共用**同一组回调** —— 此前各写一份，节流/产物捕获/
 * 终态迁移逐字相同，收成一份后行为不可能再分叉。 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createThrottleGate } from "~/components/ui/use-throttled-progress";
import { errorMessage } from "~/lib/error-message";
import { getSizePresetTable } from "~/lib/media/size-preset-store";
import { startLocalGenerate, type TaskProgressNode } from "~/lib/workshop/generation-client";
import type { SavedOutput } from "~/lib/workshop/api-channel-shared";
import {
  applyParamMapping,
  buildParamEntries,
  parseParamMapping,
} from "~/lib/workflow/workflow-param-mapping";
import { appendWorkflowRunLog, registerWorkflowRun } from "~/lib/workflow/workflow-run-store";
import {
  toWorkflowInputsPayload,
  type WorkflowIOMap,
} from "~/components/studio/workflow/workflow-io.ts";
import { seedModeOverrides } from "~/components/studio/project-canvas/CanvasNode/helpers";

import {
  useWorkflowRunResume,
  watchWorkflowRun,
  type WorkflowRunHandlers,
} from "./use-workflow-run-resume";

export type Phase =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "running"; node?: TaskProgressNode; pct: number }
  | { kind: "done"; results: Array<SavedOutput> }
  | { kind: "failed"; message: string };

/** 当前时间戳（毫秒）。抽成模块级函数而不是在组件体里直接 `Date.now()`：
 *  React 纯度检查会顺着组件作用域内的调用点判「渲染期调用了非纯函数」，而这里
 *  只在**点击运行的事件回调**里执行。统一取时间也方便测试打桩。 */
function nowMs(): number {
  return Date.now();
}

/** 发起一次运行所需的全部参数（容器组装；运行器只管状态机与订阅）。 */
type RunPayload = {
  effectiveMode: string | null;
  /** 载荷按**映射表**组装（不是裸的「暴露 pin 全量下发」）——
   *  生效映射（含本地 overlay）由容器的 `useParamWiring` 持有。 */
  effectiveParamMap: Record<string, unknown>;
  /** 调试用的部分执行目标（comfy-cli `--output-node-ids`）：只跑这些输出节点
   *  及其依赖子图。空 / 缺省 = 整图执行。 */
  outputNodeIds?: Array<string>;
  seedModes: Record<string, string>;
  taskType: string;
  values: Record<string, unknown>;
  workflowId: string;
  workflowIO: WorkflowIOMap | null;
  workflowName: string;
};

/** 组装运行期载荷并提交到本机生成，订阅 SSE 直到落定。
 *
 *  seed「控件后行为」与画布运行同源；映射还没就绪时退回原路径
 *  （直接把表单值打包成 inputs，由 ComfyUI 侧工作流自带默认值兜底）。 */
async function executeRun(
  payload: RunPayload,
  run: {
    handlers: WorkflowRunHandlers;
    /** 登记本次 SSE 订阅的 closer（ISSUE #3912）：组件卸载时由 effect 撤掉，
     *  不再让订阅存活到任务终态。 */
    registerCloser: (closer: () => void) => void;
    setPhase: (p: Phase) => void;
  },
) {
  const {
    workflowId,
    workflowName,
    taskType,
    workflowIO,
    effectiveMode,
    values,
    effectiveParamMap,
    seedModes,
  } = payload;
  const { setPhase, handlers, registerCloser } = run;
  setPhase({ kind: "starting" });
  try {
    const mapped = workflowIO
      ? applyParamMapping({
          io: workflowIO,
          entries: buildParamEntries(workflowIO, {
            mode: effectiveMode,
          }),
          mapping: parseParamMapping(effectiveParamMap),
          mode: effectiveMode,
          /* 档位反解与正向换算同源：同一份本机生效表（ISSUE #4099）。 */
          table: getSizePresetTable(),
          values,
        })
      : null;
    const workflowInputs =
      mapped && mapped.inputs.length > 0
        ? mapped.inputs
        : toWorkflowInputsPayload(workflowIO ?? undefined, values);
    const cagInputs = seedModeOverrides(workflowIO ?? null, seedModes);
    const taskId = await startLocalGenerate({
      workflow: workflowId,
      workflowInputs: [...workflowInputs, ...cagInputs],
      /* 部分执行（调试）：非空才带上，缺省整图。 */
      ...(payload.outputNodeIds && payload.outputNodeIds.length > 0
        ? { outputNodeIds: payload.outputNodeIds }
        : {}),
    });
    setPhase({ kind: "running", pct: 0 });
    registerWorkflowRun({
      taskId,
      workflowId,
      workflowName,
      taskType,
      startedAt: nowMs(),
      status: "running",
      source: "canvas-node",
    });
    await new Promise<void>((resolve) => {
      /* onSettled 在共享回调里只做终态迁移；发起路径还要借此结束本次
       * await（恢复路径没有这一层等待），所以在这里包一层。 */
      const closer = watchWorkflowRun(taskId, {
        ...handlers,
        onSettled: (id, result) => {
          handlers.onSettled(id, result);
          resolve();
        },
      });
      registerCloser(closer);
    });
  } catch (error) {
    setPhase({ kind: "failed", message: errorMessage(error, String(error)) });
  }
}

/**
 * 生成运行的相位状态机（供 <WorkflowCanvasNodePreview> 使用）。@param enabled 除「已在运行」外的可运行条件（只读 / 必填未填 / 不在「实际使用」
 * 页签）；最终 `canRun = enabled && !running`。@returns `startRun` 发起一次运行；
 * 载荷由容器组装，避免容器侧派生倒灌进本 hook（会与 `useParamWiring` 依赖成环）。
 */
export function useGenerationRunner(params: { enabled: boolean; workflowId: string }) {
  const { workflowId, enabled } = params;
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  /* 节点相位的节流闸门（`~/components/ui/use-throttled-progress`）。
   * 发起与恢复两条订阅路径共用同一个闸门 —— 按任务分窗，不会互相挤掉。 */
  const progressGate = useRef(createThrottleGate());
  /* 发起路径在跑的 SSE 订阅 closer（ISSUE #3912）：executeRun 里
   * watchWorkflowRun 返回的 closer 由此登记，卸载时撤掉，生成中切走页签
   * 不再让 EventSource 存活到任务终态（持续打日志、占用同源连接）。 */
  const activeCloserRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      activeCloserRef.current?.();
      activeCloserRef.current = null;
    };
  }, []);
  const [results, setResults] = useState<Array<SavedOutput>>([]);
  // onOutput 与 onSettled 都来自同一 SSE 闭包，state 读取会拿到渲染期旧值——
  // 用 ref 保证 onSettled 能看到 onOutput 刚写入的结果。
  const resultsRef = useRef<Array<SavedOutput>>([]);

  /* 用户修改输入值或对外参数连线后，上一次失败的 banner/状态点应自动清空，
   *  让「用此工作流生成」按钮回到可再次点击的 idle 状态。失败态只保留到用户
   *  采取行动前，避免「已经改过了还是显示失败」的错觉。 */
  const clearFailure = useCallback(() => {
    setPhase((p) => (p.kind === "failed" ? { kind: "idle" } : p));
  }, []);

  /* 发起与恢复共用的 SSE 回调（见文件头）。 */
  const handlers = useMemo<WorkflowRunHandlers>(
    () => ({
      onProgress: (taskId, pct, node) => {
        /* 高频回调：按任务节流（规范 16 §16.2.4.68）。 */
        if (!progressGate.current.allow(taskId)) {
          return;
        }
        setPhase({ kind: "running", pct, ...(node ? { node } : {}) });
      },
      onLog: (taskId, entry) => {
        appendWorkflowRunLog(taskId, entry);
      },
      onOutput: (_taskId, output) => {
        if (!output.url) {
          return;
        }
        setResults((prev) => {
          if (prev.some((item) => item.url === output.url && item.kind === output.kind)) {
            return prev;
          }
          const next = [...prev, output];
          resultsRef.current = next;
          return next;
        });
      },
      onSettled: (_taskId, result) => {
        if (result.ok) {
          setPhase({
            kind: "done",
            results: resultsRef.current,
          });
        } else {
          setPhase({ kind: "failed", message: result.message ?? "生成失败" });
        }
      },
    }),
    [],
  );

  /* 重开窗口 / 切回本页签时的运行视角恢复：还在跑就重订阅 SSE（服务端回放
   * 补齐历史帧），已完成直接恢复产物、已失败恢复原因。**三态都要恢复** ——
   * 此前这里只认「还在跑」那一支，于是生成结束后切回来，产物与终态双双丢失
   * （用户实测：「生成结束后也看不到产出内容」）。不自动弹全屏日志（避免
   * 打断用户），由用户点「执行日志」查看。 */
  useWorkflowRunResume({
    workflowId,
    source: "canvas-node",
    handlers,
  });

  const running = phase.kind === "running" || phase.kind === "starting";
  const canRun = enabled && !running;

  const startRun = useCallback(
    (payload: RunPayload) => {
      resultsRef.current = [];
      setResults([]);
      void executeRun(payload, {
        setPhase,
        handlers,
        registerCloser: (closer) => {
          activeCloserRef.current = closer;
        },
      });
    },
    [handlers],
  );

  return { phase, running, canRun, results, startRun, clearFailure };
}
