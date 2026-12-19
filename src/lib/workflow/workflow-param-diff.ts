/* ── 两份工作流「对外参数配置」的结构化差异（按模式）──
 *
 * 现有 RAW 差异（`workflow-json-diff`）只比节点 / widget / 连线，比不出「对外参数」
 * 这一层的改动：某个对外参数在这个模式落到哪一行、那一行必填没必填、可见不可见、
 * 模式默认值是多少。这些事实住在 `workflowIO`（条目 + `modeOverrides`）与
 * `paramMap.source.mode:<模式>` 里，与节点级 RAW 是两套键空间，得单独算。
 *
 * 本模块只做纯派生（§17.2 第①层：无 React、无 IO、无 components 依赖）：吃两侧的
 * `io` + `paramMap`，按一个模式吐两份可渲染的差异——
 *   · `wiring`：每个对外参数（契约口）在当前模式的落点，两侧对比；
 *   · `config`：每个对外输入端口（ioKey）在当前模式的必填 / 可见性 / 模式默认值，两侧对比。
 * 判据与库内「编辑对外参数」/「IO 预览」同源（`buildParamEntries` / `resolveMapping` /
 * `resolveEntryRequired` / `isVisibleInMode` / `resolveEntryDefault`），不另写一套。
 *
 * 方向约定：`self` = 当前查看的工作流行，`target` = 选定的同名对比目标。
 * 差异文案里的「新增 / 删除」都站在这个方向上读（target 相对 self 多 / 少了什么）。
 */

import {
  buildParamEntries,
  parseParamMapping,
  resolveMapping,
  type ParamEntry,
} from "./workflow-param-mapping";
import {
  isVisibleInMode,
  resolveEntryDefault,
  resolveEntryRequired,
  type WorkflowIOMap,
} from "./workflow-io-types";

/** 一侧的可对比配置（取自库行 / 详情富化后的同名字段）。 */
export type ParamConfigSide = {
  defaultMode?: string | null;
  /** 对外 IO 表（workflowIO 列 / 富化后的 map）。 */
  io: WorkflowIOMap | null | undefined;
  /** 模式清单（工作流级 modes）。 */
  modes?: ReadonlyArray<string>;
  /** 对外参数连线表（paramMap 列原样，含 `source.mode:<模式>`）。 */
  paramMap?: unknown;
};

/** 某个对外参数在某一侧、某一模式下的落点状态。
 *  `wired` = 连到某一行；`disconnected` = 作者显式断开（`null`）；
 *  `unwired` = 这个模式没画过线（与断开是两回事）。 */
export type WiringState = "disconnected" | "unwired" | "wired";

/** 两侧落点对比的结论。`changedWiring` 为真 = `changed` / `added` / `removed`。 */
export type WiringKind = "added" | "changed" | "none" | "removed" | "same";

/** 一个对外参数（契约口）在当前模式的落点差异。 */
export type ParamWiringDiff = {
  cls: ParamEntry["cls"];
  entryId: string;
  kind: WiringKind;
  label: string;
  self: WiringState;
  selfIoKey: string | null;
  target: WiringState;
  targetIoKey: string | null;
};

/** 一个字段（必填 / 可见 / 默认值）的两侧对比。 */
export type ConfigField<T> = {
  changed: boolean;
  self: T;
  target: T;
};

/** 一个对外输入端口（ioKey）在当前模式的配置差异。 */
export type ParamConfigDiff = {
  /** 模式默认值（文本化后对比；`""` = 无默认值）。 */
  defaultValue: ConfigField<string>;
  ioKey: string;
  label: string;
  /** 端口自身声明类型（大写，缺省 `*`）。 */
  pinType: string;
  required: ConfigField<boolean>;
  visible: ConfigField<boolean>;
};

/** 单个模式下、两侧对外参数配置的完整差异。 */
export type ParamModeDiff = {
  changedConfigCount: number;
  changedWiringCount: number;
  config: Array<ParamConfigDiff>;
  mode: string | null;
  wiring: Array<ParamWiringDiff>;
};

/** 该侧是否真的画了线（连到一行）。 */
function isWired(state: WiringState): boolean {
  return state === "wired";
}

/** 把一侧的 `resolveMapping` 结果读成「落点状态 + ioKey」。 */
function wiringState(
  resolved: Record<string, string | null>,
  entryId: string,
): { ioKey: string | null; state: WiringState } {
  if (!Object.hasOwn(resolved, entryId)) {
    return { state: "unwired", ioKey: null };
  }
  const value = resolved[entryId];
  if (value === null || value === undefined || value === "") {
    return { state: "disconnected", ioKey: null };
  }
  return { state: "wired", ioKey: value };
}

/** 两侧落点状态的对比结论。 */
function wiringKindOf(
  self: WiringState,
  target: WiringState,
  selfIoKey: string | null,
  targetIoKey: string | null,
): WiringKind {
  if (!isWired(self) && !isWired(target)) {
    return "none";
  }
  if (isWired(self) && isWired(target)) {
    return selfIoKey === targetIoKey ? "same" : "changed";
  }
  if (!isWired(self) && isWired(target)) {
    return "added";
  }
  return "removed";
}

/** 默认值的展示文本：对象 / 数组走 JSON，标量走 String，缺省空串。 */
function defaultText(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    /* 循环引用 / BigInt 等 JSON.stringify 处理不了的极端值：不谎报成一个可读默认值，
     * 给空串（与「无默认值」同档），两侧都空即视为一致。 */
    return "";
  }
}

/** 取第一个非空字符串（label 撞名 / 缺名时的回退链，不用 `||` 把空串误当缺省）。 */
function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}

/** 一个 ioKey 在某侧的条目（不存在给 `undefined`）。 */
function entryOf(io: WorkflowIOMap | null | undefined, ioKey: string) {
  return io?.[ioKey];
}

