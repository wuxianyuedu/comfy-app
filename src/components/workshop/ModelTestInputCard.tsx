"use client";

import { useState } from "react";
import { Info, Play, SlidersHorizontal, TriangleAlert } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Textarea } from "~/components/ui/textarea";
import { FormField } from "~/components/ui/form-field";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { cn } from "~/lib/utils";
import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import { serializeModelTestJson, type ModelTestInputMode } from "./model-test-config";
import { modelTestIdentity } from "./model-test-identity";
import { ModelTestChatParameterControls } from "./ModelTestChatParameterControls";
import { ModelTestNativeIoForm } from "./ModelTestNativeIoForm";
import { ModelTestProgressPanel } from "./ModelTestProgressPanel";
import { SectionCard } from "./ModelTestSectionCard";
import type { useModelTest } from "./hooks/use-model-test";
import type { JsonApplyIssue } from "./hooks/use-model-test-json";
import { ModelTestJsonIssues } from "./ModelTestJsonIssues";
import { ModelTestUnifiedInputs } from "./ModelTestUnifiedInputs";
import {
  cancelLabel,
  cancelledAriaLive,
  cancelledRole,
  confirmJsonPartialImpl,
  errorNoticeClass,
  filterUnmappedRows,
  generateHint,
  jsonConfirmLabel,
  noticeAriaLive,
  noticeClass,
  noticeRole,
  runJsonActionImpl,
  submitLabel,
} from "./model-test-input-json-actions";

type ModelTestController = ReturnType<typeof useModelTest>;

