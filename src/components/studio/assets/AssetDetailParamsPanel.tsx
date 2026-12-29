"use client";

/**
 * `AssetDetailParamsPanel` — 资产详情右列：完整生成参数表、复制 JSON、
 * 按参数重新生成区与参考素材配方。从 `AssetDetailModal` 拆出以守住函数长度棘轮。
 */
import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "~/components/ui/button";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { isPlainRecord } from "~/lib/is-record";
import type { AssetRegeneratePlan, AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";

import type { deriveAssetParamRows } from "./asset-categories";
import { AssetRegenerateSection } from "./AssetRegenerateSection";
import { isReferenceRecipe, referencePromptOf, type ReferenceRecipe } from "./reference-recipe";

export type AssetDetailParamsPanelProps = {
  hasParams: boolean;
  onRegenerate?: ((payload: AssetRegeneratePrefill) => void) | undefined;
  paramRows: ReturnType<typeof deriveAssetParamRows>;
  params: unknown;
  regenerateError?: string | null;
  regenerateLoading?: boolean;
  regeneratePlan?: AssetRegeneratePlan | null;
};

export const AssetDetailParamsPanel = ({
  hasParams,
  onRegenerate,
  paramRows,
  params,
  regenerateError = null,
  regenerateLoading = false,
  regeneratePlan = null,
}: AssetDetailParamsPanelProps) => {
  const [paramCopied, setParamCopied] = useState(false);
  const [paramCopyFailed, setParamCopyFailed] = useState(false);
  const [recipeCopied, setRecipeCopied] = useState(false);
  const [recipeCopyFailed, setRecipeCopyFailed] = useState(false);
  /* 两枚复制各自接一份 useCopyFeedback：成功 / 失败都就地落到行内 alert，
     剪贴板被拒不再静默。 */
  const copyParam = useCopyFeedback({
    onFailure: () => {
      setParamCopied(false);
      setParamCopyFailed(true);
    },
    onSuccess: () => {
      setParamCopyFailed(false);
      setParamCopied(true);
    },
  });
  const copyRecipePrompt = useCopyFeedback({
    onFailure: () => {
      setRecipeCopied(false);
      setRecipeCopyFailed(true);
    },
    onSuccess: () => {
      setRecipeCopyFailed(false);
      setRecipeCopied(true);
    },
  });
  /* 结构化参考配方随 `asset.params.referenceRecipe` 入库：形状不合法就
   * 当没有，不让外部 JSON 把详情面板带崩。 */
  const rawRecipe = isPlainRecord(params) ? params["referenceRecipe"] : undefined;
  const recipe: ReferenceRecipe | null = isReferenceRecipe(rawRecipe) ? rawRecipe : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className="text-ink-soft text-sm font-semibold">完整生成参数</p>
        {hasParams && (
          <span className="bg-success/15 text-success-strong text-2xs rounded-full px-2 py-0.5 font-medium">
            ● 随时可 1:1 重新生成
          </span>
        )}
      </div>
      {hasParams ? (
        <KeyValueRows
          items={paramRows.map((row) => ({ key: row.label, value: row.value }))}
          layout="rows"
        />
      ) : (
        <p className="text-ink-muted text-sm">这份资产没有保存生成参数（例如手工上传的文件）。</p>
      )}
      {hasParams ? (
        <p className="text-ink-fainter flex items-center gap-1.5 text-xs">
          <Check aria-hidden className="size-4" />
          以上参数随资产一同保存，任何时候都可 1:1 重新生成
        </p>
      ) : (
        <p className="text-warning-strong text-xs">没有保存生成参数，无法 1:1 复现。</p>
      )}
      {hasParams && (
        <div className="flex flex-col items-start gap-1">
          <Button
            className="border-border bg-subtle text-ink-strong hover:bg-surface-2 w-fit rounded-lg px-3"
            onClick={() => {
              copyParam(JSON.stringify(params ?? {}, null, 2));
            }}
            size="xs"
            variant="outline"
          >
            <Copy aria-hidden className="size-4" data-icon="inline-start" />
            {paramCopied ? "已复制" : "复制参数 JSON"}
          </Button>
          {paramCopyFailed && (
            <p className="text-ink-faint text-2xs" role="alert">
              {copyFailureText("参数 JSON")}
            </p>
          )}
        </div>
      )}
      {hasParams && (
        <AssetRegenerateSection
          error={regenerateError}
          loading={regenerateLoading}
          onRegenerate={onRegenerate}
          plan={regeneratePlan}
        />
      )}
      {recipe !== null && (
        <div
          className="border-border bg-subtle/40 flex flex-col gap-2 rounded-xl border p-3"
          data-component="asset-reference-recipe"
        >
          <p className="text-ink-soft text-sm font-semibold">参考素材配方</p>
          <ul className="text-ink-muted flex flex-col gap-1 text-xs">
            {recipe.slots.map((slot, index) => (
              <li key={`${slot.role}-${index}`}>
                {slot.role === "pose"
                  ? "姿势"
                  : slot.role === "portrait"
                    ? "人像"
                    : slot.role === "costume"
                      ? "服装"
                      : "附加参考"}
                ：{slot.label}
                {slot.useDepth === true && (
                  <span className="text-2xs ml-1 opacity-70">· 深度位</span>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-col items-start gap-1">
            <Button
              className="border-border bg-subtle text-ink-strong hover:bg-surface-2 w-fit rounded-lg px-3"
              onClick={() => {
                copyRecipePrompt(referencePromptOf(recipe).positive);
              }}
              size="xs"
              variant="outline"
            >
              <Copy aria-hidden className="size-4" data-icon="inline-start" />
              {recipeCopied ? "已复制" : "复制参考提示词"}
            </Button>
            {recipeCopyFailed && (
              <p className="text-ink-faint text-2xs" role="alert">
                {copyFailureText("参考提示词")}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
