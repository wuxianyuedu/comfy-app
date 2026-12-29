/* ── 映射模型：存储形状 / 解析 / 默认连线判定（`workflow-param-mapping` 的拆分件）──
 *
 * 作者画的线存在 `paramMap.source.mode:<模式>` 下；本份装它的读写形状
 * （`ParamMapping` / `parseParamMapping` / `serializeParamMapping`）、解析
 * （`resolveMapping` / `manualTargetFor`），以及画布上「恢复默认」要用的
 * `isDefaultMapping` / `hasManualWiring` / `clearModeWiring` 与 handle ↔ ioKey 换算。
 */

import { isPlainRecord } from "~/lib/is-record";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ParamEntry } from "./workflow-param-classes";
import { manualTargetForEntryRaw } from "./workflow-param-mapping-entries";

/** `source` 命名空间里按模式存放手工线时的键前缀（`mode:T2I`）。 */
export const MODE_KEY_PREFIX = "mode:";

/** 逐模式映射：模式码 → (对外参数 id → 目标 ioKey)。空对象 = 各模式用同一张图。 */
export type ParamMappingByMode = Record<string, Record<string, string | null>>;

export type ParamMapping = {
  /** 作者画的线，按模式分开（`{ [mode]: { [entryId]: ioKey | null } }`）。 */
  manualByMode?: ParamMappingByMode;
};

/** 解析某一模式下生效的「对外参数 id → 目标 ioKey」表。
 *
 *  **判据只有一条：作者在这个模式里画的线**（`manualByMode[mode]`）。没有线
 *  的口子**不出现在结果里** —— 调用方按「取不到 = 未配置」如实呈现，绝不替作者
 *  猜一个落点（见文件头：猜错了用户看不出来）。
 *
 *  `manualByMode` 的形状是 `{ [mode]: { [entryId]: ioKey | null } }` —— 按
 *  **模式**归拢，与落库的 `source.mode:<模式>` 一一对应；查一次即得该模式下
 *  所有被作者改过的线。显式 `null`（作者断开）**保留在结果里**（值就是 `null`），
 *  它与「没连过」在语义上不同：前者是「这条口故意不接」，后者是「还没配」。
 *  `io` 只用于**校验落点仍然存在**（端口被改名 / 移除后，一条指向不存在端口的
 *  线会让运行期静默落不到值 —— 这种线按未配置处理，与画布上画不出线一致）。 */
export function resolveMapping(
  entries: ReadonlyArray<ParamEntry>,
  io: WorkflowIOMap | null | undefined,
  mapping: ParamMapping | null | undefined,
  mode?: string | null,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  /* 只读一份（本函数不再给任何旧键补位，没有要写回的东西）。 */
  const manual: Record<string, string | null> =
    (mode !== null && mode !== undefined && mode !== ""
      ? mapping?.manualByMode?.[mode]
      : undefined) ?? {};
  for (const entry of entries) {
    const hit = manualTargetForEntryRaw(manual, entry);
    if (!hit.found) {
      continue;
    }
    if (hit.target !== null && io && !io[hit.target]) {
      continue;
    }
    out[entry.id] = hit.target;
  }
  return out;
}

/** 某个对外参数在指定模式下作者画的线；没有则返回 `undefined`。
 *  `null` 表示作者显式断开，必须与「没有手工线」区分开。
 *  没有模式时一律返回 `undefined` —— 不存在脱离模式的手工线（见文件头注释）。 */
export function manualTargetFor(
  mapping: ParamMapping | null | undefined,
  entryId: string,
  mode?: string | null,
): string | null | undefined {
  if (mode === null || mode === undefined || mode === "") {
    return undefined;
  }
  const byEntry = mapping?.manualByMode?.[mode];
  if (byEntry && Object.hasOwn(byEntry, entryId)) {
    return byEntry[entryId] ?? null;
  }
  return undefined;
}

/** 拆分前「尺寸」在映射表里的**单键**（落点形态靠端口名推）。
 *
 *  现在形态由子口身份声明（`SIZE_SUB_IDS`：`size-width` / `size-aspect`…），
 *  这个键不再有任何写入入口（`entry.id` 只会是子口 id）—— `parseParamMapping`
 *  读到即丢，下一次落库它就从 `paramMap` 里消失，不必等一次手工迁移。 */
const LEGACY_SIZE_ENTRY_ID = "size";

