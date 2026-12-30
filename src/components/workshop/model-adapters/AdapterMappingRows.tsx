"use client";

import { useState } from "react";
import { Button } from "~/components/ui/button";
import { X } from "lucide-react";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { SelectMenu } from "~/components/ui/select-menu";
import { isRecord } from "~/lib/is-record";
import { cn } from "~/lib/utils";
import {
  WORKSHOP_INPUT_TYPES,
  isWorkshopInputType,
  workshopInputLabel,
  type AdapterConstantValue,
  type RemoteModeAdapter,
  type WorkshopInputType,
} from "~/lib/workshop/remote-model-adapter";

import { getWorkflowType } from "~/lib/workflow/workflow-types";

export function modeLabel(mode: string): string {
  return getWorkflowType(mode)?.label ?? mode;
}

/** 适配器的输入映射里是否已经接了某个统一输入类型。 */
export function hasInputType(inputs: RemoteModeAdapter["inputs"], type: string): boolean {
  return inputs.some((input) => input.type === type);
}

/** 按点分路径读取任意嵌套对象（数组支持整数下标）。 */
export function readFieldPath(obj: unknown, path: string): unknown {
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

/** 键值对形式的字段标签：中文名 + 机器 id 上标。
 *
 * id 是 `text-2xs` 且 `font-mono` —— 它**不是给读的文案**，是给「代码 / 日志 /
 * 配置里对得上」的记号，所以允许比正文小一档。中文名本身必须落在
 * `text-xs`(12px) 及以上，此前这里整条是 10px。 */
export const FieldLabelRow = ({ label, id }: { id?: string; label: string }) => {
  return (
    <span className="text-ink/80 text-xs font-medium">
      {label}
      {id !== undefined && id !== "" && (
        <span className="text-ink-muted/60 text-2xs ml-1 font-mono">{id}</span>
      )}
    </span>
  );
};

/** 输入映射的一行：统一输入类型 → 请求体字段名。
 *
 * 三格 + 一枚删除按钮。此前它是一行里塞 SelectMenu / 箭头 / input / ✕ 四件，
 * 且全部 10–11px；现在每一格按自己的角色取档（下拉与输入框 12px，箭头弱化）。 */
export const InputMappingRow = ({
  mode,
  row,
  index,
  onChange,
  onRemove,
  error,
}: {
  error?: InputRowError | undefined;
  index: number;
  mode: string;
  onChange: (next: { field: string; type: WorkshopInputType }) => void;
  onRemove: () => void;
  row: { field: string; type: WorkshopInputType };
}) => {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <SelectMenu
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行统一输入类型`}
          className={cn("w-52 shrink-0 text-xs", error?.type && "border-destructive/60")}
          labels={Object.fromEntries(
            WORKSHOP_INPUT_TYPES.map((t) => [t.type, `${workshopInputLabel(t.type)}（${t.type}）`]),
          )}
          onChange={(value) => {
            if (isWorkshopInputType(value)) {
              onChange({
                type: value,
                field: row.field,
              });
            }
          }}
          options={WORKSHOP_INPUT_TYPES.map((t) => t.type)}
          value={row.type}
        />
        <span aria-hidden className="text-ink-muted/50 shrink-0 text-xs">
          →
        </span>
        <input
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行的请求体字段名`}
          className={cn(
            "border-border bg-bg focus:border-primary min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none",
            error?.field && "border-destructive/60",
          )}
          onChange={(event) => {
            onChange({ type: row.type, field: event.target.value });
          }}
          placeholder="请求体字段名"
          value={row.field}
        />
        <Button
          aria-label={`删除第 ${index + 1} 行输入映射`}
          className="text-ink-muted/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          <X aria-hidden className="size-4" data-icon="inline-start" />
        </Button>
      </div>
      {(error?.type ?? error?.field) && (
        <p className="text-destructive text-2xs pl-1">
          {[error.type, error.field].filter(Boolean).join("；")}
        </p>
      )}
    </div>
  );
};

export type ConstantKind = "string" | "number" | "boolean" | "null" | "json";

const CONSTANT_KINDS: ReadonlyArray<ConstantKind> = ["string", "number", "boolean", "null", "json"];

