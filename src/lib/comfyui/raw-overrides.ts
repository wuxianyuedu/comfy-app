/**
 * `raw-overrides.ts` — 两种载荷的 canvas 覆盖注入（纯函数）
 * ===========================================================================
 *
 * 「把 canvas `workflowInputs` 注入执行载荷」的纯逻辑模块：不依赖数据库 /
 * 网络，可独立单测。
 *
 * 供 executor-cli 的 comfy-cli 提交路径在写临时工作流文件前调用，把前端下发的
 * `(nodeId, name, value)` 覆盖项写进载荷。**两种格式走同一套语义**，只是落点
 * 不同（这是「api 也要注入画布覆盖」的落地处）：
 *   - RAW UI-format → {@link applyRawOverrides}：值躺在 `widgets_values` 下标里，
 *     要按控件名反查到下标（并跳过 seed 的 `control_after_generate` 哨兵槽）；
 *   - API 图        → {@link applyApiOverrides}：`inputs` 是命名 map，按名字直接写。
 *
 * raw 侧的子图（subgraph）wrapper 覆盖项会额外同步到内层节点：wrapper 只是把
 * 内层控件「提升」出来的宿主，真正参与 UI→API 转换的是内层节点的
 * `widgets_values`（comfy-cli 展开子图后读的是内层值），只改 wrapper 不改内层
 * 会让覆盖在转换阶段被内层默认值覆盖回去。
 *
 * 本份是入口：形状契约 / 节点定位 / 子图同步三块按职责拆在
 * `raw-overrides-shapes` · `raw-overrides-node` · `raw-overrides-subgraph`
 * 三份里（文件长度硬闸），这里只留两个 `apply*` 出口，面与拆之前一字不差。
 *
 * @module comfyui/raw-overrides — 两种载荷的 canvas 覆盖注入（纯函数）
 */

import { asRecord, isPlainRecord } from "~/lib/is-record";

import { cloneJsonGraph } from "./clone-json-graph";
import type { JsonRecord, RawWorkflowOverride } from "./raw-overrides-shapes";
import {
  hasSeedControlSlot,
  resolveRawNode,
  seedWidgetName,
  seedWidgetSlot,
  widgetSlot,
} from "./raw-overrides-node";
import {
  applySubgraphInteriorOverrides,
  neutralizePromotedHostDrift,
} from "./raw-overrides-subgraph";
import { randomSeed } from "./random-seed";

/* 面（拆之前的一切出口）原样转出，调用点零改动。 */
export type {
  JsonRecord,
  RawUiNode,
  RawUiNodeInput,
  RawWorkflowOverride,
} from "./raw-overrides-shapes";
export type { RawNodeSlotView } from "./raw-overrides-node";
export { rawGraphWidgetValue, rawUiNodeType, widgetSlot } from "./raw-overrides-node";

/** 数值入参不要被字符串覆盖：已有值是数字、新值是可解析的数字串 → 取数字。
 *
 *  ComfyUI 对数值型入参收到字符串会拒单（或按 0 处理），而动态表单的值一路都是
 *  字符串。raw / API 两侧的覆盖注入必须同口径，因此抽到这里只定义一次。 */
export function coerceApiInputValue(current: unknown, value: unknown): unknown {
  if (typeof current === "number" && typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed !== "" && !Number.isNaN(Number(trimmed))) {
      return Number(trimmed);
    }
  }
  return value;
}

/** API 格式图里 seed 类入参的名字（与 raw 侧的 SEED_WIDGET_NAMES 同口径）。 */
const SEED_INPUT_NAMES = ["seed", "noise_seed"];
/** 前端专有的随机化控件名（不是 ComfyUI 的入参）。 */
const CONTROL_AFTER_GENERATE = "control_after_generate";
/** 尽力把画布的 `workflowInputs` 注入到 **API 格式** 的图里。
 *
 *  与 {@link applyRawOverrides} 同一套语义（`(nodeId, name, value)` 覆盖项、
 *  数值收窄、`control_after_generate=randomize` 兜底铸新种子），差别只在落点：
 *  API 图的 `inputs` 是命名 map，按名字直接写即可，没有下标可错位。
 *
 *  `control_after_generate` **不入载荷**：它是 ComfyUI 前端的控件概念，后端
 *  `/prompt` 不认（前端在序列化 prompt 时把它解析成具体 seed）。所以这里先把它
 *  从入参里摘掉，再按模式处理 seed —— `randomize` 铸一个新种子写给 seed 入参
 *  （与 raw 路径在「没有哨兵槽」时的做法一致），其余模式保持 seed 原值。
 *
 *  图本身不变（不修改入参对象），返回一份深拷贝。 */
function applyControlAfterGenerate(inputs: JsonRecord, value: unknown): void {
  Reflect.deleteProperty(inputs, CONTROL_AFTER_GENERATE);
  if (value !== "randomize") {
    return;
  }
  const seedKey = SEED_INPUT_NAMES.find((name) => name in inputs);
  if (seedKey !== undefined) {
    inputs[seedKey] = randomSeed();
  }
}

function resolveApiNodeInputs(out: JsonRecord, nodeId: string): JsonRecord | undefined {
  const nodeRaw = out[nodeId];
  if (!isPlainRecord(nodeRaw)) {
    return undefined;
  }
  const inputsRaw = nodeRaw["inputs"];
  return isPlainRecord(inputsRaw) ? inputsRaw : undefined;
}