/** 从持久化的 `paramMap` 反序列化映射。
 *
 *  只认 `source.mode:<模式> = { <entryId>: ioKey | null }` 这一种形状（与
 *  serializeParamMapping 一一对应）。没有 `mode:` 前缀的键（通用手工线的历史
 *  形状，如 `source.<entryId>`）一律**丢弃**：那些无模式的线在新模型里没有
 *  生效语境，留着只会让「这条线哪个模式用」无从判定。
 *
 *  拆分前落库的单键 `size` 线同样丢弃（见 `LEGACY_SIZE_ENTRY_ID`）：形态现在
 *  只由子口身份声明，那个键谁都读不到，留着只会在库里原样往返。
 *
 *  畸形数据（数字 / 数组 / 非对象模式表）同样丢弃——画布容不下脏数据。 */
export function parseParamMapping(paramMap: unknown): ParamMapping {
  const manualByMode: Record<string, Record<string, string | null>> = {};
  const out: ParamMapping = { manualByMode };
  if (!isPlainRecord(paramMap)) {
    return out;
  }
  const sourceRaw = paramMap["source"];
  if (!isPlainRecord(sourceRaw)) {
    return out;
  }
  for (const [key, value] of Object.entries(sourceRaw)) {
    if (!key.startsWith(MODE_KEY_PREFIX)) {
      continue;
    }
    const mode = key.slice(MODE_KEY_PREFIX.length);
    if (mode === "") {
      continue;
    }
    if (!isPlainRecord(value)) {
      continue;
    }
    const byEntry: Record<string, string | null> = {};
    for (const [entryId, target] of Object.entries(value)) {
      /* 存量清理：那个键没有任何入口能再写出来，读到即丢（下面 `byEntry` 里没它，
       *  序列化自然也不会把它写回去）。 */
      if (entryId === LEGACY_SIZE_ENTRY_ID) {
        continue;
      }
      if (typeof target === "string") {
        byEntry[entryId] = target;
      }
      /* 显式的 null = 作者把这条线断开了，属于合法状态。 */
      else if (target === null) {
        byEntry[entryId] = null;
      }
    }
    if (Object.keys(byEntry).length > 0) {
      manualByMode[mode] = byEntry;
    }
  }
  return out;
}

/** 把映射序列化回 `paramMap` 可落库的形状。
 *
 *  按模式归拢写 `source.mode:<模式> = { <entryId>: ioKey | null }`；`null`
 *  表示该模式下作者显式断开，必须一起落库 —— 不落的话刷新后它就成了「还没连过」。
 *  `source` 之外的键原样保留（paramMap 里还有 positiveNode 等其它命名空间）。 */
export function serializeParamMapping(
  mapping: ParamMapping,
  paramMap: Record<string, unknown>,
): Record<string, unknown> {
  const source: Record<string, unknown> = {};
  /* 两处 `??` 是对 `paramMap` JSON 列的防御：类型上 `manualByMode` 必有，
   * 但旧版本落库的那一列可能缺这一层，读侧按「缺就给空」兜底。 */
  for (const [mode, byEntry] of Object.entries(mapping.manualByMode ?? {})) {
    const targets: Record<string, string | null> = {};
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
    for (const [id, target] of Object.entries(byEntry ?? {})) {
      /* 同上：旧 `paramMap` 里可能存着数字 / 对象（类型只写了 string | null），
       * 认不出的形状一律跳过，不把脏值原样回传出去。 */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 旧 paramMap 可能存别的类型
      if (typeof target !== "string" && target !== null) {
        continue;
      }
      targets[id] = target;
    }
    if (Object.keys(targets).length > 0) {
      source[`${MODE_KEY_PREFIX}${mode}`] = targets;
    }
  }
  return { ...paramMap, source };
}

/* ── 默认连线状态的判定（画布上的「恢复默认」与默认线） ── */

/** 某个对外参数在指定模式下**是否还是默认连线状态**（作者没画过线）。
 *
 *  用于画布节点上的「恢复默认」：只该在作者改过线时可用，否则按钮点了没变化。 */
export function isDefaultMapping(
  mapping: ParamMapping | null | undefined,
  entryId: string,
  mode?: string | null,
): boolean {
  return manualTargetFor(mapping, entryId, mode) === undefined;
}

/** 该模式下是否有任何对外参数被作者改过线（画布级的「恢复默认」开关依据）。 */
export function hasManualWiring(
  mapping: ParamMapping | null | undefined,
  mode?: string | null,
): boolean {
  if (mode === null || mode === undefined || mode === "") {
    return false;
  }
  return Object.keys(mapping?.manualByMode?.[mode] ?? {}).length > 0;
}

