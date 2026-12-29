"use client";

// ── 「一条工作流在工坊视角下的封装状态」取数收口（规范 17 §17.2 第②层）──────
// 契约口清单与必备口都读 `useModeContracts()` 的**生效注册表**（本机覆盖逐模式
// 压过项目默认），与模式契约编辑器、远端适配器、实际生成链路同一份口径。
// 此前列表行徽标自己调 `deriveEncapsulationStatus` 时没传契约口径，回落内置
// 默认 —— 用户改过的契约在列表行不生效，与详情页签各说各话（ISSUE #4113）。
// 列表行与详情「编辑对外参数」卡片列现在同用这一个 hook，别再各写一份取数。

import { useMemo } from "react";

import { upperToken } from "~/lib/upper-token";
import { referenceLoaderMax } from "~/lib/workshop/reference-loader-binding";
import { referenceSlotOf } from "~/lib/workshop/workflow-encapsulation";
import {
  modeContractEntries,
  requiredInputsFor,
  type ContractEntryDisplay,
} from "~/lib/workshop/model-mode-contract";
import type { ModeContract } from "~/lib/workshop/mode-contract-shape";
import {
  deriveEncapsulationStatus,
  type EncapsulationStatus,
} from "~/lib/workshop/workshop-encapsulation-status";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";

export type WorkflowEncapsulation = {
  /** 该模式生效的契约口清单（含作者自定义的口）。 */
  contractEntries: Array<ContractEntryDisplay>;
  /** 契约口 id 清单（流程测试组载荷用）。 */
  contractIds: Array<string>;
  /** 模式契约声明的尺寸来源（模式级默认；null = 没声明）。 */
  contractSizeSource: SizeSource | null;
  /** 该模式的必备口（随模式契约配置）。 */
  requiredInputs: Array<string>;
  /** 封装状态派生（逐口落点 / 缺口 / ready）。 */
  status: EncapsulationStatus;
};

export function useWorkflowEncapsulationFromContracts(
  args: {
    io: WorkflowIOMap | null | undefined;
    mode: string | null | undefined;
    paramMap: Record<string, unknown> | null | undefined;
  },
  contracts: Array<ModeContract>,
): WorkflowEncapsulation {
  const { mode, io, paramMap } = args;
  const contractEntries = useMemo(() => modeContractEntries(mode, contracts), [mode, contracts]);
  /* 参考图上限：这条工作流实际最多使用 N 张参考图——契约口里
   * 序号超出上限的参考图槽位不进封装视图（装载页签 / 详情卡片列一致）。
   * 未配置 = 不设限，跟随模式契约的槽位数。 */
  const referenceCap = referenceLoaderMax(paramMap);
  const effectiveEntries = useMemo(
    () =>
      referenceCap === null
        ? contractEntries
        : contractEntries.filter(
            (entry) => referenceSlotOf(entry.id) < 0 || referenceSlotOf(entry.id) < referenceCap,
          ),
    [contractEntries, referenceCap],
  );
  const contractIds = useMemo(() => effectiveEntries.map((entry) => entry.id), [effectiveEntries]);
  const requiredInputs = useMemo(
    () =>
      requiredInputsFor({
        inputs: contractIds,
        required: contracts.find((c) => c.mode === upperToken(mode))?.required,
      }),
    [contractIds, mode, contracts],
  );
  /* 模式契约声明的尺寸来源（模式级默认）：命令封装状态 / 尺寸卡据此把尺寸口当派生口。 */
  const contractSizeSource = useMemo(
    () => contracts.find((c) => c.mode === upperToken(mode))?.sizeSource,
    [contracts, mode],
  );
  const status = useMemo(
    () =>
      deriveEncapsulationStatus({
        contractSizeSource,
        io,
        paramMap,
        mode,
        contractEntries: effectiveEntries,
        requiredInputs,
      }),
    [contractSizeSource, io, paramMap, mode, effectiveEntries, requiredInputs],
  );
  return {
    contractEntries: effectiveEntries,
    contractIds,
    contractSizeSource: contractSizeSource ?? null,
    requiredInputs,
    status,
  };
}

export function useWorkflowEncapsulation(args: {
  io: WorkflowIOMap | null | undefined;
  mode: string | null | undefined;
  paramMap: Record<string, unknown> | null | undefined;
}): WorkflowEncapsulation {
  const { contracts } = useModeContracts();
  return useWorkflowEncapsulationFromContracts(args, contracts);
}
