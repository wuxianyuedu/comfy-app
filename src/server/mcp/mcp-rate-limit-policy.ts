import { isPlainRecord } from "~/lib/is-record";

/** 应用内 MCP 端点的限流档位：按一次 HTTP POST 里实际要做的事分档，读与写不抢同一个桶。 */
export type McpRateLimitClass = "protocol" | "read" | "write";

export type McpRateLimitPolicy = {
  readonly max: number;
  readonly windowMs: number;
};

/**
 * 只读工具清单（与 `registerTool` 的 `readOnlyHint: true` 精确对账，由
 * `workshop-mcp-inventory.test.ts` 守）：逐镜取图、轮询状态、列清单这类调用不改库、
 * 不排队、不花钱，按「读档」宽松计。
 */
export const MCP_READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  "workshop_list_sessions",
  "workshop_get_session",
  "workshop_get_activity",
  "workshop_get_queue",
  "workshop_get_task_status",
  "workshop_poll_task",
  "workshop_get_image",
  "workshop_list_voices",
  "workshop_list_workflows",
  "workshop_list_skills",
  "workshop_check_consistency",
  "workshop_preview_script_impact",
  "workshop_estimate_run",
  "workshop_get_run_status",
  "workshop_list_series",
  "workshop_list_episodes",
  "workshop_list_series_assets",
  "workshop_list_assets",
  "codefilm_validate_contract",
  "codefilm_preview_shots",
  "codefilm_get_status",
  "codefilm_get_film",
]);

/**
 * 三档预算（单位：窗口内 HTTP POST 次数，窗口 10 秒）：
 * - `protocol` 120：握手 / 清单类方法（initialize、tools/list 等），每次只建 transport 与
 *   工具注册面、不跑工具；给足客户端重连与清单刷新。
 * - `read` 600：只读工具按镜头数扇出（逐镜取图、轮询状态；50 次逐镜 `get_image` 是常态），
 *   留到 60 次/秒，同时给失控轮询一个上界。
 * - `write` 60：写 / 生成类工具（逐镜提交、改内容）；30+ 镜逐镜提交要能过去，又不放任
 *   失控循环以每秒几十次的速度反复排队。
 */
export const MCP_RATE_LIMIT_POLICIES: Readonly<Record<McpRateLimitClass, McpRateLimitPolicy>> = {
  protocol: { max: 120, windowMs: 10_000 },
  read: { max: 600, windowMs: 10_000 },
  write: { max: 60, windowMs: 10_000 },
};

const SEVERITY: Readonly<Record<McpRateLimitClass, number>> = {
  protocol: 0,
  read: 1,
  write: 2,
};

/** 单条 JSON-RPC 消息归到哪一档；认不出的形态（无 method、非对象）一律按最严的写档。 */
function classifyMessage(message: unknown): McpRateLimitClass {
  if (!isPlainRecord(message)) {
    return "write";
  }
  const method = message["method"];
  if (typeof method !== "string" || method === "") {
    return "write";
  }
  if (method !== "tools/call") {
    return "protocol";
  }
  const params = message["params"];
  const name = isPlainRecord(params) ? params["name"] : undefined;
  return typeof name === "string" && MCP_READ_ONLY_TOOL_NAMES.has(name) ? "read" : "write";
}

/**
 * 按请求体把一次 `POST /api/mcp` 归到一档：JSON-RPC 批量（数组）整批只算一次，
 * 取批内最高档；空批与无法解析的形态落写档，避免坏请求拿到宽松额度。
 */
export function classifyMcpRateLimitClass(body: unknown): McpRateLimitClass {
  if (!Array.isArray(body)) {
    return classifyMessage(body);
  }
  if (body.length === 0) {
    return "write";
  }
  return body.reduce<McpRateLimitClass>((current, message) => {
    const next = classifyMessage(message);
    return SEVERITY[next] > SEVERITY[current] ? next : current;
  }, "protocol");
}
