"use client";

import { useMemo } from "react";
import { Plus } from "lucide-react";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { SectionLabel } from "~/components/ui/section-label";
import { SelectChip } from "~/components/ui/select-chip";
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
  isSizeSource,
  sizeSourceFigure,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";
import {
  hasInputType,
  FieldLabelRow,
  InputMappingRow,
  ConstantRow,
  validateAdapterConstants,
  validateAdapterInputs,
  modeLabel,
} from "./AdapterMappingRows";
import { AdapterTestPanel, SampleResponsePreview } from "./AdapterEditorPanelsParts";

export { AdapterTestPanel, SampleResponsePreview } from "./AdapterEditorPanelsParts";

/** 契约口 → 适配器覆盖读数（可映射 / 已映射 / 尺寸派生）。抽成纯函数只为压住
 *  `AdapterCard` 的函数长度（规范 §12.13）。 */
function contractCoverageOf(
  contract: ModeContract,
  inputs: RemoteModeAdapter["inputs"],
): Array<
  ReturnType<typeof expandContractInputs>[number] & {
    derivedSize: SizeSource | null;
    label: string;
    mappable: boolean;
    mapped: boolean;
  }
> {
  return expandContractInputs(contract).map((entry) => {
    const mappable = entry.types.length > 0;
    const mapped = mappable && entry.types.some((type) => hasInputType(inputs, type));
    /* 尺寸来源已声明时 size 口是派生口（由那张图的实际像素决定）：它既没有可映射的
     *  输入类型，也不该被说成「仅本地工作流可用」。 */
    const derivedSize =
      entry.id === "size" && isSizeSource(contract.sizeSource) ? contract.sizeSource : null;
    return {
      ...entry,
      derivedSize,
      mappable,
      mapped,
      label: modeContractInputIdLabel(entry.id, contract.customInputs),
    };
  });
}

/** 契约覆盖区块（可映射 / 已映射 / 派生尺寸 + 缺必填提示）。抽成独立组件只为让
 *  `AdapterCard` 留在视图热点上限内（≤200 行，规范 §12.13）。 */
const ContractCoveragePanel = ({
  adapter,
  contract,
  onUpdate,
}: {
  adapter: RemoteModeAdapter;
  contract: ModeContract;
  onUpdate: (updater: (a: RemoteModeAdapter) => RemoteModeAdapter) => void;
}) => {
  const contractCoverage = useMemo(
    () => contractCoverageOf(contract, adapter.inputs),
    [adapter.inputs, contract],
  );
  const missingRequired = contractCoverage.filter((c) => c.required && c.mappable && !c.mapped);
  const unmappable = contractCoverage.filter((c) => !c.mappable && c.derivedSize === null);
  return (
    <div className="border-border mb-4 rounded-lg border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-ink text-xs font-medium">契约覆盖</span>
        <Button
          className="px-2 py-1 text-xs"
          onClick={() => {
            const defaults = adapterInputsFromContract(contract);
            onUpdate((x) => {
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
              <span className={cn("ml-1", c.required ? "text-destructive" : "text-ink-muted")}>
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
                  : "text-ink-muted",
              )}
            >
              {c.mappable
                ? c.mapped
                  ? "已映射"
                  : "未映射"
                : c.derivedSize === null
                  ? "仅本地工作流可用"
                  : `尺寸由${sizeSourceFigure(c.derivedSize)}决定`}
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
        <p className="text-ink-soft text-2xs mt-2">
          {unmappable.length} 个自定义/非远端口仅本地工作流可用。
        </p>
      )}
    </div>
  );
};

/** 当前选中模式的适配编辑卡：输入映射 + 固定值 + 产物字段路径。
 *  端点路径不在这页（#3631）—— 模型级端点在「设置 → 远程模型」的接口端点下拉。 */
export const AdapterCard = ({
  adapter,
  contract,
  dirty,
  modelName,
  onChange,
  onPreview,
  onTest,
}: {
  adapter: RemoteModeAdapter;
  contract: ModeContract;
  dirty: boolean;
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
}) => {
  const update = onChange;
  const inputErrors = useMemo(() => validateAdapterInputs(adapter), [adapter]);
  const availableInputTypes = useMemo(
    () => WORKSHOP_INPUT_TYPES.filter((t) => !adapter.inputs.some((r) => r.type === t.type)),
    [adapter.inputs],
  );
  return (
    <section className="border-border bg-surface mt-4 rounded-xl border p-4">
      <div className="border-border mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b pb-2">
        <h2 className="text-ink text-sm font-semibold">
          {modeLabel(adapter.mode)}
          <span className="text-ink-muted/60 text-2xs ml-1.5 font-mono">{adapter.mode}</span>
        </h2>
        <span className="text-ink-muted text-xs">
          产物：
          {getWorkflowType(adapter.mode)?.category === "video" ? "视频（video）" : "图片（image）"}
        </span>
      </div>
      <ContractCoveragePanel adapter={adapter} contract={contract} onUpdate={update} />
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
          {adapter.inputs.length === 0 && (
            <p className="text-destructive text-2xs">
              每个模式至少保留一条输入映射；不需要该模式请在左栏删除模式。
            </p>
          )}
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
            <p className="text-ink-soft text-2xs">没有可添加的统一输入类型</p>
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
      <AdapterTestPanel dirty={dirty} modelName={modelName} onPreview={onPreview} onTest={onTest} />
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
};
