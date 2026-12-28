/* ── 「对外参数 → 节点参数」的条目构建（`workflow-param-mapping` 的拆分件）──
 *
 * 从服务端富化的 `workflowIO` + 模式契约构建条目清单，并把历史键（老版本的
 * entryId）读回成现行条目。纯派生：只读入参，不碰 IO。
 */

import {
  exposedClassOf,
  exposedParamDisplayLabel,
  exposedParamsForMode,
} from "~/lib/workflow/workflow-exposed-params";
import type { WorkflowIOEntry, WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ParamClass, ParamEntry, PinFamily } from "./workflow-param-classes";
import {
  CLASS_FAMILY,
  SIZE_SUB_IDS,
  candidateClasses,
  nodeIdOfIoKey,
  pinFamily,
  sizeSubLabel,
} from "./workflow-param-classes";

/** 分类键的运行时判据（契约 / 持久化来的字符串可能是历史遗留的未知值）。 */
function isParamClass(value: string): value is ParamClass {
  return Object.hasOwn(CLASS_FAMILY, value);
}

/* 注：一条映射线**一定**来自作者画的线 —— 落点本身不可能凭空产生（见
 *  `resolveMapping`：没有线就没有落点）；也没有「组合控件摊开成多条线」这回事
 *  （每个条目只画它连上的那一条）。
 *
 *  库内卡片圆点的 handle id 与落点**同键空间**（都是 ioKey，只有尺寸卡取子口
 *  id），因此两端不需要任何换算函数 —— 这也是原先那个「按端口名换算」的口径
 *  被删掉的原因：同名 pin（两个节点各有一行 `text`）会在同一节点里撞出重复
 *  handle id。 */

/** 把 IO 条目聚合成**统一对外参数**条目（顺序 = 契约顺序，与工作流无关）。
 *
 *  此前这里是「按节点 + 分类」聚类 —— 结果是一份**跟着工作流走**的清单：同一个
 *  「提示词」在不同工作流里叫 `text` / `positive_prompt` / `value_1`，卡片列表于是
 *  变成工作流内部参数名的大杂烩（`value` / `value_2` / `resolution_preset`…）。
 *  现在条目来自契约表（`exposedParamsForMode`）：对外有哪些参数只跟模式有关，
 *  工作流只决定「每个统一参数落到哪一行端口」。
 *
 *  · `mode` 给出时按契约过滤：契约里没有的口子（步数 / CFG / 采样器…）一律不出现；
 *  · **契约口一律常驻**：契约列了哪些对外参数就返回哪些，工作流能不能承接是
 *    **落点**问题（`pins` 为空 ⇒ 如实显示成「未配置」），不是「这一口存不存在」
 *    的问题。这里不判断工作流的能力；
 *  · 不传 `mode` 时保持旧的「按节点 + 分类」聚类（供没有模式语境的调用方使用）。
 */
export function buildParamEntries(
  io: WorkflowIOMap | null | undefined,
  options?: {
    /** **该模式生效的契约口清单**（`modeContractEntries(mode, storedContracts)`
     *  的 id）。不传 = 按内置默认（`exposedParamsForMode`）。
     *
     *  必须传的情形：模式契约被用户改过（契约编辑器里标「已改」）。内置默认只是
     *  「没改过时」的回落 —— 拿它当口径会让画布多列出契约里没有的口（用户报的
     *  「画布上有时长，模式契约里没有」），也会漏掉用户在契约里**新增**的口。 */
    contractIds?: ReadonlyArray<string> | undefined;
    mode?: string | null;
  },
): Array<ParamEntry> {
  /* 只有一条构造路径：契约（按模式 / 按该模式生效的契约清单）。没有模式语境时退
   * 到最保守的一套（提示词 + 尺寸）。旧版「按节点 + 端口名分类聚类」那条路已删除
   * —— 对外有哪些参数只由契约决定，工作流里的内部参数（步数 / CFG…）不再是
   * 「对外参数」。 */
  return buildContractEntries(io, options?.mode ?? null, options?.contractIds);
}

/** 契约驱动的条目构造（有模式语境时的唯一路径）。 */
function buildContractEntries(
  io: WorkflowIOMap | null | undefined,
  mode: string | null,
  contractIds?: ReadonlyArray<string>,
): Array<ParamEntry> {
  const pinsByClass = classifyPins(io);

  /* 口子的来源：调用方给的**生效契约**优先；没给才回落内置默认。两边都只提供
   * 「有哪些口、按什么顺序」，落点仍由映射表决定。 */
  const defs: Array<{ cls: ParamClass | null; id: string }> = contractIds
    ? contractIds.map((id) => ({ id, cls: exposedClassOf(id) }))
    : exposedParamsForMode(mode).map((def) => ({ id: def.id, cls: def.cls }));

  const out: Array<ParamEntry> = [];
  for (const def of defs) {
    /* 认不出的 id（历史脏数据 / 别的键空间）不列：映射层没有它的分类，也就没有
     *  任何可落点的候选，列出来只会是一张永远「未配置」的卡。 */
    if (!def.cls) {
      continue;
    }
    /* 「尺寸」在映射层摊成四个子口（`SIZE_SUB_IDS`）：形态由作者连到哪个子口
     * 声明，不再从端口名里猜。对外契约仍是那一个「尺寸」口 —— 工坊送来的
     * `values.size` 由运行期按子口身份派成各自认的形状（见 sizeValueForPin）。 */
    const ids: ReadonlyArray<string> = def.cls === "size" ? SIZE_SUB_IDS : [def.id];
    for (const id of ids) {
      if (out.some((entry) => entry.id === id)) {
        continue;
      }
      const cls = def.cls === "size" ? id : def.cls;
      if (!isParamClass(cls)) {
        continue;
      }
      const pins = pinsByClass.get(cls) ?? [];
      out.push({
        id,
        /* 落点由映射表决定，`nodeId` 不带宿主节点（分组展示不需要它）。 */
        nodeId: "",
        /* 卡片挂载 / 连线需要宿主节点 id：取候选端口所属的节点（首个候选）。
         * 契约条目跨节点的情况不存在（一个口子落到一个节点的某一行），首个候选
         * 即最近可用近似。 */
        hostNodeId: nodeIdOfIoKey(pins[0]?.ioKey ?? ""),
        nodeTitle: "",
        cls,
        label: def.cls === "size" ? sizeSubLabel(cls) : exposedParamDisplayLabel(def.id),
        pins,
      });
    }
  }
  return out;
}

