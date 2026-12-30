"use client";

// ── 候选目录取数失败 / 部分失败的提示（#5709）──────────────────────────────
// 候选是「模型配置 + 本地工作流 + 模式契约」的并集，任何一份失败都不能被
// 读成「真的没有候选」。这个组件只负责把失败读数与重试出口摆出来：
//   - tone="danger"：一份候选都没有（首屏失败），说的是「没有加载出来」；
//   - tone="warning"：已加载的候选仍可用，只提示缺了哪几份。
// 文案由逻辑层给（useTestCatalog 的 errors），这里不判任何查询状态。

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";

import type { ModelTestCatalogErrors } from "./model-test-config";

export const ModelTestCatalogNotice = ({
  compact = false,
  errors,
  onRetry,
  retrying = false,
  tone = "warning",
}: {
  /** 窄栏（左栏 240px）里的紧凑形态：标题 / 清单 / 全宽重试按钮竖排，
   *  不用 Alert 的右上角动作位 —— 那个位置在窄栏会把文字挤成锯齿。 */
  compact?: boolean;
  errors: ModelTestCatalogErrors;
  /** 重新取三份读数（保留当前用途 / 模式 / 选中模型）。 */
  onRetry: () => void;
  /** 重试请求在途：按钮禁用并显示「重试中…」。 */
  retrying?: boolean;
  /** danger = 没有任何候选可用；warning = 部分来源失败、已有候选仍可用。 */
  tone?: "danger" | "warning";
}) => {
  const lines = [errors.config, errors.contracts, errors.workflows, errors.adapters].filter(
    (line): line is string => typeof line === "string" && line !== "",
  );
  const uniqueLines = [...new Set(lines)];
  if (lines.length === 0) {
    return null;
  }
  if (compact) {
    return (
      <div
        className="border-destructive/30 bg-destructive/10 text-danger-strong rounded-lg border px-3 py-2 text-xs leading-relaxed"
        role="alert"
      >
        <p className="font-semibold">
          {tone === "danger" ? "候选模型没有加载出来" : "部分数据没加载出来"}
        </p>
        <ul className="mt-1 list-disc pl-4">
          {uniqueLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <Button
          className="mt-2 w-full"
          disabled={retrying}
          onClick={onRetry}
          size="xs"
          type="button"
          variant="outline"
        >
          {retrying ? "重试中…" : "重试"}
        </Button>
      </div>
    );
  }
  return (
    <Alert variant={tone === "danger" ? "danger" : "warning"}>
      <AlertTitle>{tone === "danger" ? "候选模型没有加载出来" : "部分数据没加载出来"}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">
          {uniqueLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {tone === "warning" ? (
          <p className="mt-1">已加载的候选仍可使用；重试只补充缺失的部分。</p>
        ) : null}
      </AlertDescription>
      <AlertAction>
        <Button disabled={retrying} onClick={onRetry} size="xs" type="button" variant="outline">
          {retrying ? "重试中…" : "重试"}
        </Button>
      </AlertAction>
    </Alert>
  );
};