function applyApiOverride(out: JsonRecord, ov: RawWorkflowOverride): void {
  if (!ov.nodeId || ov.value === undefined) {
    return;
  }
  const inputs = resolveApiNodeInputs(out, ov.nodeId);
  if (!inputs) {
    return;
  }
  if (ov.name === CONTROL_AFTER_GENERATE) {
    applyControlAfterGenerate(inputs, ov.value);
    return;
  }
  inputs[ov.name] = coerceApiInputValue(inputs[ov.name], ov.value);
}

export function applyApiOverrides(
  graph: unknown,
  overrides?: Array<RawWorkflowOverride>,
): JsonRecord {
  if (graph === null || graph === undefined || typeof graph !== "object" || Array.isArray(graph)) {
    return {};
  }
  const parsed = cloneJsonGraph(graph);
  const out = asRecord(parsed) ?? {};
  if (overrides === undefined || overrides.length === 0) {
    return out;
  }

  for (const ov of overrides) {
    applyApiOverride(out, ov);
  }
  return out;
}
/** 尽力把画布的 `workflowInputs` 注入到原始 UI JSON 里。 */
export function applyRawOverrides(
  rawJson: unknown,
  overrides?: Array<RawWorkflowOverride>,
): JsonRecord {
  const parsed = cloneJsonGraph(rawJson);
  const raw = asRecord(parsed) ?? {};
  /* **没有**覆盖项也要走漂移抵消：comfy-cli 的提升控件回写错位与「这次有没有
   * 画布覆盖」无关 —— 它错的是宿主自己的值（本次现场 17 处全在我们一次都没碰过
   * 的引脚上）。因此这一步先于「有没有覆盖」的判断。 */
  if (overrides === undefined || overrides.length === 0) {
    neutralizePromotedHostDrift(raw);
    return raw;
  }
  /* 已落到节点上的覆盖项，循环结束后统一同步子图内层（见文件末尾）。 */
  const pendingByNode = new Map<string, Array<{ name: string; value: unknown }>>();
  for (const ov of overrides) {
    if (!ov.nodeId || ov.value === undefined) {
      continue;
    }
    const node = resolveRawNode(raw, ov.nodeId);
    if (!node) {
      continue;
    }
    /* 原始 UI 格式里 seed 的 "control after generate" **不是**具名控件 ——
     * 它被序列化成 seed 控件紧挨着的下一个 widgets_values 槽。
     * 所以这里解析出 seed 控件槽，目标就是槽 +1。
     *（API 格式的图则带一个真正的 `control_after_generate` 输入，由按名分支处理。） */
    if (ov.name === "control_after_generate") {
      const seedSlot = seedWidgetSlot(node);
      if (seedSlot < 0) {
        continue;
      }
      if (!Array.isArray(node.widgets_values)) {
        node.widgets_values = [];
      }
      /* 只有当该节点确实在 seed 之后保留了 `control_after_generate` 哨兵槽时，
       * 才写 seed 的控制模式。只暴露内部 seed、却不暴露其随机化能力的子图 wrapper
       *（子图没有对应输入引脚时 ComfyUI 会把它隔离）没有这个槽 ——
       * 否则 `seedSlot + 1` 会覆盖后面那个真控件（例如扩散模型名）。 */
      if (hasSeedControlSlot(node)) {
        node.widgets_values[seedSlot + 1] = ov.value;
      } else if (ov.value === "randomize") {
        /* 没有哨兵槽（被暴露的子图 seed 没有随机化引脚，或该节点的随机化已被隔离）
         * 意味着 ComfyUI 会把 seed 固定住 —— 用户请求的随机化模式会落空。
         * 这里兜底造一个新的随机 seed，让被暴露的 seed 每次运行仍有变化。 */
        const minted = randomSeed();
        node.widgets_values[seedSlot] = minted;
        // 同步写进内层节点：comfy-cli 展开子图后真正被采样器读到的是内层
        // widgets_values，只改 wrapper 的话这次随机种子同样会被内层默认值盖掉。
        pendingByNode.set(ov.nodeId, [
          ...(pendingByNode.get(ov.nodeId) ?? []),
          { name: seedWidgetName(node) ?? "seed", value: minted },
        ]);
      }
      continue;
    }

    const slot = widgetSlot(node, ov.name);
    if (slot < 0) {
      continue;
    }
    if (!Array.isArray(node.widgets_values)) {
      node.widgets_values = [];
    }
    node.widgets_values[slot] = ov.value;
    pendingByNode.set(ov.nodeId, [
      ...(pendingByNode.get(ov.nodeId) ?? []),
      { name: ov.name, value: ov.value },
    ]);
  }

  /* 子图 wrapper：把覆盖同步到内层节点。wrapper 存的是宿主值，而 comfy-cli
   * 展开子图后读的是内层节点的 widgets_values —— 只改 wrapper，在
   * 「转换器不回写宿主值」的 comfy-cli 版本上覆盖会被内层默认值整段盖掉
   * （提示词/种子等入参全部失效，每次都跑工作流里存的那张图）。 */
  for (const [nodeId, entries] of pendingByNode) {
    const node = resolveRawNode(raw, nodeId);
    if (!node) {
      continue;
    }
    applySubgraphInteriorOverrides(raw, node, entries);
  }
  /* 最后一步：抵消 comfy-cli 提升控件回写的槽位漂移（见该函数注释）。必须在覆盖
   * 与内层同步**之后** —— 那时宿主上的值（含本次覆盖）已全部折进内层，清空宿主
   * 数组不会丢东西。 */
  neutralizePromotedHostDrift(raw);
  return raw;
}