/** 固定值类型下拉的取值走守卫收窄，`as` 会把任意串塞进联合类型。 */
function toConstantKind(value: string): ConstantKind {
  return CONSTANT_KINDS.find((k) => k === value) ?? "string";
}

export function constantKindOf(value: AdapterConstantValue): ConstantKind {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return "boolean";
  }
  if (typeof value === "number") {
    return "number";
  }
  if (typeof value === "string") {
    return "string";
  }
  return "json";
}

export function constantValueText(value: AdapterConstantValue, kind: ConstantKind): string {
  if (kind === "null") {
    return "null";
  }
  /* 标量与字符串走逐类型分支（不是 `String(value)`：那会把复合值写成 `[object Object]`）。 */
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/** `AdapterConstantValue` 的运行时形状判定（`JSON.parse` 结果收窄用）。 */
function isAdapterConstantValue(value: unknown): value is AdapterConstantValue {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    Array.isArray(value) ||
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    (typeof value === "object" && value !== null)
  );
}

export function parseConstantValue(text: string, kind: ConstantKind): AdapterConstantValue {
  if (kind === "string") {
    return text;
  }
  if (kind === "null") {
    return null;
  }
  if (kind === "boolean") {
    return text === "true";
  }
  if (kind === "number") {
    const n = Number(text);
    return Number.isFinite(n) ? n : 0;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isAdapterConstantValue(parsed) ? parsed : text;
  } catch {
    return text;
  }
}

export type ConstantRowError = { field?: string; value?: string };

export function validateAdapterConstants(
  adapter: RemoteModeAdapter,
): Array<ConstantRowError | undefined> {
  const rows = adapter.constants ?? [];
  const counts = new Map<string, number>();
  for (const row of rows) {
    const f = row.field.trim();
    if (f) {
      counts.set(f, (counts.get(f) ?? 0) + 1);
    }
  }
  return rows.map((row) => {
    const err: ConstantRowError = {};
    const f = row.field.trim();
    if (!f) {
      err.field = "字段名不能为空";
    } else if ((counts.get(f) ?? 0) > 1) {
      err.field = "字段名重复";
    }
    return Object.keys(err).length > 0 ? err : undefined;
  });
}

export function hasConstantErrors(adapter: RemoteModeAdapter): boolean {
  return validateAdapterConstants(adapter).some(Boolean);
}

/** 固定值的一行（#3590/#5765）：请求体字段名 → 每次请求原样带上的值。 */
const NUMBER_INPUT_RE = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function isIntermediateNumber(text: string): boolean {
  return (
    text === "" ||
    text === "-" ||
    text === "." ||
    text === "-." ||
    /^-?\d+\.$/.test(text) ||
    /^-?\d+\.\d+[eE][+-]?$/.test(text)
  );
}

