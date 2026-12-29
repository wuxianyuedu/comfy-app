// #6444 拆件：工作流 IO 的**模式过滤与默认值 / 必填**（模式可见性 / 输出目标 / 默认值 /
// 对账 / 入参载荷 / 必填缺失）。依赖控件推断层与拆分层，方向单一。

import { upperToken } from "~/lib/upper-token";
import { runtimeNodeId } from "~/lib/workflow/workflow-param-mapping";
import {
  isVisibleInMode,
  resolveEntryDefault,
  resolveEntryRequired,
  type WorkflowIOMap,
  type WorkflowIOModeOverride,
} from "~/lib/workflow/workflow-io-types";

import { IMAGE_TYPES, VIDEO_TYPES, numericBounds } from "./workflow-io-controls-infer";
import { splitWorkflowIO } from "./workflow-io-split";

export function cliOutputNodeId(entry: { hostNodeId?: string; nodeId: string }): string {
  return entry.hostNodeId ? `${entry.hostNodeId}:${entry.nodeId}` : entry.nodeId;
}

/** 按当前模式过滤掉 `modeOverrides[mode].visible === false` 的行；未开启模式时原样返回，既有调用方行为不变。刻意只在「展示层」过滤：`defaultInputValues` 依旧给被隐藏的参数播种模式默认值，提交的 payload 不会因某参数在当前模式不可见就缺字段 —— 隐藏只是不打扰用户，不代表值不用下发。
 */
export function filterVisibleInMode<
  T extends { modeOverrides?: Record<string, WorkflowIOModeOverride> | undefined },
>(entries: Array<T>, mode?: string | null): Array<T> {
  if (mode === undefined || mode === null || mode === "") {
    return entries;
  }
  return entries.filter((entry) => isVisibleInMode(entry, mode));
}

/**
 * 这个工作流的结果该接到画布上哪种下游节点？
 * 判据优先看暴露出来的 OUTPUT pin（用户自己的勾选），
 * 再回落工作流声明的 taskType，最后回落图像节点。
 */
export function outputTargetKind(
  io: WorkflowIOMap | undefined | null,
  taskType?: string | null,
): "image" | "video" {
  const { outputs } = splitWorkflowIO(io);
  for (const output of outputs) {
    const type = upperToken(output.type);
    if (VIDEO_TYPES.has(type)) {
      return "video";
    }
  }
  for (const output of outputs) {
    if (IMAGE_TYPES.has(upperToken(output.type))) {
      return "image";
    }
  }
  const tt = (taskType ?? "").toLowerCase();
  if (tt.includes("video") || tt === "t2v" || tt === "i2v" || tt === "flfvideo") {
    return "video";
  }
  return "image";
}

/** 用富化出来的 `defaultValue` 播种一份值映射。多模式：传入 `mode` 时走两级回退「模式默认值 → 通用默认值」（`resolveEntryDefault`）；这里**不过滤**被隐藏的参数 —— 它们同样要拿到模式默认值，否则 payload 缺字段（隐藏只影响展示层 `filterVisibleInMode`）。
 */
export function defaultInputValues(
  io: WorkflowIOMap | undefined | null,
  mode?: string | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const { inputs } = splitWorkflowIO(io);
  for (const entry of inputs) {
    if (entry.control === "link") {
      continue;
    }
    /* ── 图片口**不播种图内默认值** ────────────────────────────────────
     *  图片口的默认值是服务器上的一个**文件名**（常见是 `image` 这类占位名，取自 LoadImage 的 widgets_values[0]），既不保证存在、也不是用户选过的图 —— 播种会让表单一打开就写着「已选：image」（实测反馈）。
     *  播种**空值**而不是不写这个键：键必须在，否则 `mergeRefreshedDefaults` 会把用户上传过的值当成「被摘掉的 pin」删掉（IO 每次刷新都走那条合并）；空值不下发（`toWorkflowInputsPayload` 跳过 `""`），运行期仍由 ComfyUI 按图内默认值兜底，语义不变、只是不再冒充「已选」。 */
    if (entry.control === "image") {
      out[entry.ioKey] = "";
      continue;
    }
    /* 有模式语境时按模式覆盖层取（`modeOverrides[mode].defaultValue` 压过图内默认值）；
     *  没有模式时就是图内读出的 `defaultValue`。 */
    const resolved = resolveEntryDefault(entry, mode);
    if (resolved !== undefined) {
      out[entry.ioKey] = resolved;
    } else if (entry.control === "switch") {
      out[entry.ioKey] = false;
    } else if (entry.control === "int" || entry.control === "float") {
      /* 推断出来的数值控件（条目没有声明类型）**不许**造默认值：离线时猜出的
       * 数字没有事实依据，一旦随运行下发会静默覆盖图内真实值 —— 同一份数据在
       *  ComfyUI 在线 / 离线两种状态下得到不同 payload（「结果不一致」的实锤）。
       *  声明了类型（INT / FLOAT）的条目照旧给 numericBounds 默认值，行为不变；
       *  没类型的只交给图内默认值 / 用户填写，本函数不替它下发明文数字。 */
      if (entry.controlInferred !== true) {
        out[entry.ioKey] = numericBounds(entry).min;
      }
    } else if (entry.control === "textarea" || entry.control === "text") {
      out[entry.ioKey] = "";
    }
  }
  return out;
}

