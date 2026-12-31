// 共享的、客户端安全的校验错误类型与助手。
//
// ComfyUI 的 /prompt 接口在工作流服务端校验失败时，返回的载荷大致长这样
//（下面是原始英文回执的示例，字段名与文案就是服务端给的原样）：
//
//   {
//     // 汇总：共有 6 处校验错误
//     "error": "Workflow has 6 validation error(s) against server",  // 汇总计数
//     "node_errors": {
//       "10": {
//         "class_type": "KSampler",  // 出错节点的类型
//         "input_errors": {
//           "cfg": { "message": "cfg must be a number" },  // 该字段的报错
//           "steps": { "details": "..." }
//         }
//       },
//       "12": { "class_type": "CheckpointLoader", "message": "..." }  // 另一个节点
//     }
//   }
//
// 我们把 `node_errors` 摊平成 `ValidationError[]`，让界面能渲染出
//「精确到字段、本地化」的列表（形如「节点 10 (KSampler) · 字段 cfg：…」），
// 而不是把服务端那句英文摘要直接倒给用户。本模块**只有**类型与一个纯解析器
// —— 不 import fs / server-only —— 因此执行器（服务端）与 React
// 组件（客户端）都能安全导入。

import { z } from "zod";
import { asRecord, isRecord } from "~/lib/is-record";

/* validationErrors 经任务表的 JSON 列往返（服务端写入 → 客户端读取），
 * 所以读取侧**必须**重新校验：Json 列在类型上是 `unknown`，直接
 * `as ValidationError[]` 是假保险——列里存了别的东西（旧版本格式、被手改、
 * 写入 bug）时下游会以「看起来是数组、元素却缺字段」的形态炸在渲染里。
 * 这里给出契约 schema，供读取侧收口（写作侧已由 ValidationError 类型约束）。 */
const validationErrorSchema = z.object({
  nodeId: z.string(),
  classType: z.string(),
  field: z.string(),
  message: z.string(),
});

/** 校验并收窄任务表 JSON 列里的 validationErrors；不合法返回 undefined。 */
export function parseValidationErrorsJson(raw: unknown): Array<ValidationError> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: Array<ValidationError> = [];
  for (const item of raw) {
    const parsed = validationErrorSchema.safeParse(item);
    if (parsed.success) {
      out.push(parsed.data);
    }
  }
  return out.length ? out : undefined;
}

export type ValidationError = {
  /** 节点 class_type，例如 "KSampler"；未知时为空串。 */
  classType: string;
  /** 出错的输入字段名；节点级（非输入）错误时为空串。 */
  field: string;
  /** Human-readable reason. Never empty — falls back to "配置错误". */
  message: string;
  /** ComfyUI 的节点 id，字符串形式（与图的键一致）。 */
  nodeId: string;
};

/** 把 ComfyUI 的 `node_errors` 摊平成 `ValidationError[]`。
 *  没有可结构化报告的内容时返回 `[]`。
 *
 *  这里要接受**两种**承载形状，因为上游 `/prompt` 响应与 comfy-cli 的信封
 *  在 `node_errors` 的序列化方式上不一致：
 *
 *    • 字典形 —— ComfyUI 原生 `/prompt` 的错误体，以及 comfy-cli 原样转发
 *      该错误体时的 `error.node_errors`，形如：
 *        { "10": { "class_type": "KSampler", "input_errors": {...} } }  // 键是节点 id
 *    • 列表形 —— comfy-cli 的 `_node_errors_to_list()` 会在进入信封的
 *      `error.details.node_errors` **之前**，把字典摊平成一串自包含记录：
 *        [ { "node_id": "10", "class_type": "KSampler",  // 每条自带节点 id
 *            "input_errors": {...} } ]
 *
 *  `res` 既可能是承载者自身（一个列表），也可能是**含有** `node_errors`
 *  （字典或列表）的对象。此前的实现只处理了「对象里放字典」这一种，
 *  于是「信封里放列表」那种形状会返回 `[]`，那 6 条按字段的错误就永远渲染不出来。 */
function isListCarrierEntry(r: unknown): boolean {
  if (!isRecord(r)) {
    return false;
  }
  // 这四个字段任意一个有内容即视为「条目承载者」；显式 Boolean 判真值，
  // 不用 `||` 链（那需要两处逐行豁免，且字段可能为空串）。
  const fields = [r["node_id"], r["class_type"], r["input_errors"], r["message"]];
  return fields.some((value) => Boolean(value));
}

function hasCarrierContent(value: unknown): boolean {
  if (!value) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "string") {
    return value.length > 0;
  }
  if (typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return false;
}

