"use client";

// 画布节点预览的「对外参数映射」编排（从 WorkflowCanvasNodePreview 拆出）：
// 参数连线、参考图数组、封装状态、对外参数 / 输出卡片与尺寸来源开关的派生
// 与写回都收在这里，视图只消费返回值（规范 §17.2 ②层）。

import { useCallback, useMemo } from "react";

import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { deriveLibraryOutputCards, deriveLibraryParamCards } from "../workflow-library-param-cards";

import { useOutputWiring } from "./use-output-wiring";
import { useParamWiring } from "./use-param-wiring";
import { useReferenceImageArray } from "./use-reference-image-array";
import { useSizeSource } from "./use-size-source";
import { useWorkflowEncapsulation } from "./use-workflow-encapsulation";

export function useWorkflowCanvasNodePreviewMapping({
  clearFailure,
  effectiveMode,
  groupedKeys,
  onPatchParamMap,
  paramMap,
  workflowIO,
}: {
  /** 清掉上一次运行失败态：改输入值或改落点都算「采取了行动」。 */
  clearFailure: () => void;
  effectiveMode: string | null;
  groupedKeys: ReadonlySet<string>;
  onPatchParamMap?: ((next: Record<string, unknown>) => void | Promise<void>) | undefined;
  paramMap?: Record<string, unknown> | undefined;
  workflowIO: WorkflowIOMap | null;
}) {
  const { contracts: storedContracts, save: saveModeContracts } = useModeContracts();

  /* 映射编辑编排：本地 overlay + 落库。没有 `onPatchParamMap`（只读消费方）时
   * 仍然派生正确的落点，只是拖不动。 */
  const handlePatchParamMap = useCallback(
    (next: Record<string, unknown>) => {
      clearFailure();
      return onPatchParamMap?.(next);
    },
    [clearFailure, onPatchParamMap],
  );
  const wiring = useParamWiring({
    paramMap: paramMap ?? {},
    mode: effectiveMode,
    onPatchParamMap: handlePatchParamMap,
  });
  /* 重置 / 连线回调只依赖这些稳定的方法引用（内联箭头会击穿画布层 memo）。 */
  const { connect: connectParam, resetMany: resetParamWires } = wiring;
  /* 参考图数组编排（§17.2 ②层）：生效契约、连线追加槽位、写回契约与失败提示
   * 都收在 hook 里；视图只消费返回值，避免本组件长成巨型函数（§12.13）。 */
  const refArray = useReferenceImageArray({
    connect: connectParam,
    contracts: storedContracts,
    effectiveMode,
    io: workflowIO,
    paramMap: wiring.effectiveParamMap,
    resetMany: resetParamWires,
    saveContracts: saveModeContracts,
  });
  const { contractEntries, effectiveContractIds, notice, onConnect, paramEntries, resetParam } =
    refArray;
  /* 契约口的「必填 / 可选 + 落点状态」：卡片列每张卡挂徽标（随模式契约，与列表行 /
   * 模式契约编辑器同一份判据），必填口没落点再追加红「未落点」。判据与彼时的一览行
   * 同源（`useWorkflowEncapsulation` 的 targetIoKey），落点本体仍由连线表达。 */
  const encapsulation = useWorkflowEncapsulation({
    mode: effectiveMode,
    io: workflowIO,
    paramMap: wiring.effectiveParamMap,
  });
  const contractStatusById = useMemo(() => {
    const map: Record<string, { required: boolean; resolved: boolean }> = {};
    for (const entry of encapsulation.status.entries) {
      map[entry.id] = { required: entry.required, resolved: entry.targetIoKey !== null };
    }
    return map;
  }, [encapsulation.status.entries]);
  /* 本地 overlay 已经并入 wiring 内部的生效 paramMap，但卡片列与连线要读的
   * 是同一份 —— 故把 overlay 之后的 paramMap 回传给派生。 */
  const paramCards = useMemo(
    () =>
      deriveLibraryParamCards({
        io: workflowIO,
        paramMap: wiring.effectiveParamMap,
        mode: effectiveMode,
        groupedKeys,
        /* 卡片列的口子清单与上面那份**同一份**（用户改过契约的模式必须按改过的
         *  清单列 —— 用内置默认会多列出契约里没有的口，见 `deriveLibraryParamCards`）。 */
        contractIds: effectiveContractIds,
      }),
    [workflowIO, wiring.effectiveParamMap, effectiveMode, groupedKeys, effectiveContractIds],
  );
  /* ── 对外输出参数（右列）──
   * 与左列对称：左列是「对外要什么 → 落到哪一行」，右列是「对外给什么 →
   * 从哪一行取值」。输出不参与**运行期**映射（没有 `source` 键空间），但它
   * 从哪一行取值是作者能改的：拖圆点写 `paramMap.output.mode:<模式>`，卡片头
   * ↺ 恢复默认 —— 手势与落库都经 `useOutputWiring`。 */
  const outputCards = useMemo(
    () =>
      deriveLibraryOutputCards({
        io: workflowIO,
        paramMap: wiring.effectiveParamMap,
        mode: effectiveMode,
      }),
    [workflowIO, wiring.effectiveParamMap, effectiveMode],
  );
  const outputWiring = useOutputWiring({
    workflowIO,
    effectiveMode,
    onPatchParamMap,
    outputCards,
    effectiveParamMap: wiring.effectiveParamMap,
    commitParamMap: wiring.commitParamMap,
  });

  const { onSizeSourceChange, sizeSource } = useSizeSource({
    commitParamMap: wiring.commitParamMap,
    contractInputs: encapsulation.contractIds,
    contractSizeSource: encapsulation.contractSizeSource,
    effectiveMode,
    effectiveParamMap: wiring.effectiveParamMap,
  });

  /* 删除一条映射线：按命名空间分派到左列 / 右列的 disconnect。 */
  const disconnectParam = wiring.disconnect;
  const disconnectOutput = outputWiring.disconnect;
  const onDeleteWire = useCallback(
    (namespace: "param" | "output", entryId: string) => {
      if (namespace === "param") {
        disconnectParam(entryId);
      } else {
        disconnectOutput(entryId);
      }
    },
    [disconnectParam, disconnectOutput],
  );

  return {
    contractEntries,
    contractStatusById,
    effectiveParamMap: wiring.effectiveParamMap,
    notice,
    onConnect,
    onConnectOutput: outputWiring.connect,
    onDeleteWire,
    onResetOutput: outputWiring.reset,
    onResetParam: resetParam,
    onSizeSourceChange,
    outputCards,
    paramCards,
    paramEntries,
    sizeSource,
  };
}
