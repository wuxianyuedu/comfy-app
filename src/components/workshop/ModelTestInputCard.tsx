"use client";

import { useState } from "react";
import { Info, Play, SlidersHorizontal, TriangleAlert } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Textarea } from "~/components/ui/textarea";
import { FormField } from "~/components/ui/form-field";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import type { WorkshopInputType } from "~/lib/workshop/remote-model-adapter";
import { cn } from "~/lib/utils";
import {
  serializeModelTestJson,
  type ModelTestControl,
  type ModelTestInputMode,
} from "./model-test-config";
import { modelTestIdentity } from "./model-test-identity";
import { InputRow } from "./ModelTestInputRow";
import { ModelTestChatParameterControls } from "./ModelTestChatParameterControls";
import { ModelTestNativeIoForm } from "./ModelTestNativeIoForm";
import { ModelTestProgressPanel } from "./ModelTestProgressPanel";
import { ModelTestSizeField } from "./ModelTestSizeField";
import { ReferenceImageField } from "./ReferenceImageField";
import { ContractRequiredBadge } from "./mode-contract/ContractRequiredBadge";
import { SectionCard } from "./ModelTestSectionCard";
import type { useModelTest } from "./hooks/use-model-test";
import type { JsonApplyIssue } from "./hooks/use-model-test-json";
import { ModelTestJsonIssues } from "./ModelTestJsonIssues";

type ModelTestController = ReturnType<typeof useModelTest>;