/**
 * 把已存的值合并到新推导出的默认值之上。工作流里已经不存在的键
 * （pin 被取消勾选 / 工作流重新导入过）会被丢掉 ——
 * 陈旧的值永远不会被 POST 进一个不接受它的节点。
 */
export function reconcileInputValues(
  io: WorkflowIOMap | undefined | null,
  stored: Record<string, unknown> | undefined,
  mode?: string | null,
): Record<string, unknown> {
  const base = defaultInputValues(io, mode);
  if (!stored) {
    return base;
  }
  for (const key of Object.keys(base)) {
    if (stored[key] !== undefined) {
      base[key] = stored[key];
    }
  }
  return base;
}

/**
 * 默认值刷新（保覆盖）：把新播种出来的默认值并回当前表单值。语义（ISSUE #288）：IO 编辑里改了默认值后回到工作流库，**未被用户覆盖**的参数刷新到新默认值，**已改过**的保持用户填的值。
 *  「有没有被覆盖」只能靠 `当前值 === 上次播种的默认值` 判定（表单值不带来源标记），因此 `baseline` 必须是上一次真正播种下去的那张默认值表；拿「按当前 IO 现算的默认值」当基准会把作者刚改的默认值误判成用户覆盖，界面永远刷不到新值。
 *  @param current 当前表单值；@param baseline 上次播种的默认值表（首次传 null → 全量采用）；@param fresh 按最新 IO 播种的默认值表。@returns 合并后的新值表；无需变更时返回 null（调用方可跳过 setState）。
 */
export function mergeRefreshedDefaults(
  current: Record<string, unknown>,
  baseline: Record<string, unknown>,
  fresh: Record<string, unknown>,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let changed = false;
  for (const key of Object.keys(fresh)) {
    /* 基线里没有的键 = 新暴露的 pin（作者刚勾选），按「未覆盖」处理，
     * 直接采用默认值，否则它会以 undefined 留在表单里。 */
    const inBaseline = Object.hasOwn(baseline, key);
    const untouched = !inBaseline || (key in current && current[key] === baseline[key]);
    out[key] = untouched ? fresh[key] : current[key];
    if (out[key] !== current[key]) {
      changed = true;
    }
  }
  /* 被摘掉的 pin（取消勾选 / 工作流重新导入后消失）：值表里不再保留，
   * 否则它会随 payload 发给一个已经不存在的输入。 */
  for (const key of Object.keys(current)) {
    if (!(key in out)) {
      changed = true;
    }
  }
  return changed ? out : null;
}

/**
 * 把扁平的 `{ ioKey: value }` 映射转成 /api/generate 消费的连线载荷，即显式的 (nodeId, name, value) 三元组 —— 执行点据此把值落到工作流原件上；键会重新对照实时 IO 映射解析，改过名或被删掉的 pin 漏不过去。
 */
export function toWorkflowInputsPayload(
  io: WorkflowIOMap | undefined | null,
  values: Record<string, unknown>,
): Array<{ name: string; nodeId: string; value: unknown }> {
  const { inputs } = splitWorkflowIO(io);
  const payload: Array<{ name: string; nodeId: string; value: unknown }> = [];
  for (const entry of inputs) {
    // 项目级产出：连线传入的 wire-input（link 控件）值也一并下发。
    // 这类 key 仅在用户真正连线时才会写进 values（reconcile 会丢弃无值的 link key），
    // 所以这里无需担心把无意义的 link 默认值发出去。
    const value = values[entry.ioKey];
    if (value === undefined || value === "") {
      continue;
    }
    /* 运行期节点 id：子图内部勾选的条目把落库的宿主 id 拼成 comfy-cli 展开后的
     * `host:inner` 形式（见 runtimeNodeId），顶层勾选原样下发。 */
    payload.push({
      nodeId: runtimeNodeId(entry),
      name: entry.name,
      value,
    });
  }
  return payload;
}

/**
 * 就必填校验而言，判断一个值是否「已填」。
 * `undefined` / `null` / 空字符串 / NaN 都算空；
 * 而 `false`（布尔开关）**算已填** —— 开关只有明确的「开」或「关」，没有第三种状态。
 */
export function isInputFilled(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  /* 布尔 / 对象 / 数组 —— 只要「存在即为真」的都算已填。 */
  return true;
}

/**
 * 返回所有「标了必填、但还没有可用值」的 widget 输入的 ioKey。CreatePanel / CanvasNode 用它做提交守卫：作者把 `positive_prompt` 标成必填后，用户不可能带着缺它的工作流入队。
 * 连线（param）型输入**刻意排除** —— 由画布上的接线检查在别处校验（未接线的必填连线仍会以「缺参数」暴露）。
 */
export function getMissingRequiredInputs(
  io: WorkflowIOMap | undefined | null,
  values: Record<string, unknown>,
  mode?: string | null,
): Array<string> {
  if (!io) {
    return [];
  }
  const out: Array<string> = [];
  for (const [key, entry] of Object.entries(io)) {
    const entryPresent = Boolean(entry);
    if (!entryPresent || typeof entry !== "object") {
      continue;
    }
    if (entry.direction !== "input") {
      continue;
    }
    if (resolveEntryRequired(entry, mode) !== true) {
      continue;
    }
    if (entry.kind !== "widget") {
      continue;
    }
    if (!isInputFilled(values[key])) {
      out.push(key);
    }
  }
  return out;
}
