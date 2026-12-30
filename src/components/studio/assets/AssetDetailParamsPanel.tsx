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
import { cn } from "~/lib/utils";
import type { AssetRegeneratePlan, AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";

import type { deriveAssetParamRows } from "./asset-categories";
import { AssetRegenerateSection } from "./AssetRegenerateSection";
import { isReferenceRecipe, referencePromptOf, type ReferenceRecipe } from "./reference-recipe";

const BLOCKED_REGENERATE_NOTE =
  "以上参数随资产一同保存，但当前工作流对不上或缺少必要参数，无法直接 1:1 重新生成（原因见下方）；仍可复制参数 JSON 手动重配。";

export type AssetDetailParamsPanelProps = {
  hasParams: boolean;
  onRegenerate?: ((payload: AssetRegeneratePrefill) => void) | undefined;
  /** 读取重生成计划失败时的重试出口。 */
  onRetryRegenerate?: (() => void) | undefined;
  paramRows: ReturnType<typeof deriveAssetParamRows>;
  params: unknown;
  regenerateError?: string | null;
  regenerateLoading?: boolean;
  regeneratePlan?: AssetRegeneratePlan | null;
};

function readRecipe(params: unknown): ReferenceRecipe | null {
  /* 结构化参考配方随 `asset.params.referenceRecipe` 入库：形状不合法就
   * 当没有，不让外部 JSON 把详情面板带崩。 */
  const rawRecipe = isPlainRecord(params) ? params["referenceRecipe"] : undefined;
  return isReferenceRecipe(rawRecipe) ? rawRecipe : null;
}

const ParamsHeader = ({ blocked, hasParams }: { blocked: boolean; hasParams: boolean }) => (
  <div className="flex items-center gap-2">
    <p className="text-ink-soft text-sm font-semibold">完整生成参数</p>
    {hasParams && (
      <span
        className={cn(
          "text-2xs rounded-full px-2 py-0.5 font-medium",
          blocked ? "bg-warning/15 text-warning-strong" : "bg-success/15 text-success-strong",
        )}
      >
        {blocked ? "● 暂不可直接复现" : "● 随时可 1:1 重新生成"}
      </span>
    )}
  </div>
);

const ParamsSummaryNote = ({ blocked, hasParams }: { blocked: boolean; hasParams: boolean }) => {
  if (!hasParams) {
    return <p className="text-warning-strong text-xs">没有保存生成参数，无法 1:1 复现。</p>;
  }
  if (blocked) {
    return <p className="text-warning-strong text-xs">{BLOCKED_REGENERATE_NOTE}</p>;
  }
  return (
    <p className="text-ink-fainter flex items-center gap-1.5 text-xs">
      <Check aria-hidden className="size-4" />
      以上参数随资产一同保存，任何时候都可 1:1 重新生成
    </p>
  );
};

const CopyParamButton = ({ params }: { params: unknown }) => {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyParam = useCopyFeedback({
    onFailure: () => {
      setCopied(false);
      setCopyFailed(true);
    },
    onSuccess: () => {
      setCopyFailed(false);
      setCopied(true);
    },
  });
  return (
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
        {copied ? "已复制" : "复制参数 JSON"}
      </Button>
      {copyFailed && (
        <p className="text-ink-faint text-2xs" role="alert">
          {copyFailureText("参数 JSON")}
        </p>
      )}
    </div>
  );
};

function recipeSlotLabel(role: string): string {
  if (role === "pose") {
    return "姿势";
  }
  if (role === "portrait") {
    return "人像";
  }
  return role === "costume" ? "服装" : "附加参考";
}

const ReferenceRecipeBlock = ({ recipe }: { recipe: ReferenceRecipe }) => {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyRecipePrompt = useCopyFeedback({
    onFailure: () => {
      setCopied(false);
      setCopyFailed(true);
    },
    onSuccess: () => {
      setCopyFailed(false);
      setCopied(true);
    },
  });
  return (
    <div
      className="border-border bg-subtle/40 flex flex-col gap-2 rounded-xl border p-3"
      data-component="asset-reference-recipe"
    >
      <p className="text-ink-soft text-sm font-semibold">参考素材配方</p>
      <ul className="text-ink-muted flex flex-col gap-1 text-xs">
        {recipe.slots.map((slot, index) => (
          <li key={`${slot.role}-${index}`}>
            {recipeSlotLabel(slot.role)}：{slot.label}
            {slot.useDepth === true && <span className="text-2xs ml-1 opacity-70">· 深度位</span>}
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
          {copied ? "已复制" : "复制参考提示词"}
        </Button>
        {copyFailed && (
          <p className="text-ink-faint text-2xs" role="alert">
            {copyFailureText("参考提示词")}
          </p>
        )}
      </div>
    </div>
  );
};

export const AssetDetailParamsPanel = ({
  hasParams,
  onRegenerate,
  onRetryRegenerate,
  paramRows,
  params,
  regenerateError = null,
  regenerateLoading = false,
  regeneratePlan = null,
}: AssetDetailParamsPanelProps) => {
  /* 「可 1:1 重新生成」的说法要看重生成计划：计划明确判不可重生成时
   * 徽标 / 尾注不能再写「随时可 1:1 重新生成」。计划尚未到位（null）时保持原措辞。 */
  const regenerateBlocked = hasParams && regeneratePlan !== null && !regeneratePlan.canRegenerate;
  const recipe = readRecipe(params);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <ParamsHeader blocked={regenerateBlocked} hasParams={hasParams} />
      {hasParams ? (
        <KeyValueRows
          items={paramRows.map((row) => ({ key: row.label, value: row.value }))}
          layout="rows"
        />
      ) : (
        <p className="text-ink-muted text-sm">这份资产没有保存生成参数（例如手工上传的文件）。</p>
      )}
      <ParamsSummaryNote blocked={regenerateBlocked} hasParams={hasParams} />
      {hasParams && <CopyParamButton params={params} />}
      {hasParams && (
        <AssetRegenerateSection
          error={regenerateError}
          loading={regenerateLoading}
          onRegenerate={onRegenerate}
          onRetry={onRetryRegenerate}
          plan={regeneratePlan}
        />
      )}
      {recipe !== null && <ReferenceRecipeBlock recipe={recipe} />}
    </div>
  );
};
