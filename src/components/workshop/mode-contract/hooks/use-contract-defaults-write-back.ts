"use client";

/* ── 「交回代码库」的写回编排（规范 §17.2 第②层：视图不碰 tRPC）────────
 * 把生效注册表压成基线全文写回本机检出（服务端护栏见 mode-contract.server 的
 * `saveModeContractDefaults`：仅开发检出生效、内容相同跳过、原子写）。 */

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
  write: () => void;
  /** 「已写回本机检出」钉在写回那一刻的生效值上（按引用比对）：生效值一变
   *  （又改了契约并保存），这个身份就对不上 —— 读数自动回到差值档。 */
  written: boolean;
};

export function useContractDefaultsWriteBack(
  stored: ReadonlyArray<ModeContract>,
): ContractDefaultsWriteBack {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [writtenFor, setWrittenFor] = useState<ReadonlyArray<ModeContract> | null>(null);
  const writeBack = useMutation(
    trpc.llm.modeContractDefaultsSave.mutationOptions({
      onSuccess: async () => {
        /* 写回基线后立刻刷新两层读数：接下来「与基线不同」的差值才归零。 */
        await queryClient.invalidateQueries({ queryKey: trpc.llm.modeContractsGet.queryKey() });
        setWrittenFor(stored);
      },
    }),
  );
  return {
    error: writeBack.error === null ? null : errorText(writeBack.error, "写回基线失败"),
    pending: writeBack.isPending,
    written: writtenFor !== null && writtenFor === stored,
    write: () => {
      writeBack.mutate({ contracts: [...stored] });
    },
  };
}
