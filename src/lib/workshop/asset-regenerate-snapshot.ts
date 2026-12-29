/**
 * FR-AL-04 资产参数快照的提取 / 字段对照 / 未匹配读数（纯函数）。
 * 与 `asset-regenerate.ts` 拆分只为文件行数阈值；对外入口仍是 `buildAssetRegeneratePlan`。
 */
import { asRecord, isRecord } from "~/lib/is-record";
import { DEFAULT_SIZE_PRESET_TABLE } from "~/lib/media/size-presets";
import { modeContractEntries, type ModeContract } from "./model-mode-contract";
import type {
  AssetRegenerateAssetInput,
  AssetRegenerateField,
  AssetRegenerateFieldStatus,
  AssetRegenerateWorkflowContext,
  RawInput,
  SnapshotPart,
} from "./asset-regenerate-types";
import { buildEncapsulatedInputs } from "./workflow-encapsulation";
import type { WorkshopExposedValues } from "./workflow-encapsulation-types";

export type SnapshotCollection = {
  fields: Array<SnapshotPart>;
  inputs: Record<string, string>;
  referenceCount: number;
};
const SIZE_PIN_TO_TEST_KEY: Readonly<Record<string, string>> = {
  aspect_ratio: "aspect-ratio",
  "aspect-ratio": "aspect-ratio",
  megapixels: "megapixels",
  multiple: "multiple",
  resolution: "resolution",
};

const SEED_PIN_RE = /seed|noise_seed/i;
const KNOWN_MODEL_TEST_KEYS = new Set([
  "prompt",
  "negative",
  "aspect-ratio",
  "megapixels",
  "resolution",
  "multiple",
  "image",
  "first-frame",
  "last-frame",
  "duration",
  "seed",
]);

function valueText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim() === "" ? "" : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function workflowInputsOf(params: Record<string, unknown>): Array<RawInput> {
  const raw = params["workflowInputs"];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<RawInput> = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item["name"] !== "string") {
      continue;
    }
    out.push({
      name: item["name"],
      value: item["value"],
      ...(typeof item["nodeId"] === "string" ? { nodeId: item["nodeId"] } : {}),
    });
  }
  return out;
}

function inputsByName(inputs: ReadonlyArray<RawInput>): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const input of inputs) {
    if (!map.has(input.name)) {
      map.set(input.name, input.value);
    }
  }
  return map;
}

function pinValue(inputs: ReadonlyArray<RawInput>, names: ReadonlyArray<string>): unknown {
  const byName = inputsByName(inputs);
  for (const name of names) {
    const value = byName.get(name);
    if (valueText(value) !== "") {
      return value;
    }
  }
  return undefined;
}

function seedPinValue(inputs: ReadonlyArray<RawInput>): unknown {
  const found = inputs.find(
    (input) => SEED_PIN_RE.test(input.name) && valueText(input.value) !== "",
  );
  return found?.value;
}

function sizePartsOf(
  params: Record<string, unknown>,
  inputs: ReadonlyArray<RawInput>,
): Array<SnapshotPart> {
  const parts: Array<SnapshotPart> = [];
  const seen = new Set<string>();
  const push = (id: string, value: unknown) => {
    const text = valueText(value);
    if (text === "" || seen.has(id)) {
      return;
    }
    seen.add(id);
    parts.push({ id, label: id, value: text });
  };
  for (const input of inputs) {
    const key = SIZE_PIN_TO_TEST_KEY[input.name];
    if (key !== undefined) {
      push(key, input.value);
    }
  }
  const size = asRecord(params["size"]);
  if (size) {
    push("aspect-ratio", size["ratio"]);
    push("resolution", size["clarity"]);
    push("multiple", size["multiple"]);
  }
  return parts;
}

type SnapshotResolver = (
  asset: AssetRegenerateAssetInput,
  params: Record<string, unknown>,
  inputs: ReadonlyArray<RawInput>,
) => unknown;