function collectValidationEntries(ne: unknown): Array<[string, unknown]> {
  if (Array.isArray(ne)) {
    return ne.map((item: unknown): [string, unknown] => [
      toStringValue(asRecord(item)?.["node_id"] ?? "?"),
      item,
    ]);
  }
  return Object.entries(isRecord(ne) ? ne : {});
}

function entryClassType(
  nid: string,
  errRec: Record<string, unknown> | undefined,
  graph: Record<string, unknown> | undefined,
): string {
  const graphNode = graph?.[nid];
  const graphClass = asRecord(graphNode)?.["class_type"];
  const errClass = errRec?.["class_type"];
  if (typeof errClass === "string") {
    return errClass;
  }
  if (typeof graphClass === "string") {
    return graphClass;
  }
  return "";
}

function inputErrorMessage(v: unknown): string {
  if (typeof v === "string") {
    return v;
  }
  const vRec = asRecord(v);
  const strMessage = typeof vRec?.["message"] === "string" ? vRec["message"] : undefined;
  const strDetails = typeof vRec?.["details"] === "string" ? vRec["details"] : undefined;
  return (strMessage ?? strDetails ?? JSON.stringify(v)) || "配置错误";
}

function entryValidationErrors(
  nid: string,
  classType: string,
  err: unknown,
): Array<ValidationError> {
  const out: Array<ValidationError> = [];
  const errRec = asRecord(err);
  const inputErrors = errRec?.["input_errors"];
  if (isRecord(inputErrors)) {
    for (const [field, v] of Object.entries(inputErrors)) {
      out.push({ nodeId: nid, classType, field, message: inputErrorMessage(v) });
    }
    return out;
  }
  if (typeof errRec?.["message"] === "string") {
    out.push({ nodeId: nid, classType, field: "", message: errRec["message"] });
    return out;
  }
  if (typeof err === "string") {
    out.push({ nodeId: nid, classType, field: "", message: err });
    return out;
  }
  if (err !== null && err !== undefined && typeof err === "object") {
    // 未知的结构化形状 —— 尽力序列化出来，绝不把信息丢掉。
    out.push({
      nodeId: nid,
      classType,
      field: "",
      message: JSON.stringify(err),
    });
  }
  return out;
}

export function extractValidationErrors(
  res: unknown,
  graph?: Record<string, unknown>,
): Array<ValidationError> {
  // 外部输入一律 unknown + 收窄：res 可能是 carrier 对象 / 列表 / 任意 JSON。
  const resObj = asRecord(res) ?? undefined;
  let ne: unknown = resObj?.["node_errors"];
  // `res` 本身就是列表承载者（comfy-cli 信封这条路径）。
  const resIsListCarrier = Array.isArray(res) && res.some(isListCarrierEntry);
  if (!hasCarrierContent(ne) && resIsListCarrier) {
    ne = res;
  }
  if (!ne) {
    return [];
  }
  const out: Array<ValidationError> = [];
  for (const [nid, err] of collectValidationEntries(ne)) {
    const errRec = asRecord(err) ?? undefined;
    const classType = entryClassType(nid, errRec, graph);
    out.push(...entryValidationErrors(nid, classType, err));
  }
  return out;
}

/** 单个条目是否是完整的校验错误（四个字段都必须是字符串）。 */
function isValidationError(v: unknown): v is ValidationError {
  return (
    isRecord(v) &&
    typeof v["nodeId"] === "string" &&
    typeof v["classType"] === "string" &&
    typeof v["field"] === "string" &&
    typeof v["message"] === "string"
  );
}

/* 把数据库 `validationErrors` 列（`ValidationError[]` 的 JSON 字符串，或 null）
 * 解析回类型化数组。做防御：载荷损坏或不是数组时返回 `null`，
 * 调用方据此回落到 `error` 字符串。 */
export function parseValidationErrors(
  raw: string | null | undefined,
): Array<ValidationError> | null {
  if (raw === null || raw === undefined || raw === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every(isValidationError)) {
      return parsed;
    }
  } catch {
    /* catch-ignore: fall through */
  }
  return null;
}

/** `String(v)` 的类型收窄等价（本模块保持 client-safe，不引入 comfyui/raw 依赖；
 *  与 raw.ts 导出的同名 helper 行为一致）：值全部来自 JSON 反序列化产物（无
 *  symbol / 自定义 toString），运行时行为与 String(v) 完全一致 —— 对象走其
 *  toString（普通对象即 "[object Object]"）。显式收窄只为满足
 *  no-base-to-string（该规则把 String(unknown/{}) 一律视为误报）。 */
function toStringValue(v: unknown): string {
  if (typeof v === "string") {
    return v;
  }
  if (v === null) {
    return "null";
  }
  if (v === undefined) {
    return "undefined";
  }
  /* SAFETY: 类型断言已复核 */
  return (v as { toString(): string }).toString();
}
