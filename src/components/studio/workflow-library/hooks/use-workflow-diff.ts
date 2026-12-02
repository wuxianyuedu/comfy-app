"use client";

// ── 工作流对比：逻辑层（规范 17 §17.2 第②层）────────────────────────────
// 差异由服务端 `workflow.diff` 用唯一纯函数算好；这里只负责取数与目标选择。
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useTRPC, type RouterOutputs } from "~/trpc/react";

type DiffResult = RouterOutputs["workflow"]["diff"];

export type WorkflowDiffVariant = {
  id: string;
  name: string;
  source: "disk" | "official" | "cloud";
};

export type WorkflowDiffController = {
  diff: DiffResult | undefined;
  error: string | null;
  loading: boolean;
  setTargetId: (id: string | undefined) => void;
  targetId: string | undefined;
  /** 同名工作流的全部其他版本（磁盘 / 官方 / 云端，#5634）。 */
  variants: Array<WorkflowDiffVariant> | undefined;
};

export function useWorkflowDiff(id: string): WorkflowDiffController {
  const trpc = useTRPC();
  const [targetId, setTargetId] = useState<string | undefined>(undefined);
  const query = useQuery(
    trpc.workflow.diff.queryOptions(
      { id, ...(targetId === undefined ? {} : { targetId }) },
      { enabled: id !== "" },
    ),
  );
  const error = useMemo(() => {
    if (!query.isError) {
      return null;
    }
    return query.error instanceof Error ? query.error.message : "差异读取失败";
  }, [query.error, query.isError]);
  return {
    diff: query.data,
    error,
    loading: query.isPending,
    setTargetId,
    targetId,
    variants: query.data?.variants,
  };
}