const SNAPSHOT_RESOLVERS = new Map<string, SnapshotResolver>([
  ["prompt", (asset, params) => (valueText(asset.prompt) === "" ? params["prompt"] : asset.prompt)],
  [
    "negative",
    (asset, params) =>
      (valueText(asset.negativePrompt) === "" ? undefined : asset.negativePrompt) ??
      params["negative"] ??
      params["negativePrompt"],
  ],
  ["seed", (_asset, params, inputs) => params["seed"] ?? seedPinValue(inputs)],
  [
    "duration",
    (_asset, params, inputs) =>
      params["duration"] ?? params["frames"] ?? pinValue(inputs, ["duration", "length", "frames"]),
  ],
  [
    "first-frame",
    (_asset, params, inputs) =>
      params["firstFrame"] ??
      params["first-frame"] ??
      pinValue(inputs, ["first_frame", "firstFrame"]),
  ],
  [
    "last-frame",
    (_asset, params, inputs) =>
      params["lastFrame"] ?? params["last-frame"] ?? pinValue(inputs, ["last_frame", "lastFrame"]),
  ],
]);

function resolveSnapshotBase(
  asset: AssetRegenerateAssetInput,
  params: Record<string, unknown>,
  inputs: ReadonlyArray<RawInput>,
  portId: string,
): unknown {
  const resolver = SNAPSHOT_RESOLVERS.get(portId);
  if (resolver !== undefined) {
    return resolver(asset, params, inputs);
  }
  return params[portId] ?? pinValue(inputs, [portId]);
}

function addContractPart(
  collection: SnapshotCollection,
  asset: AssetRegenerateAssetInput,
  params: Record<string, unknown>,
  rawInputs: ReadonlyArray<RawInput>,
  entry: { id: string; label: string },
) {
  const { id, label } = entry;
  if (id === "reference-image" || id.startsWith("reference-image-")) {
    return;
  }
  if (id === "size") {
    const parts = sizePartsOf(params, rawInputs);
    if (parts.length === 0) {
      return;
    }
    for (const part of parts) {
      collection.inputs[part.id] = part.value;
    }
    collection.fields.push({
      id: "size",
      label,
      value: parts.map((part) => `${part.label}=${part.value}`).join(" · "),
    });
    return;
  }
  const text = valueText(resolveSnapshotBase(asset, params, rawInputs, id));
  if (text === "") {
    return;
  }
  collection.inputs[id] = text;
  collection.fields.push({ id, label, value: text });
}

function referenceCountOf(params: Record<string, unknown>): number {
  return Array.isArray(params["referenceImages"])
    ? params["referenceImages"].filter((item): item is string => typeof item === "string").length
    : 0;
}

export function collectSnapshotParts(
  asset: AssetRegenerateAssetInput,
  mode: string,
  contracts: ReadonlyArray<ModeContract> | null | undefined,
): SnapshotCollection {
  const params = asRecord(asset.params) ?? {};
  const rawInputs = workflowInputsOf(params);
  const collection: SnapshotCollection = {
    fields: [],
    inputs: {},
    referenceCount: referenceCountOf(params),
  };
  for (const entry of modeContractEntries(mode, contracts)) {
    addContractPart(collection, asset, params, rawInputs, entry);
  }
  return collection;
}

