"use client";

// 对话测试的 Token / 缓存 / 首 Token 延迟 / 估算费用读数（#5718）。
// 价格来自本机配置；未配置时明确写「未配置」，上游没给的字段不补零。

import { useState } from "react";
import { Calculator } from "lucide-react";

import { Button } from "~/components/ui/button";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";

import type { ModelTestUsage } from "./model-test-result";
import {
  estimateModelCost,
  formatCost,
  readModelTestPrice,
  writeModelTestPrice,
  type ModelTestPrice,
} from "./model-test-usage";

function countText(value: number | undefined): string {
  return value === undefined ? EMPTY_PLACEHOLDER : String(value);
}

export function ModelTestUsageReadout({ usage }: { usage: ModelTestUsage }) {
  const [price, setPrice] = useState<ModelTestPrice | null>(() => readModelTestPrice());
  const [editorOpen, setEditorOpen] = useState(false);
  const [inputDraft, setInputDraft] = useState(() => String(price?.inputPer1M ?? ""));
  const [outputDraft, setOutputDraft] = useState(() => String(price?.outputPer1M ?? ""));
  const cost = estimateModelCost(usage, price);

  const save = () => {
    const inputPer1M = Number(inputDraft);
    const outputPer1M = Number(outputDraft);
    if (!Number.isFinite(inputPer1M) || !Number.isFinite(outputPer1M)) {
      return;
    }
    const next = { inputPer1M: Math.max(0, inputPer1M), outputPer1M: Math.max(0, outputPer1M) };
    writeModelTestPrice(next);
    setPrice(next);
    setEditorOpen(false);
  };

  return (
    <>
      <dl className="text-2xs grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">Token</dt>
        <dd className="tabular-nums">
          入 {countText(usage.promptTokens)} / 出 {countText(usage.completionTokens)} / 总{" "}
          {countText(usage.totalTokens)}
        </dd>
        {usage.cachedTokens !== undefined && (
          <>
            <dt className="text-muted-foreground">缓存命中</dt>
            <dd className="tabular-nums">{countText(usage.cachedTokens)}</dd>
          </>
        )}
        <dt className="text-muted-foreground">首 Token</dt>
        <dd className="tabular-nums">
          {usage.firstTokenMs === null || usage.firstTokenMs === undefined
            ? "未提供（非流式）"
            : `${String(usage.firstTokenMs)} ms`}
        </dd>
        <dt className="text-muted-foreground">费用</dt>
        <dd className="flex items-center gap-1.5 tabular-nums">
          {cost === null ? (
            <span>未配置（点「单价设置」）</span>
          ) : (
            <span>{formatCost(cost)}（估算）</span>
          )}
          <Button
            className="text-2xs h-auto px-1.5 py-0.5"
            onClick={() => {
              setEditorOpen(true);
            }}
            size="xs"
            type="button"
            variant="ghost"
          >
            <Calculator className="size-3" data-icon="inline-start" />
            单价设置
          </Button>
        </dd>
      </dl>

      <Dialog
        onOpenChange={(value) => {
          if (!value) {
            setEditorOpen(false);
          }
        }}
        open={editorOpen}
      >
        <DialogContent className="max-w-sm">
          <DialogTitle>Token 单价</DialogTitle>
          <DialogDescription>
            按每 1M Token 填写；只保存在本机，用于估算费用，不参与任何计费。
          </DialogDescription>
          <div className="my-4 grid grid-cols-2 gap-3">
            <div className="text-2xs flex flex-col gap-1">
              <FieldLabel htmlFor="model-test-price-input">输入（每 1M，USD）</FieldLabel>
              <Input
                id="model-test-price-input"
                onChange={(event) => {
                  setInputDraft(event.target.value);
                }}
                type="number"
                value={inputDraft}
              />
            </div>
            <div className="text-2xs flex flex-col gap-1">
              <FieldLabel htmlFor="model-test-price-output">输出（每 1M，USD）</FieldLabel>
              <Input
                id="model-test-price-output"
                onChange={(event) => {
                  setOutputDraft(event.target.value);
                }}
                type="number"
                value={outputDraft}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              onClick={() => {
                setEditorOpen(false);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              取消
            </Button>
            <Button onClick={save} size="sm" type="button">
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
