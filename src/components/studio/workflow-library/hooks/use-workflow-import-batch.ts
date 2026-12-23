"use client";
/* sequential-await: 批量导入按文件顺序处理，便于取消与逐条汇报 */

import { useCallback, useRef, useState } from "react";
import { normalizeNeedle } from "~/lib/list-filter";
import { errorText } from "~/lib/error-message";
import { readFileAsText } from "~/lib/file-io";
import { fixed } from "~/lib/number-format";
import { isRawWorkflowJson } from "~/lib/workflow/workflow-format";
import type { RouterInputs, RouterOutputs } from "~/trpc/react";
import type { MutateAsyncLike } from "./use-workflow-actions";

export type BatchImportStrategy = "skip" | "rename" | "overwrite";
export type BatchImportResult = {
  file: string;
  message: string;
  name: string;
  status: "success" | "failed" | "skipped";
};

/** 同名冲突时按批量策略生成最终名称（skip 由调用处提前处理）。 */
function resolveUniqueName(
  baseName: string,
  known: Set<string>,
  batchStrategy: BatchImportStrategy,
): string {
  if (batchStrategy === "rename") {
    let i = 2;
    while (known.has(`${baseName} (${i})`.toLowerCase())) {
      i += 1;
    }
    return `${baseName} (${i})`;
  }
  // overwrite: 安全起见创建为新副本并标记，避免静默覆盖。
  let i = 2;
  while (known.has(`${baseName}（导入 ${i}）`.toLowerCase())) {
    i += 1;
  }
  return `${baseName}（导入 ${i}）`;
}

export function useWorkflowImportBatch({
  createMut,
  existingNames,
  load,
  setImportErr,
  setImportWarn,
  setShowImport,
  showFileError,
}: {
  createMut: MutateAsyncLike<
    RouterInputs["workflow"]["create"],
    RouterOutputs["workflow"]["create"]
  >;
  existingNames: Array<string>;
  load: () => unknown;
  setImportErr: (value: string) => void;
  setImportWarn: (value: Array<string>) => void;
  setShowImport: (value: boolean) => void;
  showFileError: (message: string) => void;
}) {
  // 批量/文件夹导入（多文件逐条处理，结果汇总）。
  const [batchStrategy, setBatchStrategy] = useState<BatchImportStrategy>("rename");
  const [batchResults, setBatchResults] = useState<Array<BatchImportResult>>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const batchCancelRef = useRef(false);
  const cancelBatch = useCallback(() => {
    batchCancelRef.current = true;
  }, []);

  const handlePickedFiles = useCallback(
    async (files: Array<File>) => {
      const picked = files.filter((f) => /\.(?:json|workflow)$/i.test(f.name));
      if (picked.length === 0) {
        showFileError("未找到可导入的 .json / .workflow 文件");
        return;
      }
      batchCancelRef.current = false;
      setBatchRunning(true);
      setBatchResults([]);
      setImportErr("");
      setImportWarn([]);
      setShowImport(true);
      const known = new Set(existingNames.map((n) => normalizeNeedle(n)).filter(Boolean));
      const results: Array<BatchImportResult> = [];
      for (const file of picked) {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
        if (batchCancelRef.current) {
          results.push({
            file: file.name,
            name: file.name,
            status: "skipped",
            message: "已取消",
          });
          continue;
        }
        const baseName = file.name.replace(/\.(?:json|workflow)$/i, "").trim() || "未命名工作流";
        try {
          if (file.size > 5 * 1024 * 1024) {
            throw new Error(
              `文件过大（${fixed(file.size / 1024 / 1024, 1) ?? "0"} MB），上限 5 MB`,
            );
          }
          const text = await readFileAsText(file);
          const parsed = JSON.parse(text) as unknown;
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error("不是有效的工作流 JSON（应为对象）");
          }
          if (!isRawWorkflowJson(parsed)) {
            throw new Error("不是 ComfyUI 的工作流(RAW) JSON（缺少 nodes[]）");
          }
          let finalName = baseName;
          const key = finalName.toLowerCase();
          if (known.has(key)) {
            if (batchStrategy === "skip") {
              results.push({
                file: file.name,
                name: finalName,
                status: "skipped",
                message: "同名已存在，已跳过",
              });
              continue;
            }
            finalName = resolveUniqueName(baseName, known, batchStrategy);
          }
          await createMut.mutateAsync({
            name: finalName,
            modes: [],
            defaultMode: "",
            raw: parsed,
          });
          known.add(finalName.toLowerCase());
          results.push({ file: file.name, name: finalName, status: "success", message: "已导入" });
        } catch (error) {
          /* catch-ignore: 失败已记录到该文件的导入结果项，不重抛 */
          results.push({
            file: file.name,
            name: baseName,
            status: "failed",
            message: errorText(error, "导入失败"),
          });
        }
        setBatchResults([...results]);
      }
      setBatchResults([...results]);
      setBatchRunning(false);
      void load();
    },
    [
      batchStrategy,
      createMut,
      existingNames,
      load,
      setImportErr,
      setImportWarn,
      setShowImport,
      showFileError,
    ],
  );

  return {
    batchResults,
    batchRunning,
    batchStrategy,
    cancelBatch,
    handlePickedFiles,
    setBatchStrategy,
  };
}
