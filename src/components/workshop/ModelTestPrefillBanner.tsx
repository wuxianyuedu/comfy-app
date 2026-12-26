"use client";

/**
 * 测试模型页的预填来源提示条：历史「重试」来源任务或资产库「用此参数生成」
 * 来源资产 + 预填时核对出的提醒（工作流缺失 / 未匹配字段等）。
 * 用户改任意输入后预填层退场，这条也随之消失（由上层 `reprintPrefill` 控制）。
 */
import { History } from "lucide-react";

import { Hint } from "~/components/ui/hint";

import type { ModelTestRetryPayload } from "~/components/studio/history/model-test-retry-payload";

export const ModelTestPrefillBanner = ({ payload }: { payload: ModelTestRetryPayload | null }) => {
  if (payload === null) {
    return null;
  }
  const isAsset = payload.sourceAssetId !== undefined;
  if (!isAsset && payload.sourceTaskId === undefined) {
    return null;
  }
  return (
    <div
      className="bg-info/10 text-info-strong flex flex-col gap-1 rounded-lg px-3 py-2 text-xs leading-relaxed"
      role="status"
    >
      <p className="flex items-center gap-2">
        <History className="size-4 shrink-0" data-icon="inline-start" />
        <span>
          {isAsset ? (
            <>
              已从资产
              <Hint label={payload.sourceAssetName ?? payload.sourceAssetId ?? ""}>
                <strong className="mx-1">{payload.sourceAssetName ?? payload.sourceAssetId}</strong>
              </Hint>
              按参数预填 —— 确认后点「生成」重新出图；改动任意输入即恢复普通测试。
            </>
          ) : (
            <>
              已从历史任务
              <Hint label={payload.sourceTaskId ?? ""}>
                <code className="bg-canvas mx-1 rounded px-1 py-0.5 font-mono">
                  {(payload.sourceTaskId ?? "").slice(0, 8)}
                </code>
              </Hint>
              预填参数 —— 确认后点「生成」开始重试；改动任意输入即恢复普通测试。
            </>
          )}
        </span>
      </p>
      {(payload.warnings ?? []).map((warning, index) => (
        <p className="text-warning-strong pl-6" key={`${warning}-${String(index)}`} role="alert">
          {warning}
        </p>
      ))}
    </div>
  );
};