export function numericSeed(value: string | undefined): number | undefined {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") {
    return undefined;
  }
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function numericValue(value: string | undefined): number | undefined {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") {
    return undefined;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function sizeSpecFromInputs(inputs: Record<string, string>): WorkshopExposedValues["size"] {
  const ratio = inputs["aspect-ratio"];
  const clarity = inputs["resolution"] ?? inputs["megapixels"];
  const multiple = numericValue(inputs["multiple"]);
  if (ratio === undefined && clarity === undefined && multiple === undefined) {
    return undefined;
  }
  return {
    ...(ratio === undefined ? {} : { ratio }),
    ...(clarity === undefined ? {} : { clarity }),
    ...(multiple === undefined ? {} : { multiple }),
  };
}

function exposedValuesOf(inputs: Record<string, string>): WorkshopExposedValues {
  const custom: Record<string, string> = {};
  for (const [key, value] of Object.entries(inputs)) {
    if (!KNOWN_MODEL_TEST_KEYS.has(key)) {
      custom[key] = value;
    }
  }
  const seed = numericSeed(inputs["seed"]);
  const duration = numericValue(inputs["duration"]);
  const size = sizeSpecFromInputs(inputs);
  return {
    ...(inputs["prompt"] === undefined ? {} : { prompt: inputs["prompt"] }),
    ...(inputs["negative"] === undefined ? {} : { negativePrompt: inputs["negative"] }),
    ...(inputs["first-frame"] === undefined ? {} : { firstFrame: inputs["first-frame"] }),
    ...(inputs["last-frame"] === undefined ? {} : { lastFrame: inputs["last-frame"] }),
    ...(duration === undefined ? {} : { duration }),
    ...(seed === undefined ? {} : { seed }),
    ...(size === undefined ? {} : { size }),
    ...(Object.keys(custom).length === 0 ? {} : { custom }),
  };
}

export function unmatchedOf(
  context: AssetRegenerateWorkflowContext,
  inputs: Record<string, string>,
  partIds: ReadonlyArray<string>,
): { unmatched: Array<string>; warnings: Array<string> } {
  if (!context.workflowFound) {
    /* 工作流已不存在：各字段由 buildFields 标为 missing 并给工作流缺失说明，
       不再借用「未匹配端口」读数，避免出现「端口没连线」的误导文案。 */
    return { unmatched: [], warnings: [] };
  }
  if (context.io === null || Object.keys(context.io).length === 0) {
    return { unmatched: [...partIds], warnings: [] };
  }
  const built = buildEncapsulatedInputs({
    io: context.io,
    mode: context.mode,
    paramMap: context.paramMap,
    values: exposedValuesOf(inputs),
    ...(context.contractIds === undefined ? {} : { contractIds: context.contractIds }),
    ...(context.contractSizeSource === undefined
      ? {}
      : { contractSizeSource: context.contractSizeSource }),
    table: context.sizeTable ?? DEFAULT_SIZE_PRESET_TABLE,
  });
  return { unmatched: built.unmatched, warnings: built.warnings ?? [] };
}

function isFieldUnmatched(id: string, unmatched: ReadonlyArray<string>): boolean {
  if (unmatched.includes(id)) {
    return true;
  }
  return id === "size" && unmatched.some((item) => item === "size" || item.startsWith("size-"));
}

function fieldStatusOf(
  id: string,
  unmatched: ReadonlyArray<string>,
  workflowFound: boolean,
): AssetRegenerateFieldStatus {
  if (!workflowFound) {
    return "missing";
  }
  return isFieldUnmatched(id, unmatched) ? "unmatched" : "same";
}

function workflowFieldsOf(
  asset: AssetRegenerateAssetInput,
  context: AssetRegenerateWorkflowContext,
): AssetRegenerateField {
  const workflowName = valueText(asset.workflowName);
  const snapshot = workflowName === "" ? (context.workflowId ?? "") : (asset.workflowName ?? "");
  const next = context.workflowFound
    ? (context.workflowName ?? context.workflowId ?? "当前工作流")
    : "工作流已不存在";
  return {
    id: "workflow",
    label: "工作流",
    snapshotValue: snapshot === "" ? "未记录" : snapshot,
    nextValue: next,
    status: context.workflowFound ? "same" : "missing",
    ...(context.workflowFound || context.workflowMessage === null
      ? {}
      : { message: context.workflowMessage }),
  };
}

export function buildFields(args: {
  asset: AssetRegenerateAssetInput;
  context: AssetRegenerateWorkflowContext;
  parts: Array<SnapshotPart>;
  referenceCount: number;
  unmatched: Array<string>;
  unmatchedMessage: string | null;
}): Array<AssetRegenerateField> {
  const { asset, context, parts, referenceCount, unmatched, unmatchedMessage } = args;
  const fields: Array<AssetRegenerateField> = [workflowFieldsOf(asset, context)];
  for (const part of parts) {
    const status = fieldStatusOf(part.id, unmatched, context.workflowFound);
    fields.push({
      id: part.id,
      label: part.label,
      snapshotValue: part.value,
      nextValue:
        status === "unmatched"
          ? "接不上（沿用工作流默认值）"
          : status === "missing"
            ? "未校验（工作流已不存在）"
            : part.value,
      status,
      ...(status === "unmatched" && unmatchedMessage !== null ? { message: unmatchedMessage } : {}),
    });
  }
  if (referenceCount > 0) {
    fields.push({
      id: "reference-image",
      label: "参考图",
      snapshotValue: `${String(referenceCount)} 张`,
      nextValue: "需在测试模型重新选择",
      status: "changed",
      message: "参考图不会随参数快照静默带入测试模型，请重新选择后再生成。",
    });
  }
  return fields;
}
