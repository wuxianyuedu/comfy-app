"use client";

/* ── 「交回代码库」的写回编排（规范 §17.2 第②层：视图不碰 tRPC）────────
 * 把要写回的基线全文写回本机检出（服务端护栏见 mode-contract.server 的
 * `saveModeContractDefaults`：仅开发检出生效、内容相同跳过、原子写）。
 * 面板按当前模式组装 payload：只把当前模式的变化带进基线，其它模式保持原样。 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { errorText } from "~/lib/error-message";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { useTRPC } from "~/trpc/react";

export type ContractDefaultsWriteBack = {
  /** 写回失败的人话（null = 没有失败）。 */
  error: string | null;
  /** 写回请求在途。 */
  pending: boolean;
  write: (contracts: ReadonlyArray<ModeContract>, key: string) => void;
  /** 最近一次写回成功时对应的内容指纹（界面据此提示「已写回本机检出」）。 */
  writtenKey: string | null;
};

export function useContractDefaultsWriteBack(): ContractDefaultsWriteBack {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [writtenKey, setWrittenKey] = useState<string | null>(null);
  const writeBack = useMutation(
    trpc.llm.modeContractDefaultsSave.mutationOptions({
      onSuccess: async () => {
        /* 写回基线后立刻刷新两层读数：接下来「与基线不同」的差值才归零。 */
        await queryClient.invalidateQueries({ queryKey: trpc.llm.modeContractsGet.queryKey() });
      },
    }),
  );
  return {
    error: writeBack.error === null ? null : errorText(writeBack.error, "写回基线失败"),
    pending: writeBack.isPending,
    writtenKey,
    write: (contracts, key) => {
      setWrittenKey(null);
      writeBack.mutate(
        { contracts: [...contracts] },
        {
          onSuccess: () => {
            setWrittenKey(key);
          },
        },
      );
    },
  };
}