/** 清掉指定模式下作者画的全部线，其余模式原样保留。
 *  落库后 `source.mode:<模式>` 整条消失，该模式的每个对外参数回到默认连线状态。 */
export function clearModeWiring(
  mapping: ParamMapping | null | undefined,
  mode?: string | null,
): ParamMapping {
  const manualByMode = { ...mapping?.manualByMode };
  if (mode !== null && mode !== undefined && mode !== "") {
    /* 删一个**计算出来的**键：`delete obj[key]` 被 `no-dynamic-delete` 拦，
     * 规则文档给的替代形态是 `Reflect.deleteProperty`（语义逐字等价）。 */
    Reflect.deleteProperty(manualByMode, mode);
  }
  return { manualByMode };
}

/** 映射落点（`resolved` 的值，= ioKey）→ 画布渲染侧那条端口的 **React Flow
 *  handle id**。
 *
 *  ⚠️ 现状：画布渲染侧**直接用 ioKey 当 handle id**（见 WidgetInputRow 的
 *  `handleId`）。`pin 名` 这个旧口径在「两个节点
 *  有同名 pin」时会让边接到同名 handle 的第一处 —— 表现就是「线连到了别的节点
 *  上」。库内卡片圆点（`paramOutputPorts` 的 `handleId`）同样取 ioKey（尺寸卡取
 *  子口 id），两处同键空间、不再需要换算函数。
 *
 *  两个键空间必须分清（ISSUE #374）：
 *   · ioKey（`<nodeId>::<kind>::<name>`）是 workflowIO 的字典键，运行期
 *     `io[target]` 回查靠它，落库的 `paramMap.source.mode:<模式>` 也存它；
 *   · handle id 是节点卡片上 `<Handle id=…>` 的 DOM id，画布渲染统一取
 *     **pin 名**（= `WorkflowIOEntry.name`）。
 *  谁拿错一方都查不到：React Flow 在 `handleBounds` 里找不到边引用的 id 时，
 *  会丢弃整条边并逐条打 error#008（用户看到的是「线画不出来」）；拿端口名去
 *  查条目表则必然落空，表现为手势被静默拒绝。
 *
 *  `ioKey` 末尾的 `name` 段不保证可切分（pin 名本身可能含 `::`），所以一律
 *  经 `io` 反查 `entry.name`，而不是对字符串做 split。查不到（条目已被移除 /
 *  io 未就绪）时返回 null，调用方据此不画线。 */
export function handleIdForIoKey(
  io: WorkflowIOMap | null | undefined,
  ioKey: string | null | undefined,
): string | null {
  if (ioKey === null || ioKey === undefined || ioKey === "") {
    return null;
  }
  const name = io?.[ioKey]?.name;
  return typeof name === "string" && name.length > 0 ? name : null;
}

/** `handleIdForIoKey` 的逆：某个节点上的 **handle id（pin 名）** → ioKey。
 *
 *  画布手势拿到的 `connection.targetHandle` 是渲染侧的 pin 名，而落库与运行期
 *  都用 ioKey，写入前必须翻回来（ISSUE #374）。同名端口取**第一个**命中的
 *  ioKey（`buildParamEntries` 已按 nodeId 聚类，同节点同名 pin 属于异常数据，
 *  任取其一都可稳定复现）。 */
export function ioKeyForHandle(
  io: WorkflowIOMap | null | undefined,
  nodeId: string,
  handleId: string | null | undefined,
): string | null {
  if (!nodeId || handleId === null || handleId === undefined || handleId === "") {
    return null;
  }
  for (const [ioKey, entry] of Object.entries(io ?? {})) {
    if (entry.nodeId === nodeId && entry.name === handleId) {
      return ioKey;
    }
  }
  return null;
}

/** 目标端口 → 源节点 id 的覆盖表（落库到 paramMap.source）。
 *  消费方（后端 buildCustomWorkflow）据此把「该端口的实参来自哪个对外参数」
 *  解析出来，从而不覆盖工作流图上原有的连线。null 表示作者显式断开了这条线。 */
export function buildSourceOverrides(
  entries: ReadonlyArray<ParamEntry>,
  io: WorkflowIOMap | null | undefined,
  mapping: ParamMapping | null | undefined,
  mode?: string | null,
): Record<string, string | null> {
  const resolved = resolveMapping(entries, io, mapping, mode);
  const out: Record<string, string | null> = {};
  for (const entry of entries) {
    if (!Object.hasOwn(resolved, entry.id)) {
      continue;
    }
    out[entry.id] = resolved[entry.id] ?? null;
  }
  return out;
}
