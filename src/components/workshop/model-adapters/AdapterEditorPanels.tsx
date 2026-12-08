"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { FormField } from "~/components/ui/form-field";
import { SectionLabel } from "~/components/ui/section-label";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";
import { TruncatedText } from "~/components/ui/truncated-text";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { textHandler } from "~/lib/form-props";
import { isRecord } from "~/lib/is-record";
import { cn } from "~/lib/utils";
import { WORKSHOP_INPUT_TYPES, type RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import {
  adapterInputsFromContract,
  expandContractInputs,
  modeContractInputIdLabel,
  type ModeContract,
} from "~/lib/workshop/model-mode-contract";
import { getWorkflowType } from "~/lib/workflow/workflow-types";
import {
  FieldLabelRow,
  InputMappingRow,
  ConstantRow,
  validateAdapterConstants,
  validateAdapterInputs,
  modeLabel,
} from "./AdapterMappingRows";

function readFieldPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (Array.isArray(cur)) {
      const idx = Number(part);
      cur = Number.isInteger(idx) ? cur[idx] : undefined;
    } else if (isRecord(cur)) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function AdapterTestPanel({
  modelName,
  onPreview,
  onTest,
}: {
  modelName: string;
  onPreview: () => Promise<
    | { ok: true; row: { body?: unknown; endpoint?: string; status?: number | null } }
    | { error: string; ok: false }
  >;
  onTest: () => Promise<
    | {
        endpoint: string | null;
        extracted: string | null;
        kind: "image" | "video";
        ok: true;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | {
        endpoint: string | null;
        error: string;
        errorKind: string;
        ok: false;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
  >;
}) {
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<
    { body: unknown; endpoint?: string; ok: true } | { error: string; ok: false } | null
  >(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    | {
        endpoint: string | null;
        extracted: string | null;
        kind: "image" | "video";
        ok: true;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | {
        endpoint: string | null;
        error: string;
        errorKind: string;
        ok: false;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | null
  >(null);
  return (
    <div className="mt-4">
      <SectionLabel hint="预览不发请求；测试会向上游发一次最小请求，不写历史/不落正式产物">
        联调测试 / 请求预览
      </SectionLabel>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="px-3 py-1.5 text-xs"
          disabled={previewing || !modelName}
          onClick={() => {
            void (async () => {
              setPreviewing(true);
              try {
                const res = await onPreview();
                if (res.ok)
                  setPreviewResult({ body: res.row.body, endpoint: res.row.endpoint, ok: true });
                else setPreviewResult({ error: res.error, ok: false });
              } catch (error) {
                setPreviewResult({
                  error: error instanceof Error ? error.message : "预览失败",
                  ok: false,
                });
              } finally {
                setPreviewing(false);
              }
            })();
          }}
          variant="outline"
        >
          {previewing ? "预览中…" : "预览请求体"}
        </Button>
        <Button
          className="px-3 py-1.5 text-xs"
          disabled={testing || !modelName}
          onClick={() => {
            void (async () => {
              setTesting(true);
              setTestResult(null);
              try {
                setTestResult(await onTest());
              } catch (error) {
                setTestResult({
                  endpoint: null,
                  error: error instanceof Error ? error.message : "测试失败",
                  errorKind: "端点",
                  ok: false,
                  requestBody: null,
                  response: null,
                  status: null,
                });
              } finally {
                setTesting(false);
              }
            })();
          }}
          variant="outline"
        >
          {testing ? "测试中…" : "测试适配器"}
        </Button>
        {previewResult?.ok && (
          <TruncatedText className="text-muted-foreground text-2xs min-w-0 truncate">
            {previewResult.endpoint ?? EMPTY_PLACEHOLDER}
          </TruncatedText>
        )}
      </div>
      {previewResult && (
        <pre
          className={cn(
            "mt-2 max-h-48 overflow-auto rounded-lg px-3 py-2 text-xs whitespace-pre-wrap",
            previewResult.ok ? "bg-surface-2 text-ink" : "bg-destructive/10 text-destructive",
          )}
        >
          {previewResult.ok ? JSON.stringify(previewResult.body, null, 2) : previewResult.error}
        </pre>
      )}
      {testResult && (
        <div
          className={cn(
            "mt-2 flex flex-col gap-2 rounded-lg px-3 py-2 text-xs",
            testResult.ok
              ? "bg-success/10 text-success-strong"
              : "bg-destructive/10 text-destructive",
          )}
        >
          <p className="font-medium">
            {testResult.ok
              ? `测试通过（${testResult.status ?? "?"}）`
              : `测试失败：${testResult.errorKind}`}
          </p>
          {!testResult.ok && <p>{testResult.error}</p>}
          <p className="text-muted-foreground">端点：{testResult.endpoint ?? EMPTY_PLACEHOLDER}</p>
          <p className="text-muted-foreground">状态：{testResult.status ?? EMPTY_PLACEHOLDER}</p>
          {testResult.ok && testResult.extracted ? (
            <p className="break-all">提取结果：{testResult.extracted}</p>
          ) : null}
          <Disclosure className="cursor-pointer" panelClassName="mt-1" trigger="请求体 / 响应">
            <pre className="bg-surface-2 text-ink max-h-48 overflow-auto rounded p-2 whitespace-pre-wrap">
              {JSON.stringify(
                { requestBody: testResult.requestBody, response: testResult.response },
                null,
                2,
              )}
            </pre>
          </Disclosure>
        </div>
      )}
    </div>
  );
}

export function SampleResponsePreview({
  modeLabelText,
  outputField,
  onPickPath,
}: {
  modeLabelText: string;
  onPickPath: (path: string) => void;
  outputField: string;
}) {
  const [sampleJson, setSampleJson] = useState("");
  const samplePreview = useMemo(() => {
    if (!sampleJson.trim()) return null;
    try {
      const parsed = JSON.parse(sampleJson) as unknown;
      const path = outputField.trim();
      const value = path ? readFieldPath(parsed, path) : undefined;
      return { hasPath: Boolean(path), ok: true as const, parsed, value };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "JSON 解析失败",
        ok: false as const,
      };
    }
  }, [sampleJson, outputField]);
  const samplePaths = useMemo(() => {
    if (!samplePreview?.ok) return [];
    const out: Array<string> = [];
    const walk = (v: unknown, prefix: string, depth: number) => {
      if (depth > 4 || out.length >= 30) return;
      if (Array.isArray(v)) {
        v.slice(0, 8).forEach((item, i) => {
          walk(item, prefix ? `${prefix}.${i}` : String(i), depth + 1);
        });
        return;
      }
      if (isRecord(v)) {
        for (const [k, val] of Object.entries(v)) {
          const pth = prefix ? `${prefix}.${k}` : k;
          out.push(pth);
          walk(val, pth, depth + 1);
          if (out.length >= 30) return;
        }
      }
    };
    walk(samplePreview.parsed, "", 0);
    return out;
  }, [samplePreview]);
  return (
    <div className="mt-4">
      <SectionLabel hint="粘贴样例响应 JSON，实时验证产物字段路径；不产生真实请求">
        样例响应预览
      </SectionLabel>
      <Textarea
        aria-label={`${modeLabelText} 样例响应 JSON`}
        className="min-h-24 font-mono text-xs"
        onChange={textHandler(setSampleJson)}
        placeholder='{"data":[{"url":"..."}]}'
        value={sampleJson}
      />
      {samplePreview && (
        <div className="mt-2 flex flex-col gap-2">
          <p
            className={cn(
              "rounded-lg px-3 py-2 text-xs",
              samplePreview.ok
                ? samplePreview.hasPath &&
                  samplePreview.value !== null &&
                  samplePreview.value !== undefined
                  ? "bg-success/10 text-success-strong"
                  : "bg-warning/10 text-warning-strong"
                : "bg-destructive/10 text-destructive",
            )}
          >
            {samplePreview.ok
              ? samplePreview.hasPath
                ? samplePreview.value === null || samplePreview.value === undefined
                  ? "未命中该路径"
                  : `命中：${typeof samplePreview.value === "string" ? samplePreview.value : JSON.stringify(samplePreview.value)}`
                : "请填写产物字段路径后再验证"
              : `JSON 解析失败：${samplePreview.error}`}
          </p>
          {samplePreview.ok && samplePaths.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {samplePaths.map((pth) => (
                <Button
                  className="text-2xs h-auto rounded px-1.5 py-0.5 font-mono"
                  key={pth}
                  onClick={() => {
                    onPickPath(pth);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  {pth}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 当前选中模式的适配编辑卡：输入映射 + 固定值 + 产物字段路径。
 *  端点路径不在这页（#3631）—— 模型级端点在「设置 → 远程模型」的接口端点下拉。 */
export function AdapterCard({
  adapter,
  contract,
  modelName,
  onChange,
  onPreview,
  onTest,
}: {
  adapter: RemoteModeAdapter;
  contract: ModeContract;
  modelName: string;
  onChange: (updater: (a: RemoteModeAdapter) => RemoteModeAdapter) => void;
  onPreview: () => Promise<
    | { ok: true; row: { body?: unknown; endpoint?: string; status?: number | null } }
    | { error: string; ok: false }
  >;
  onTest: () => Promise<
    | {
        endpoint: string | null;
        extracted: string | null;
        kind: "image" | "video";
        ok: true;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | {
        endpoint: string | null;
        error: string;
        errorKind: string;
        ok: false;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
  >;
}) {
  const update = onChange;
  const inputErrors = useMemo(() => validateAdapterInputs(adapter), [adapter]);
  const availableInputTypes = useMemo(
    () => WORKSHOP_INPUT_TYPES.filter((t) => !adapter.inputs.some((r) => r.type === t.type)),
    [adapter.inputs],
  );
  const contractCoverage = useMemo(() => {
    const entries = expandContractInputs(contract);
    return entries.map((entry) => {
      const mappable = entry.types.length > 0;
      const mapped = mappable && entry.types.some((t) => adapter.inputs.some((r) => r.type === t));
      return {
        ...entry,
        mappable,
        mapped,
        label: modeContractInputIdLabel(entry.id, contract.customInputs),
      };
    });
  }, [adapter.inputs, contract]);
  const missingRequired = contractCoverage.filter((c) => c.required && c.mappable && !c.mapped);
  const unmappable = contractCoverage.filter((c) => !c.mappable);
  return (
    <section className="border-border bg-surface mt-4 rounded-xl border p-4">
      <div className="border-border mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b pb-2">
        <h2 className="text-ink text-sm font-semibold">
          {modeLabel(adapter.mode)}
          <span className="text-muted-foreground/60 text-2xs ml-1.5 font-mono">{adapter.mode}</span>
        </h2>
        <span className="text-muted-foreground text-xs">
          产物：
          {getWorkflowType(adapter.mode)?.category === "video" ? "视频（video）" : "图片（image）"}
        </span>
      </div>

      <div className="border-border mb-4 rounded-lg border p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-ink text-xs font-medium">契约覆盖</span>
          <Button
            className="px-2 py-1 text-xs"
            onClick={() => {
              const defaults = adapterInputsFromContract(contract);
              update((x) => {
                const existing = new Set(x.inputs.map((r) => r.type));
                const toAdd = defaults.filter((r) => !existing.has(r.type));
                return toAdd.length ? { ...x, inputs: [...x.inputs, ...toAdd] } : x;
              });
            }}
            size="xs"
            variant="outline"
          >
            按契约补齐缺失映射
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          {contractCoverage.map((c) => (
            <div className="flex items-center justify-between gap-2 text-xs" key={c.id}>
              <span className="min-w-0 truncate">
                {c.label}
                <span
                  className={cn("ml-1", c.required ? "text-destructive" : "text-muted-foreground")}
                >
                  {c.required ? "必填" : "可选"}
                </span>
              </span>
              <span
                className={cn(
                  "shrink-0",
                  c.mappable
                    ? c.mapped
                      ? "text-success-strong"
                      : c.required
                        ? "text-destructive"
                        : "text-warning-strong"
                    : "text-muted-foreground",
                )}
              >
                {c.mappable ? (c.mapped ? "已映射" : "未映射") : "仅本地工作流可用"}
              </span>
            </div>
          ))}
        </div>
        {missingRequired.length > 0 && (
          <p className="text-destructive mt-2 text-xs font-medium">
            {missingRequired.map((c) => `必填口 ${c.id} 未映射`).join("；")}；保存前请补齐。
          </p>
        )}
        {unmappable.length > 0 && (
          <p className="text-muted-foreground text-2xs mt-2">
            {unmappable.length} 个自定义/非远端口仅本地工作流可用。
          </p>
        )}
      </div>

      <div className="mt-1">
        <SectionLabel hint="每行把一种统一输入映射到该接口的请求字段">输入映射</SectionLabel>
        <div className="flex flex-col gap-2">
          {adapter.inputs.map((row, i) => (
            <InputMappingRow
              error={inputErrors[i]}
              index={i}
              key={`${adapter.mode}-${row.type}-${i}`}
              mode={adapter.mode}
              onChange={(next) => {
                update((x) => ({ ...x, inputs: x.inputs.map((r, j) => (j === i ? next : r)) }));
              }}
              onRemove={() => {
                update((x) => ({ ...x, inputs: x.inputs.filter((_, j) => j !== i) }));
              }}
              row={row}
            />
          ))}
          <SelectChip
            className="self-start px-2.5 py-1 text-xs"
            disabled={availableInputTypes.length === 0}
            onClick={() => {
              const next = availableInputTypes[0];
              if (!next) {
                return;
              }
              update((x) => ({
                ...x,
                inputs: [...x.inputs, { type: next.type, field: next.type }],
              }));
            }}
            selected={false}
            shape="dashed"
          >
            <Plus aria-hidden className="size-4" data-icon="inline-start" />
            添加输入映射
          </SelectChip>
          {availableInputTypes.length === 0 && (
            <p className="text-muted-foreground text-2xs">没有可添加的统一输入类型</p>
          )}
        </div>
      </div>

      {/* 固定值字段（#3590/#5765）：不是用户输入、每次请求都带上的键值。 */}
      <div className="mt-4">
        <SectionLabel hint="每次请求都原样带上的请求体键值（接口必填的固定参数写这里）">
          固定值
        </SectionLabel>
        <div className="flex flex-col gap-2">
          {(adapter.constants ?? []).map((row, i) => (
            <ConstantRow
              error={validateAdapterConstants(adapter)[i]}
              index={i}
              key={`${adapter.mode}-const-${i}`}
              mode={adapter.mode}
              onChange={(next) => {
                update((x) => ({
                  ...x,
                  constants: (x.constants ?? []).map((r, j) => (j === i ? next : r)),
                }));
              }}
              onRemove={() => {
                update((x) => ({
                  ...x,
                  constants: (x.constants ?? []).filter((_, j) => j !== i),
                }));
              }}
              row={row}
            />
          ))}
          <SelectChip
            className="self-start px-2.5 py-1 text-xs"
            onClick={() => {
              update((x) => ({
                ...x,
                constants: [...(x.constants ?? []), { field: "", value: "" }],
              }));
            }}
            selected={false}
            shape="dashed"
          >
            <Plus aria-hidden className="size-4" data-icon="inline-start" />
            添加固定值
          </SelectChip>
        </div>
      </div>

      <AdapterTestPanel modelName={modelName} onPreview={onPreview} onTest={onTest} />

      <SampleResponsePreview
        modeLabelText={modeLabel(adapter.mode)}
        onPickPath={(p) => {
          update((x) => ({ ...x, outputField: p }));
        }}
        outputField={adapter.outputField}
      />

      <FormField
        /* 「通用提取」说清楚找哪些字段（#3622）：留空不该是一句黑话。 */
        hint="留空走通用提取：按 url / image_url / video_url / download_url 等常见字段名在响应里自动搜索（b64_json 等载荷转成 data URL）；视频响应还会认 id / task_id / video_id 等任务键，命中后进轮询。"
        id={`adapter-output-${adapter.mode}`}
        label={<FieldLabelRow id="响应 JSON 内，如 url / data.0.url" label="产物字段路径" />}
        labelClassName="mt-4 mb-1.5"
      >
        {(a11y) => (
          <input
            {...a11y}
            className="border-border bg-bg focus:border-primary w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none"
            onChange={(event) => {
              update((x) => ({ ...x, outputField: event.target.value }));
            }}
            placeholder="url"
            value={adapter.outputField}
          />
        )}
      </FormField>
    </section>
  );
}
