// agent-film 的 HTTP 回包侧纯逻辑（从 agent-film-lib.mjs 拆出，守住文件长度硬闸）：
// superjson 信封解析、非 2xx 的失败描述、失败归因（含 run.* 回 412 后的细分）与 `--json` 信封。
import { buildListProjectsCall, McpFailure, parseProjectList } from "./agent-film-project.mjs";

/** @typedef {import("./agent-film-lib.mjs").HttpCall} HttpCall */
/** @typedef {import("./agent-film-lib.mjs").RunSnapshot} RunSnapshot */
/**
 * 归因后的一次失败：`code` 是给机器看的稳定串，`message` 是给人看的整句。
 * @typedef {{ code: string; message: string }} CliFailure
 */

/**
 * 从 tRPC 非 2xx 回包里拆出 message/code（取不到则回落纯文本）。
 * @param {string} text @returns {{message:string; trpcCode:string}}
 */
export function parseHttpFailureInfo(text) {
  let message = "";
  let trpcCode = "";
  try {
    const body = JSON.parse(text);
    const error = body && typeof body === "object" ? body.error : undefined;
    const json = error && typeof error === "object" ? error.json : undefined;
    if (json && typeof json === "object") {
      if (typeof json.message === "string") {
        message = json.message.trim();
      }
      if (typeof json.code === "string" || typeof json.code === "number") {
        trpcCode = String(json.code).trim();
      }
    }
    if (message === "" && error && typeof error === "object" && typeof error.message === "string") {
      message = error.message.trim();
    }
    if (
      trpcCode === "" &&
      error &&
      typeof error === "object" &&
      (typeof error.code === "string" || typeof error.code === "number")
    ) {
      trpcCode = String(error.code).trim();
    }
  } catch {
    /* catch-ignore: 非 JSON 正文按纯文本截断 */
  }
  if (message === "") {
    message = text.replaceAll(/\s+/g, " ").trim().slice(0, 500);
  }
  return { message: message || "请求失败", trpcCode };
}

/**
 * HTTP 非 2xx 的可读错误：tRPC 错误信封里取 `error.json.message`（服务端可行动提示
 * 一字不丢），取不到才回落响应正文前 500 字。
 * @param {number} status @param {string} text @returns {string} */
export function describeHttpFailure(status, text) {
  const { message } = parseHttpFailureInfo(text);
  return `HTTP ${status}: ${message}`;
}

/** 从 superjson 的 tRPC 回包里取 .result.data.json（无信封原样返回）。 @param {unknown} payload @returns {RunSnapshot} */
export function parseSuperjsonEnvelope(payload) {
  const obj = typeof payload === "object" && payload !== null ? payload : undefined;
  // `payload` 是 fetch 回来 JSON.parse 的运行时值：缺 `result` / 缺 `data` 都正常。
  const result = obj && "result" in obj ? obj.result : undefined;
  const data =
    typeof result === "object" && result !== null && "data" in result ? result.data : undefined;
  if (typeof data === "object" && data !== null && "json" in data) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tRPC superjson 回包边界，运行时值按快照读取
    return /** @type {RunSnapshot} */ (/** @type {unknown} */ (data.json));
  }
  // 这里刻意保留 ||：`data` 与 `payload` 都可能是假值（含空串 / 0），一律兜成空快照。
  return (data ?? payload) || {};
}

/**
 * HTTP 非 2xx：带状态码抛出。失败归因（`HTTP_<状态码>`、run.* 的 412 细分）读它的 `status`，
 * 不去解析报错文本 —— 文案会改，状态码不会。
 */
export class HttpFailure extends Error {
  /**
   * @param {number} status
   * @param {string} text 响应正文
   */
  constructor(status, text) {
    const info = parseHttpFailureInfo(text);
    super(`HTTP ${status}: ${info.message}`);
    this.status = status;
    /** tRPC 错误码（如 NOT_FOUND）；无则空串。 */
    this.trpcCode = info.trpcCode;
  }
}

/**
 * `error.code` 里按「用法错误」处置的一档（退 2）：参数不对、文件读不到、文件为空。
 * 其余代码一律按「运行失败」处置（退 1）。
 */
const USAGE_CODES = new Set(["USAGE", "FILE_UNREADABLE", "FILE_EMPTY"]);

/**
 * 连接类失败的 message（应用没起 / 端口不对 / 域名解析不了），不是连接类失败返回 null。
 * Node 的 fetch 把底层原因折进 message，只认得出这几个码。
 * @param {unknown} error @returns {string | null} */
function connectionFailureMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND/i.test(message) ? message : null;
}

/**
 * fetch 失败时的可读归因：把连接类错误从一句 `fetch failed` 变成
 * 「解析到的端口 + 怎么覆盖 + 怎么起应用」。非连接错误原样透传，别乱归因。
 * @param {string} url @param {unknown} error @returns {string} */
export function describeConnectionFailure(url, error) {
  const connection = connectionFailureMessage(error);
  if (connection === null) {
    return error instanceof Error ? error.message : String(error);
  }
  const port = /:(?<port>\d+)(?:$|\/)/.exec(url)?.groups?.["port"] ?? "未知";
  return (
    `${connection}；应用未在 ${url} 监听（端口 ${port} 来自 .env 的 COMFYAPP_PORT → 按检出路径推导 → 兜底）。` +
    `应用在别的端口时加 --url http://127.0.0.1:<端口>；先起应用 pnpm dev。`
  );
}

/**
 * 把任意异常收成 `{code, message}`。run.* 回 412 后的「项目不存在 / 无生产数据」细分
 * 不在这里做（那要再发一次请求，见 `attributeRunPrecondition`）。
 * @param {string} url @param {unknown} error @returns {CliFailure} */
export function classifyFailure(url, error) {
  const message = describeConnectionFailure(url, error);
  if (error instanceof HttpFailure) {
    return { code: `HTTP_${error.status}`, message };
  }
  if (connectionFailureMessage(error) !== null) {
    return { code: "APP_UNREACHABLE", message };
  }
  if (error instanceof McpFailure) {
    return { code: "MCP_ERROR", message };
  }
  if (error instanceof SyntaxError) {
    return { code: "BAD_RESPONSE", message: `应用回包不是合法 JSON：${message}` };
  }
  return { code: "INTERNAL", message };
}

/**
 * run.* 回 412 时的归因：同一个 412 既可能是「项目不存在」也可能是「项目在、但没有
 * production 行」，服务端只给后一句提示。补查一次 project.list（同一 base 地址）：
 * id 不在列表 ⇒ 项目不存在；在列表 ⇒ 保留服务端那句。补查自己失败时保留原归因，
 * 并把补查失败的原因带上（不说一句静默的「还是 412」）。
 * @param {HttpFailure} failure
 * @param {(call: HttpCall) => Promise<unknown>} request
 * @param {{ url: string; project: string }} opts
 * @returns {Promise<CliFailure>} */
export async function attributeRunPrecondition(failure, request, opts) {
  let rows;
  try {
    rows = parseProjectList(await request(buildListProjectsCall(opts)));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      code: `HTTP_${failure.status}`,
      message: `${failure.message}（想补查项目列表区分「项目不存在」，但补查失败：${reason}）`,
    };
  }
  return rows.some((row) => row.id === opts.project)
    ? { code: "NO_PRODUCTION", message: failure.message }
    : {
        code: "PROJECT_NOT_FOUND",
        message: `项目不存在：${opts.project}（不在项目列表里，用 --list-projects 核对 id）`,
      };
}

/**
 * `--json` 的成功信封：快照字段平铺在顶层（沿用旧形状），`ok` / `outcome` 放最后 ——
 * 它们是 CLI 自己的键，快照里就算有同名键也盖不掉。
 * @param {RunSnapshot} snapshot
 * @param {string} outcome
 * @param {Record<string, unknown>} [extra] 随信封一起给的字段（如 `--new` 建出的项目 / 会话 id）
 * @returns {Record<string, unknown>} */
export function jsonSuccess(snapshot, outcome, extra = {}) {
  return { ...snapshot, ...extra, ok: true, outcome };
}

/**
 * `--json` 的失败信封。用法类（退 2）`outcome` 记 `usage` 并带 `errors`（每条用法错误一句）；
 * 其余（退 1）`outcome` 记 `failed`，只有 `error` 一条。
 * @param {CliFailure[]} failures 至少一条
 * @returns {Record<string, unknown>} */
export function jsonFailure(failures) {
  const first = failures[0] ?? { code: "INTERNAL", message: "未知失败" };
  if (USAGE_CODES.has(first.code)) {
    return {
      ok: false,
      outcome: "usage",
      error: first,
      errors: failures.map((failure) => failure.message),
    };
  }
  return { ok: false, outcome: "failed", error: first };
}