const ModelTestModeChips = ({
  c,
  dismissJsonIssues,
  inputMode,
  jsonMode,
  jsonText,
  onApplyJson,
  setInputMode,
  setJsonText,
}: {
  c: ModelTestController;
  dismissJsonIssues: () => void;
  inputMode: ModelTestInputMode;
  jsonMode: boolean;
  jsonText: string;
  onApplyJson: () => void;
  setInputMode: (mode: ModelTestInputMode) => void;
  setJsonText: (value: string) => void;
}) => (
  <div aria-label="输入方式" className="flex flex-wrap gap-2" role="radiogroup">
    <SelectChip
      onClick={() => {
        if (jsonMode && jsonText.trim() !== "") {
          onApplyJson();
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
);

const ModelTestInputBody = ({
  c,
  confirmJsonPartial,
  dismissJsonIssues,
  inputMode,
  jsonIssues,
  jsonMode,
  jsonPendingAction,
  jsonText,
  setJsonText,
  sizeSource,
  unmappedRows,
}: {
  c: ModelTestController;
  confirmJsonPartial: () => void;
  dismissJsonIssues: () => void;
  inputMode: ModelTestInputMode;
  jsonIssues: Array<JsonApplyIssue> | null;
  jsonMode: boolean;
  jsonPendingAction: "apply" | "generate" | null;
  jsonText: string;
  setJsonText: (value: string) => void;
  sizeSource: SizeSource | null;
  unmappedRows: ModelTestController["inputRows"];
}) =>
  jsonMode ? (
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
              confirmLabel={jsonConfirmLabel(jsonPendingAction, c.kind)}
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
    <ModelTestUnifiedInputs c={c} sizeSource={sizeSource} unmappedRows={unmappedRows} />
  );

const ModelTestSubmitRow = ({
  c,
  jsonMode,
  onJsonGenerate,
}: {
  c: ModelTestController;
  jsonMode: boolean;
  onJsonGenerate: () => void;
}) => (
  <div className="mt-2 flex flex-wrap items-center gap-3">
    {/* 生成是唯一主操作（本轮：加宽，并把通道说明从旁边的灰字改成 hover 提示，
        不再用一行技术文案与主按钮争视觉分量）。 */}
    <Hint label={generateHint(c)}>
      <Button
        className="h-10 justify-center rounded-lg px-8 has-data-[icon=inline-start]:pl-8"
        disabled={c.generating}
        onClick={() => {
          if (jsonMode) {
            onJsonGenerate();
            return;
          }
          void c.generate();
        }}
        variant="primary-solid"
      >
        <Play className="size-4" data-icon="inline-start" />
        {submitLabel(c)}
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
        {cancelLabel(c)}
      </Button>
    )}
  </div>
);

const ModelTestNotices = ({ c, cancelled }: { c: ModelTestController; cancelled: boolean }) => (
  <>
    {c.error !== null && (
      <p
        /* 异步结果必须进实时区域：失败用 alert（assertive）立即打断；
         * 「已取消」不是错误、不该抢读，走 status（polite）。 */
        aria-live={cancelledAriaLive(cancelled)}
        className={cn(
          "flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed",
          errorNoticeClass(cancelled),
        )}
        role={cancelledRole(cancelled)}
      >
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        <span>{c.error}</span>
      </p>
    )}

    {c.notice !== null && (
      <p
        /* 一般通知 / 上传提示用 status；notice 的错误档与生成失败同一条通道，
         * 用 alert。 */
        aria-live={noticeAriaLive(c.notice.kind)}
        className={cn(
          "flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed",
          noticeClass(c.notice.kind),
        )}
        role={noticeRole(c.notice.kind)}
      >
        <Info className="mt-0.5 size-3.5 shrink-0" />
        <span>{c.notice.text}</span>
      </p>
    )}
  </>
);

export const ModelTestInputCard = ({
  c,
  cancelled,
  inputMode,
  jsonText,
  setInputMode,
  setJsonText,
  sizeSource,
}: {
  c: ModelTestController;
  cancelled: boolean;
  inputMode: ModelTestInputMode;
  jsonText: string;
  setInputMode: (mode: ModelTestInputMode) => void;
  setJsonText: (value: string) => void;
  sizeSource: SizeSource | null;
}) => {
  const jsonMode = inputMode === "json";
  const selectedAdapter = c.adapters.find((a) => a.mode === c.mode) ?? null;
  const mappedTypes = new Set((selectedAdapter?.inputs ?? []).map((row) => row.type));
  /* 未映射的输入只在统一输入区顶部给一条汇总提示，不逐行重复同一句长文案。 */
  const unmappedRows = filterUnmappedRows(c.inputRows, selectedAdapter, mappedTypes);
  /* JSON 部分丢弃的确认态（#5710）：默认阻止按不完整参数继续；用户确认后
   * 才带着 allowPartial 再解析一次，并接着做原来那次动作（应用 / 生成）。 */
  const [jsonIssues, setJsonIssues] = useState<Array<JsonApplyIssue> | null>(null);
  const [jsonPendingAction, setJsonPendingAction] = useState<"apply" | "generate" | null>(null);

  const dismissJsonIssues = () => {
    setJsonIssues(null);
    setJsonPendingAction(null);
  };
  const runJsonAction = (action: "apply" | "generate") => {
    runJsonActionImpl({
      action,
      c,
      dismissJsonIssues,
      jsonText,
      setInputMode,
      setJsonIssues,
      setJsonPendingAction,
    });
  };
  const confirmJsonPartial = () => {
    confirmJsonPartialImpl({
      c,
      dismissJsonIssues,
      jsonPendingAction,
      jsonText,
      setInputMode,
    });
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
      <ModelTestModeChips
        c={c}
        dismissJsonIssues={dismissJsonIssues}
        inputMode={inputMode}
        jsonMode={jsonMode}
        jsonText={jsonText}
        onApplyJson={() => {
          runJsonAction("apply");
        }}
        setInputMode={setInputMode}
        setJsonText={setJsonText}
      />
      <ModelTestInputBody
        c={c}
        confirmJsonPartial={confirmJsonPartial}
        dismissJsonIssues={dismissJsonIssues}
        inputMode={inputMode}
        jsonIssues={jsonIssues}
        jsonMode={jsonMode}
        jsonPendingAction={jsonPendingAction}
        jsonText={jsonText}
        setJsonText={setJsonText}
        sizeSource={sizeSource}
        unmappedRows={unmappedRows}
      />
      {c.kind === "chat" && <ModelTestChatParameterControls c={c} />}

      <ModelTestSubmitRow
        c={c}
        jsonMode={jsonMode}
        onJsonGenerate={() => {
          runJsonAction("generate");
        }}
      />

      <ModelTestProgressPanel
        generating={c.generating}
        progress={c.workflowProgress}
        since={c.generatingSince}
      />

      <ModelTestNotices c={c} cancelled={cancelled} />
    </SectionCard>
  );
};
