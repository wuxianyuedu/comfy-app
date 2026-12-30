// ── agent-film 的项目入口纯逻辑（list-projects / new / delete-project）──────────
// 从 agent-film-lib.mjs 拆出（文件长度硬闸 §12.6 R5）：list 走项目路由现成的 list 过程，
// new 借应用内 MCP 的 workshop_create_session 建项目拿真实 projectId，delete 借
// workshop_delete_project 删项目并级联清理 —— 与 MCP → CLI 交接同一口径，不为 CLI
// 另立第二套建 / 删项目逻辑。纯函数不发网络、不碰 process。

/** 只列本模块用到的字段（完整形状见 agent-film-lib.mjs 的 FilmCliOpts）。
 *  @typedef {{ url:string; idea:string; newProject:string; deleteProject:string; episodeId?:string }} FilmCliOpts */
/** @typedef {{ method:"POST"|"GET"; url:string; body?:Record<string,unknown> }} HttpCall */

/** MCP 工具调用这一步的失败（工具报错 / 回包形状不对）：带类型抛出，`--json` 的失败归因据此给 MCP_ERROR，不解析报错文本。 */
export class McpFailure extends Error {}

/** 从 MCP tools/call 回包里取第一段文本结果；错误信封 / isError 都转成可读错误。
 *  @param {unknown} payload @param {string} failLabel @returns {string} */
function readMcpToolText(payload, failLabel) {
  const root = typeof payload === "object" && payload !== null ? payload : null;
  const error = root !== null && "error" in root ? root.error : null;
  if (error !== null && typeof error === "object" && "message" in error) {
    throw new McpFailure(`${failLabel}：${String(error.message ?? "未知错误")}`);
  }
  const result = root !== null && "result" in root ? root.result : null;
  const isError =
    result !== null && typeof result === "object" && "isError" in result ? result.isError : false;
  const content =
    result !== null && typeof result === "object" && "content" in result ? result.content : null;
  let text = "";
  if (Array.isArray(content)) {
    for (const part of content) {
      if (
        part !== null &&
        typeof part === "object" &&
        "type" in part &&
        part.type === "text" &&
        "text" in part &&
        typeof part.text === "string"
      ) {
        text = part.text;
        break;
      }
    }
  }
  if (isError === true) {
    throw new McpFailure(`${failLabel}：${text}`);
  }
  return text;
}

/** 列出界面项目清单（tRPC project.list，无入参）—— --list-projects 走这条。 @param {Pick<FilmCliOpts,"url">} opts @returns {HttpCall} */
export function buildListProjectsCall(opts) {
  return { method: "GET", url: `${opts.url.replace(/\/$/, "")}/api/trpc/project.list` };
}

/**
 * --new "创意"：借应用内 MCP 的 workshop_create_session 新建一对 project + production，
 * 回包带真实 projectId；与「MCP → CLI 交接」同一条口径，不另立第二套建项目逻辑。
 * @param {FilmCliOpts} opts @returns {HttpCall}
 */
export function buildCreateSessionCall(opts) {
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/mcp`,
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "workshop_create_session",
        arguments: {
          title: opts.newProject,
          idea: opts.idea || opts.newProject,
          ...(opts.episodeId ? { episodeId: opts.episodeId } : {}),
        },
      },
    },
  };
}

/**
 * --delete-project <proj_...>：借应用内 MCP 的 workshop_delete_project 删项目并级联
 * 清理绑定会话 / production / 成片 / 任务与磁盘产物；与 tRPC project.delete 同一份核心。
 * @param {FilmCliOpts} opts @returns {HttpCall}
 */
export function buildDeleteProjectCall(opts) {
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/mcp`,
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "workshop_delete_project",
        arguments: { projectId: opts.deleteProject },
      },
    },
  };
}