/** 比对单个模式下每个对外参数（契约口）的落点差异。
 *  条目集取两侧的并集：self 的契约顺序优先，target 独有的追加在后。 */
export function diffWiringForMode(
  self: ParamConfigSide,
  target: ParamConfigSide,
  mode: string | null,
): Array<ParamWiringDiff> {
  const selfEntries = buildParamEntries(self.io, { mode });
  const targetEntries = buildParamEntries(target.io, { mode });
  const selfResolved = resolveMapping(selfEntries, self.io, parseParamMapping(self.paramMap), mode);
  const targetResolved = resolveMapping(
    targetEntries,
    target.io,
    parseParamMapping(target.paramMap),
    mode,
  );

  const metaById = new Map<string, ParamEntry>();
  for (const entry of selfEntries) {
    metaById.set(entry.id, entry);
  }
  for (const entry of targetEntries) {
    if (!metaById.has(entry.id)) {
      metaById.set(entry.id, entry);
    }
  }

  const out: Array<ParamWiringDiff> = [];
  for (const [entryId, entry] of metaById) {
    const s = wiringState(selfResolved, entryId);
    const t = wiringState(targetResolved, entryId);
    out.push({
      cls: entry.cls,
      entryId,
      label: entry.label,
      self: s.state,
      selfIoKey: s.ioKey,
      target: t.state,
      targetIoKey: t.ioKey,
      kind: wiringKindOf(s.state, t.state, s.ioKey, t.ioKey),
    });
  }
  return out;
}

/** 比对单个模式下每个对外输入端口（ioKey）的必填 / 可见性 / 模式默认值差异。
 *  端口集取两侧 `direction === "input"` 的 ioKey 并集；只保留至少一项字段有差异的。 */
export function diffConfigForMode(
  self: ParamConfigSide,
  target: ParamConfigSide,
  mode: string | null,
): Array<ParamConfigDiff> {
  const keys: Array<string> = [];
  const seen = new Set<string>();
  for (const io of [self.io, target.io]) {
    for (const [ioKey, entry] of Object.entries(io ?? {})) {
      if (seen.has(ioKey) || entry.direction !== "input") {
        continue;
      }
      seen.add(ioKey);
      keys.push(ioKey);
    }
  }

  const out: Array<ParamConfigDiff> = [];
  for (const ioKey of keys) {
    const sEntry = entryOf(self.io, ioKey);
    const tEntry = entryOf(target.io, ioKey);
    const required: ConfigField<boolean> = {
      self: resolveEntryRequired(sEntry, mode) === true,
      target: resolveEntryRequired(tEntry, mode) === true,
      changed: false,
    };
    required.changed = required.self !== required.target;
    const visible: ConfigField<boolean> = {
      self: isVisibleInMode(sEntry, mode),
      target: isVisibleInMode(tEntry, mode),
      changed: false,
    };
    visible.changed = visible.self !== visible.target;
    const defaultValue: ConfigField<string> = {
      self: sEntry === undefined ? "" : defaultText(resolveEntryDefault(sEntry, mode)),
      target: tEntry === undefined ? "" : defaultText(resolveEntryDefault(tEntry, mode)),
      changed: false,
    };
    defaultValue.changed = defaultValue.self !== defaultValue.target;

    if (!required.changed && !visible.changed && !defaultValue.changed) {
      continue;
    }
    const base = sEntry ?? tEntry;
    const rawType = base?.type?.toUpperCase();
    out.push({
      ioKey,
      label: firstNonEmpty(base?.label?.trim(), base?.name, ioKey) ?? ioKey,
      pinType: rawType !== undefined && rawType !== "" ? rawType : "*",
      required,
      visible,
      defaultValue,
    });
  }
  return out;
}

/** 单个模式下、两侧对外参数配置的完整差异。 */
export function diffParamsForMode(
  self: ParamConfigSide,
  target: ParamConfigSide,
  mode: string | null,
): ParamModeDiff {
  const wiring = diffWiringForMode(self, target, mode);
  const config = diffConfigForMode(self, target, mode);
  return {
    mode,
    wiring,
    config,
    changedWiringCount: wiring.filter((item) => item.kind !== "same" && item.kind !== "none")
      .length,
    changedConfigCount: config.length,
  };
}

/** 对比页签的模式选择器候选：两侧 modes 的并集（self 优先），再补两侧
 *  `modeOverrides` 里出现过、但 modes 没列的模式码，最后兜底到 defaultMode / taskType。
 *  返回空数组 = 没有可比对的语境（界面据此提示「先配置模式」）。 */
export function collectCompareModes(self: ParamConfigSide, target: ParamConfigSide): Array<string> {
  const out: Array<string> = [];
  const seen = new Set<string>();
  const push = (code: string | null | undefined) => {
    if (code !== undefined && code !== null && code !== "" && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  };
  for (const code of self.modes ?? []) {
    push(code);
  }
  for (const code of target.modes ?? []) {
    push(code);
  }
  for (const io of [self.io, target.io]) {
    for (const entry of Object.values(io ?? {})) {
      for (const code of Object.keys(entry.modeOverrides ?? {})) {
        push(code);
      }
    }
  }
  push(self.defaultMode);
  push(target.defaultMode);
  return out;
}

/** 打开对比时默认停在哪一个模式：self 的 defaultMode 命中候选则用它，否则第一个候选。 */
export function pickDefaultCompareMode(
  self: ParamConfigSide,
  candidates: ReadonlyArray<string>,
): string | null {
  if (
    self.defaultMode !== undefined &&
    self.defaultMode !== null &&
    candidates.includes(self.defaultMode)
  ) {
    return self.defaultMode;
  }
  return candidates[0] ?? null;
}