function parseNumberInput(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed || !NUMBER_INPUT_RE.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export const ConstantRow = ({
  mode,
  row,
  index,
  onChange,
  onRemove,
  error,
}: {
  error?: ConstantRowError | undefined;
  index: number;
  mode: string;
  onChange: (next: { field: string; value: AdapterConstantValue }) => void;
  onRemove: () => void;
  row: { field: string; value: AdapterConstantValue };
}) => {
  const [kind, setKind] = useState<ConstantKind>(() => constantKindOf(row.value));
  const [text, setText] = useState(() => constantValueText(row.value, kind));
  const [localError, setLocalError] = useState<string | null>(null);
  const shownError = error?.value ?? localError;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值的请求体字段名`}
          className={cn(
            "border-border bg-bg focus:border-primary w-36 shrink-0 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none",
            error?.field && "border-destructive/60",
          )}
          onChange={(event) => {
            onChange({ field: event.target.value, value: row.value });
          }}
          placeholder="请求体字段名"
          value={row.field}
        />
        <NativeSelect
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值类型`}
          className="w-24 shrink-0"
          onChange={(e) => {
            /* 下拉的取值就是这几档字面量，形状由 CONSTANT_KINDS 守着。 */
            const nextKind = toConstantKind(e.target.value);
            const defaults: Record<ConstantKind, AdapterConstantValue> = {
              string: "",
              number: 0,
              boolean: false,
              null: null,
              json: {},
            };
            const nextValue = defaults[nextKind];
            setKind(nextKind);
            setText(constantValueText(nextValue, nextKind));
            setLocalError(null);
            onChange({ field: row.field, value: nextValue });
          }}
          size="sm"
          value={kind}
        >
          <NativeSelectOption value="string">字符串</NativeSelectOption>
          <NativeSelectOption value="number">数字</NativeSelectOption>
          <NativeSelectOption value="boolean">布尔</NativeSelectOption>
          <NativeSelectOption value="null">null</NativeSelectOption>
          <NativeSelectOption value="json">JSON</NativeSelectOption>
        </NativeSelect>
        <span aria-hidden className="text-ink-muted/50 shrink-0 text-xs">
          =
        </span>
        {kind === "boolean" ? (
          <NativeSelect
            aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值的取值`}
            className="min-w-0 flex-1"
            onChange={(e) => {
              onChange({ field: row.field, value: e.target.value === "true" });
            }}
            size="sm"
            value={constantValueText(row.value, "boolean")}
          >
            <NativeSelectOption value="true">true</NativeSelectOption>
            <NativeSelectOption value="false">false</NativeSelectOption>
          </NativeSelect>
        ) : kind === "null" ? (
          <span className="text-ink-muted min-w-0 flex-1 px-2 text-xs">null</span>
        ) : (
          <input
            aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值的取值`}
            className="border-border bg-bg focus:border-primary min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none"
            onBlur={() => {
              if (kind === "number" && parseNumberInput(text) === null && text.trim() !== "") {
                setLocalError("请输入有效数字");
              }
            }}
            onChange={(event) => {
              const raw = event.target.value;
              setText(raw);
              if (kind === "string") {
                setLocalError(null);
                onChange({ field: row.field, value: raw });
                return;
              }
              if (kind === "number") {
                const parsed = parseNumberInput(raw);
                if (parsed === null) {
                  setLocalError(
                    isIntermediateNumber(raw) || raw.trim() === "" ? null : "请输入有效数字",
                  );
                } else {
                  setLocalError(null);
                  onChange({ field: row.field, value: parsed });
                }
                return;
              }
              try {
                const parsed: unknown = JSON.parse(raw);
                if (isAdapterConstantValue(parsed)) {
                  setLocalError(null);
                  onChange({ field: row.field, value: parsed });
                } else {
                  setLocalError("JSON 不合法");
                }
              } catch {
                /* catch-ignore: JSON 解析失败转为行内校验提示，由输入框展示给用户 */
                setLocalError(raw.trim() === "" ? null : "JSON 不合法");
              }
            }}
            placeholder={kind === "number" ? "20" : kind === "json" ? '{"key":"value"}' : "固定值"}
            value={text}
          />
        )}
        <Button
          aria-label={`删除第 ${index + 1} 行固定值`}
          className="text-ink-muted/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          <X aria-hidden className="size-4" data-icon="inline-start" />
        </Button>
      </div>
      {(error?.field ?? shownError) && (
        <p className="text-destructive text-2xs pl-1">
          {[error?.field, shownError].filter(Boolean).join("；")}
        </p>
      )}
    </div>
  );
};

export type InputRowError = { field?: string; type?: string };

export function validateAdapterInputs(adapter: RemoteModeAdapter): Array<InputRowError> {
  if (adapter.inputs.length === 0) {
    return [{ field: "每个模式至少保留一条输入映射" }];
  }
  const typeCounts = new Map<string, number>();
  const fieldCounts = new Map<string, number>();
  for (const row of adapter.inputs) {
    typeCounts.set(row.type, (typeCounts.get(row.type) ?? 0) + 1);
    const f = row.field.trim();
    if (f) {
      fieldCounts.set(f, (fieldCounts.get(f) ?? 0) + 1);
    }
  }
  return adapter.inputs.map((row) => {
    const err: InputRowError = {};
    const f = row.field.trim();
    if (!f) {
      err.field = "请求体字段名不能为空";
    } else if ((fieldCounts.get(f) ?? 0) > 1) {
      err.field = "请求体字段名重复";
    }
    if ((typeCounts.get(row.type) ?? 0) > 1) {
      err.type = "该统一输入已映射";
    }
    return err;
  });
}

export function hasAdapterRowErrors(adapter: RemoteModeAdapter): boolean {
  return validateAdapterInputs(adapter).some((e) => Boolean(e.field ?? e.type));
}