/**
 * 解 MCP tools/call 回包里的 {sessionId, projectId}；缺 projectId 即报错，不把 null 喂给 CLI。
 * 全程用 `in` 守卫逐层收窄（外部 HTTP 回包是运行时数据），不做类型断言。
 * @param {unknown} payload @returns {{sessionId:string; projectId:string}} */
export function parseCreateSessionResult(payload) {
  const text = readMcpToolText(payload, "MCP 建会话失败");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new McpFailure("MCP 建会话回包不是合法 JSON，无法交接给 CLI");
  }
  const projectId =
    parsed !== null && typeof parsed === "object" && "projectId" in parsed
      ? parsed.projectId
      : null;
  if (typeof projectId !== "string" || projectId === "") {
    throw new McpFailure("MCP 建会话回包缺 projectId，无法交接给 CLI");
  }
  const sessionId =
    parsed !== null && typeof parsed === "object" && "sessionId" in parsed
      ? parsed.sessionId
      : null;
  return { sessionId: typeof sessionId === "string" ? sessionId : "", projectId };
}

/** 解 MCP tools/call 回包里的 {deleted, projectId}；缺 deleted 即报错。
 * @param {unknown} payload @returns {{deleted:boolean; projectId:string}} */
export function parseDeleteProjectResult(payload) {
  const text = readMcpToolText(payload, "MCP 删项目失败");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new McpFailure("MCP 删项目回包不是合法 JSON，无法交接给 CLI");
  }
  const deleted =
    parsed !== null && typeof parsed === "object" && "deleted" in parsed ? parsed.deleted : null;
  if (typeof deleted !== "boolean") {
    throw new McpFailure("MCP 删项目回包缺 deleted");
  }
  const projectId =
    parsed !== null && typeof parsed === "object" && "projectId" in parsed
      ? parsed.projectId
      : null;
  return { deleted, projectId: typeof projectId === "string" ? projectId : "" };
}

/**
 * project.list 的一行：`id` / `name` 缺失记 `-`（与人读文本同一口径）；`updatedAt` 保留
 * 应用回包的原值（字符串或毫秒数），缺失或形状不对记 null。
 * @typedef {{ id: string; name: string; updatedAt: string | number | null }} ProjectRow
 */

/**
 * 解 project.list 的 superjson 回包成行数组（`--list-projects --json` 的 `projects` 字段，
 * run.* 回 412 后核对项目 id 也靠它）。信封里没有数组时返回空数组，由调用方决定怎么报。
 * @param {unknown} payload @returns {ProjectRow[]} */
export function parseProjectList(payload) {
  const root = typeof payload === "object" && payload !== null ? payload : null;
  const result = root !== null && "result" in root ? root.result : null;
  const data =
    result !== null && typeof result === "object" && "data" in result ? result.data : null;
  const raw = data !== null && typeof data === "object" && "json" in data ? data.json : null;
  const items = raw !== null && typeof raw === "object" && "items" in raw ? raw["items"] : null;
  const rows = Array.isArray(raw) ? raw : Array.isArray(items) ? items : [];
  return rows.map((row) => {
    const r = typeof row === "object" && row !== null ? row : null;
    const id = r !== null && "id" in r && typeof r.id === "string" ? r.id : "-";
    const name = r !== null && "name" in r && typeof r.name === "string" ? r.name : "-";
    const updated = r !== null && "updatedAt" in r ? r.updatedAt : null;
    const updatedAt =
      typeof updated === "string" || (typeof updated === "number" && Number.isFinite(updated))
        ? updated
        : null;
    return { id, name, updatedAt };
  });
}

/** 把 project.list 的 superjson 回包排成 CLI 文本（界面项目列表的同一份行）：id / 名称 / 更新日期。
 * @param {unknown} payload @returns {string} */
export function formatProjectList(payload) {
  return parseProjectList(payload)
    .map((row) => {
      const when =
        typeof row.updatedAt === "string"
          ? row.updatedAt.slice(0, 10)
          : String(row.updatedAt ?? "-");
      return `${row.id}  ${row.name}  ${when}`;
    })
    .join("\n");
}