export const ModelTestInputCard = ({
  c,
  cancelled,
  inputMode,
  jsonText,
  setInputMode,
  setJsonText,
  sizeFromReference,
}: {
  c: ModelTestController;
  cancelled: boolean;
  inputMode: ModelTestInputMode;
  jsonText: string;
  setInputMode: (mode: ModelTestInputMode) => void;
  setJsonText: (value: string) => void;
  sizeFromReference: boolean;
}) => {
  const jsonMode = inputMode === "json";
  const selectedAdapter = c.adapters.find((a) => a.mode === c.mode) ?? null;
  const mappedTypes = new Set<WorkshopInputType>(
    (selectedAdapter?.inputs ?? []).map((row) => row.type),
  );
  /* 未映射的输入只在统一输入区顶部给一条汇总提示，不逐行重复同一句长文案。 */
  const unmappedRows = c.inputRows.filter(
    (row) =>
      !row.disabled &&
      row.valueKey !== null &&
      selectedAdapter !== null &&
      !mappedTypes.has(row.valueKey),
  );
  /* JSON 部分丢弃的确认态（#5710）：默认阻止按不完整参数继续；用户确认后
   * 才带着 allowPartial 再解析一次，并接着做原来那次动作（应用 / 生成）。 */
  const [jsonIssues, setJsonIssues] = useState<Array<JsonApplyIssue> | null>(null);
  const [jsonPendingAction, setJsonPendingAction] = useState<"apply" | "generate" | null>(null);

  const dismissJsonIssues = () => {
    setJsonIssues(null);
    setJsonPendingAction(null);
  };
  const runJsonAction = (action: "apply" | "generate") => {
    const parsed = c.applyJsonValues(jsonText);
    if (parsed.ok) {
      dismissJsonIssues();
      setInputMode("unified");
      if (action === "generate") {
        void c.generate(undefined, parsed.values);
      }
      return;
    }
    /* 有候选值 = 只丢了一部分：摆出逐键原因，等确认；没有候选值 = 完全不可用
     * （会话反馈位已由解析层写好），同样把逐键原因摆出来方便修正。 */
    if ("values" in parsed) {
      setJsonIssues(parsed.issues);
      setJsonPendingAction(action);
    } else if (parsed.issues.length > 0) {
      setJsonIssues(parsed.issues);
      setJsonPendingAction(null);
    }
  };
  const confirmJsonPartial = () => {
    const parsed = c.applyJsonValues(jsonText, { allowPartial: true });
    if (!parsed.ok) {
      dismissJsonIssues();
      return;
    }
    const action = jsonPendingAction;
    dismissJsonIssues();
    setInputMode("unified");
    if (action === "generate") {
      void c.generate(undefined, parsed.values);
    }
  };
  const identity = modelTestIdentity({
    candidateLabels: c.candidateLabels,
    kind: c.kind,
    mode: c.mode,
    selectedCandidate: c.selectedCandidate,
    selectedModel: c.selectedModel,
  });

  return (
    <SectionCard
      className="flex-1"
      icon={<SlidersHorizontal />}
      title={<TruncatedText className="truncate">{identity}</TruncatedText>}
    >
      <div aria-label="输入方式" className="flex flex-wrap gap-2" role="radiogroup">
        <SelectChip
          onClick={() => {
            if (jsonMode && jsonText.trim() !== "") {
              runJsonAction("apply");
              return;
            }
            setInputMode("unified");
          }}
          selected={inputMode === "unified"}
          shape="pill"
        >
          统一输入
        </SelectChip>
        <SelectChip
          onClick={() => {
            setJsonText(serializeModelTestJson(c.mode, c.values));
            dismissJsonIssues();
            setInputMode("json");
          }}
          selected={inputMode === "json"}
          shape="pill"
        >
          JSON 输入
        </SelectChip>
        {c.selectedWorkflow !== null && (
          <SelectChip
            onClick={() => {
              setInputMode("native");
            }}
            selected={inputMode === "native"}
            shape="pill"
          >
            原生 IO
          </SelectChip>
        )}
      </div>
      {jsonMode ? (
        <FormField
          hint="已按当前统一输入预填（含默认档）；直接改或粘贴历史「复制去重投」的 JSON，点「生成」或切回统一输入时按这里的参数应用；不生效的键会逐条列出，确认后才按已识别参数继续"
          id="model-test-json"
          label="提交参数 JSON"
          labelClassName="mb-1.5"
        >
          {(a11y) => (
            <div className="flex flex-col gap-2">
              <Textarea
                {...a11y}
                className="border-border bg-surface-1 focus:border-primary w-full resize-y rounded-lg border px-3 py-2 font-mono text-sm outline-none"
                onChange={(e) => {
                  setJsonText(e.target.value);
                  dismissJsonIssues();
                }}
                placeholder={
                  '{\n  "mode": "T2I",\n  "inputs": {\n    "prompt": "…",\n    "seed": "…"\n  }\n}'
                }
                rows={12}
                spellCheck={false}
                value={jsonText}
              />
              {jsonIssues !== null && (
                <ModelTestJsonIssues
                  confirmLabel={
                    jsonPendingAction === "generate"
                      ? `仍按已识别参数${c.kind === "chat" ? "发送" : "生成"}`
                      : jsonPendingAction === "apply"
                        ? "仍按已识别参数应用"
                        : undefined
                  }
                  issues={jsonIssues}
                  jsonText={jsonText}
                  onConfirm={confirmJsonPartial}
                  onDismiss={dismissJsonIssues}
                />
              )}
            </div>
          )}
        </FormField>
      ) : inputMode === "native" ? (
        <ModelTestNativeIoForm c={c} />
      ) : (
        <div className="flex flex-col gap-4">
          {unmappedRows.length > 0 && (
            <p className="bg-subtle text-ink-muted flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed">
              <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>
                以下输入未在适配器里映射：
                <span className="text-ink font-medium">
                  {unmappedRows.map((row) => row.label).join("、")}
                </span>
                。本次生成不会带上这些输入；要带上请到「模型适配」配置字段映射。
              </span>
            </p>
          )}
          {c.inputRows.map((row, i) => {
            if (row.control === "size") {
              return (
                <FormField
                  hint={row.disabled ? "API 通道暂未承接尺寸输入（工坊完整链路才有）" : undefined}
                  id={`model-test-size-${String(i)}`}
                  key={`${row.id}-${String(i)}`}
                  label={
                    <span className="flex min-w-0 items-center gap-1.5">
                      <TruncatedText className="truncate">
                        {row.disabled ? `${row.label}（未承接）` : row.label}
                      </TruncatedText>
                      <ContractRequiredBadge required={row.required} />
                    </span>
                  }
                  labelClassName="mb-1.5"
                >
                  {() => (
                    <ModelTestSizeField
                      disabled={row.disabled}
                      mode={c.mode}
                      onPatchValues={c.patchValues}
                      referenceImageSrc={c.referenceImages[0]}
                      sizeFromReference={sizeFromReference}
                      values={c.values}
                    />
                  )}
                </FormField>
              );
            }
            const control: ModelTestControl = row.control;
            const id = `model-test-input-${row.id}`;
            const hint = row.disabled
              ? "API 通道暂未承接这类输入（工坊完整链路才有）—— 填了也会被忽略"
              : undefined;
            if (row.id === "reference-image" && control === "image") {
              return (
                <ReferenceImageField
                  disabled={row.disabled}
                  hint={hint}
                  id={`${id}-${String(i)}`}
                  images={c.referenceImages}
                  key={`${row.id}-${String(i)}`}
                  label={row.label}
                  onAdd={(files) => {
                    void c.addReferenceImages(files);
                  }}
                  onError={c.showNotice}
                  onRemove={c.removeReferenceImage}
                  required={row.required}
                />
              );
            }
            return (
              <InputRow
                control={control}
                disabled={row.disabled}
                hint={hint}
                id={`${id}-${String(i)}`}
                key={`${row.id}-${String(i)}`}
                label={row.disabled ? `${row.label}（未承接）` : row.label}
                onChange={(value) => {
                  if (row.valueKey !== null) {
                    c.patchValue(row.valueKey, value);
                  }
                }}
                onError={c.showNotice}
                onPickFile={(file) => {
                  if (row.valueKey === "first-frame" || row.valueKey === "image") {
                    void c.setInputFromFile(row.valueKey, file);
                  }
                }}
                onRandom={
                  row.valueKey === "prompt"
                    ? () => {
                        c.randomizePrompt();
                      }
                    : undefined
                }
                onSeedModePick={
                  /* 只有本地工作流候选才有 ComfyUI 的 control_after_generate；远端 / 对话
                   * 通道没有 seed 节点，如实不挂 chip（#6458）。 */
                  row.valueKey === "seed" && c.selectedWorkflow !== null
                    ? (mode) => {
                        c.patchValue("seed-mode", mode);
                      }
                    : undefined
                }
                required={row.required}
                seedMode={row.valueKey === "seed" ? c.values["seed-mode"] : undefined}
                value={row.valueKey === null ? "" : (c.values[row.valueKey] ?? "")}
              />
            );
          })}
        </div>
      )}
      {c.kind === "chat" && <ModelTestChatParameterControls c={c} />}

      <div className="mt-2 flex flex-wrap items-center gap-3">
        {/* 生成是唯一主操作（本轮：加宽，并把通道说明从旁边的灰字改成 hover 提示，
            不再用一行技术文案与主按钮争视觉分量）。 */}
        <Hint
          label={
            c.kind === "chat"
              ? "真实调用被测模型 —— 本地模型走设置里配置的本地服务，远端模型按名直连。"
              : c.selectedWorkflow === null
                ? "真实调用，按上游计费 —— 与工坊生成走同一条通道。"
                : "真实运行本地工作流 —— 与工坊生成走同一条本地通道（ComfyUI）。"
          }
        >
          <Button
            className="h-10 justify-center rounded-lg px-8 has-data-[icon=inline-start]:pl-8"
            disabled={c.generating}
            onClick={() => {
              if (jsonMode) {
                runJsonAction("generate");
                return;
              }
              void c.generate();
            }}
            variant="primary-solid"
          >
            <Play className="size-4" data-icon="inline-start" />
            {c.generating
              ? c.kind === "chat"
                ? "发送中…"
                : "生成中…"
              : c.kind === "chat"
                ? "发送"
                : "生成"}
          </Button>
        </Hint>
        {c.generating && (
          <Button
            className="h-10 rounded-lg px-4"
            onClick={() => {
              c.cancelGenerate();
            }}
            variant="outline"
          >
            {c.kind === "chat" ? "取消发送" : "取消生成"}
          </Button>
        )}
      </div>

      <ModelTestProgressPanel
        generating={c.generating}
        progress={c.workflowProgress}
        since={c.generatingSince}
      />

      {c.error !== null && (
        <p
          /* 异步结果必须进实时区域（#5711）：失败用 alert（assertive）立即打断；
           * 「已取消」不是错误、不该抢读，走 status（polite）。 */
          aria-live={cancelled ? "polite" : "assertive"}
          className={cn(
            "flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed",
            cancelled ? "bg-warning/10 text-warning-strong" : "bg-destructive/10 text-destructive",
          )}
          role={cancelled ? "status" : "alert"}
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>{c.error}</span>
        </p>
      )}

      {c.notice !== null && (
        <p
          /* 一般通知 / 上传提示用 status；notice 的错误档与生成失败同一条通道，
           * 用 alert（#5711）。 */
          aria-live={c.notice.kind === "ok" ? "polite" : "assertive"}
          className={cn(
            "flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed",
            c.notice.kind === "ok"
              ? "bg-subtle text-ink-muted"
              : "bg-destructive/10 text-destructive",
          )}
          role={c.notice.kind === "ok" ? "status" : "alert"}
        >
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <span>{c.notice.text}</span>
        </p>
      )}
    </SectionCard>
  );
};
