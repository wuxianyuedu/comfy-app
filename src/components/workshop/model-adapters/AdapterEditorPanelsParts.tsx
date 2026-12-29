"use client";

import { useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { SectionLabel } from "~/components/ui/section-label";
import { Textarea } from "~/components/ui/textarea";
import { TruncatedText } from "~/components/ui/truncated-text";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { textHandler } from "~/lib/form-props";
import { isRecord } from "~/lib/is-record";
import { cn } from "~/lib/utils";
import { readFieldPath } from "./AdapterMappingRows";

type AdapterPreviewState =
  | { body: unknown; endpoint?: string | undefined; ok: true }
  | { error: string; ok: false };

type AdapterTestResultState =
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
    };

const PreviewEndpointHint = ({ previewResult }: { previewResult: AdapterPreviewState | null }) => {
  if (previewResult === null || !previewResult.ok) {
    return null;
  }
  return (
    <TruncatedText className="text-ink-muted text-2xs min-w-0 truncate">
      {previewResult.endpoint ?? EMPTY_PLACEHOLDER}
    </TruncatedText>
  );
};

const PreviewResultBody = ({ previewResult }: { previewResult: AdapterPreviewState | null }) => {
  if (previewResult === null) {
    return null;
  }
  return (
    <pre
      className={cn(
        "mt-2 max-h-48 overflow-auto rounded-lg px-3 py-2 text-xs whitespace-pre-wrap",
        previewResult.ok ? "bg-surface-2 text-ink" : "bg-destructive/10 text-destructive",
      )}
    >
      {previewResult.ok ? JSON.stringify(previewResult.body, null, 2) : previewResult.error}
    </pre>
  );
};

const TestResultBody = ({ testResult }: { testResult: AdapterTestResultState | null }) => {
  if (testResult === null) {
    return null;
  }
  return (
    <div
      className={cn(
        "mt-2 flex flex-col gap-2 rounded-lg px-3 py-2 text-xs",
        testResult.ok ? "bg-success/10 text-success-strong" : "bg-destructive/10 text-destructive",
      )}
    >
      <p className="font-medium">
        {testResult.ok
          ? `测试通过（${testResult.status ?? "?"}）`
          : `测试失败：${testResult.errorKind}`}
      </p>
      {!testResult.ok && <p>{testResult.error}</p>}
      <p className="text-ink-soft">端点：{testResult.endpoint ?? EMPTY_PLACEHOLDER}</p>
      <p className="text-ink-soft">状态：{testResult.status ?? EMPTY_PLACEHOLDER}</p>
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
  );
};

export const AdapterTestPanel = ({
  dirty,
  modelName,
  onPreview,
  onTest,
}: {
  dirty: boolean;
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
}) => {
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<AdapterPreviewState | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AdapterTestResultState | null>(null);
  return (
    <div className="mt-4">
      <SectionLabel hint="预览不发请求；测试会向上游发一次最小请求，不写历史/不落正式产物">
        联调测试 / 请求预览
      </SectionLabel>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ink-soft text-2xs">基于已保存版本</span>
        {dirty && <span className="text-warning-strong text-2xs">请先保存适配器再预览/测试</span>}
        <Button
          className="px-3 py-1.5 text-xs"
          disabled={dirty || previewing || !modelName}
          onClick={() => {
            void (async () => {
              setPreviewing(true);
              try {
                const res = await onPreview();
                if (res.ok) {
                  setPreviewResult({ body: res.row.body, endpoint: res.row.endpoint, ok: true });
                } else {
                  setPreviewResult({ error: res.error, ok: false });
                }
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
          disabled={dirty || testing || !modelName}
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
        <PreviewEndpointHint previewResult={previewResult} />
      </div>
      <PreviewResultBody previewResult={previewResult} />
      <TestResultBody testResult={testResult} />
    </div>
  );
};

export const SampleResponsePreview = ({
  modeLabelText,
  outputField,
  onPickPath,
}: {
  modeLabelText: string;
  onPickPath: (path: string) => void;
  outputField: string;
}) => {
  const [sampleJson, setSampleJson] = useState("");
  const samplePreview = useMemo(() => {
    if (!sampleJson.trim()) {
      return null;
    }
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
    if (!samplePreview?.ok) {
      return [];
    }
    const out: Array<string> = [];
    const walk = (v: unknown, prefix: string, depth: number) => {
      if (depth > 4 || out.length >= 30) {
        return;
      }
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
          if (out.length >= 30) {
            return;
          }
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
                  className="text-2xs rounded px-1.5 font-mono"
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
};