/** 工作流里**可对外落点**的输入口，按分类归拢（同一分类可命中多个端口）。
 *
 *  这是「这个工作流能承接什么」的**唯一**判定处，只回答一个事实问题：某个
 *  对外参数现在能落到哪几行上。它不参与「对外有哪些参数」的决策 —— 那是契约表
 *  的事（`exposedParamsForMode`），判据里不含任何推导。 */
function classifyPins(io: WorkflowIOMap | null | undefined): Map<ParamClass, ParamEntry["pins"]> {
  /** 三份**按类型**收的候选池：一族一份，族内所有对外参数共享。
   *
   *  形态 / 正负 / 首尾都由作者连线声明，所以每个口都摆出它那一族的全部候选，
   *  作者连哪一行、那一行就是它的落点。按名字筛候选等于替作者认定「这个口是
   *  宽度 / 这个口是正向」——那正是要消掉的那层猜测。 */
  const pools: Record<PinFamily, ParamEntry["pins"]> = {
    text: [],
    image: [],
    number: [],
  };
  for (const [ioKey, raw] of Object.entries(io ?? {})) {
    /* SAFETY: 类型断言已复核 */
    const entry = raw as WorkflowIOEntry | undefined;
    // 显式空值守卫：`pinFamily(entry)` 的契约本就要求 entry 非 undefined 才
    // 可能返回真 family，但编译器看不到——原实现里 push 的三行 `entry!.xxx`
    // 是把这一契约「用两次」（判据 + 断言）；改成同行守卫后判据与窄化同源。
    if (!entry) {
      continue;
    }
    const family = pinFamily(entry);
    if (!family) {
      continue;
    }
    pools[family].push({
      ioKey,
      name: entry.name,
      type: entry.type ?? "*",
      defaultValue: entry.defaultValue,
    });
  }
  const pinsByClass = new Map<ParamClass, ParamEntry["pins"]>();
  for (const klass of Object.keys(CLASS_FAMILY)) {
    if (!isParamClass(klass)) {
      continue;
    }
    /* 聚合值 `size` 不单独摆候选：契约层把它摊成六个子口。 */
    if (klass === "size") {
      continue;
    }
    const family = CLASS_FAMILY[klass];
    if (!family || pools[family].length === 0) {
      continue;
    }
    pinsByClass.set(klass, [...pools[family]]);
  }
  return pinsByClass;
}

/* ── 历史键的兼容读取 ──
 *
 * 统一参数表的键曾经是 `<节点 id>|<分类>`（`5|size-width`）——那是「按工作流
 * 聚类」时代的产物。现在键变成契约口子（`size` / `prompt`…），作者当年连过的
 * 线若只按新键去查会落空，表现就是「改了落点没生效」（不报错，静默显示成「未配置」）。
 * 因此解析映射时把旧键一并当作候选：只读、不写，落库一律用新键。 */
function legacyEntryIds(entry: ParamEntry): Array<string> {
  const nodeIds = new Set<string>();
  if (entry.nodeId) {
    nodeIds.add(entry.nodeId);
  }
  for (const pin of entry.pins) {
    const raw = pin.ioKey.split("::")[0];
    if (raw !== undefined && raw !== "") {
      nodeIds.add(raw);
    }
  }
  const classes = candidateClasses(entry.cls);
  const out: Array<string> = [];
  for (const nodeId of nodeIds) {
    for (const klass of classes) {
      out.push(`${nodeId}|${klass}`);
    }
  }
  return out;
}

/** 某个条目在当前模式下的手工线（新键优先，其次历史键）。 */
export function manualTargetForEntryRaw(
  manual: Record<string, string | null> | undefined,
  entry: ParamEntry,
): { found: boolean; target: string | null } {
  if (!manual) {
    return { found: false, target: null };
  }
  if (Object.hasOwn(manual, entry.id)) {
    return { found: true, target: manual[entry.id] ?? null };
  }
  for (const legacy of legacyEntryIds(entry)) {
    if (Object.hasOwn(manual, legacy)) {
      return { found: true, target: manual[legacy] ?? null };
    }
  }
  return { found: false, target: null };
}
