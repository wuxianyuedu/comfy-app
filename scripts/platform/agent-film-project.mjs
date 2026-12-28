// ── agent-film 的项目入口纯逻辑（list-projects / new）────────────────────────
// 从 agent-film-lib.mjs 拆出（文件长度硬闸 §12.6 R5）：list 走项目路由现成的 list 过程，
// new 借应用内 MCP 的 workshop_create_session 建项目拿真实 projectId —— 与 MCP → CLI
// 交接同一口径，不为 CLI 另立第二套建项目逻辑。纯函数不发网络、不碰 process。

/** 只列本模块用到的字段（完整形状见 agent-film-lib.mjs 的 FilmCliOpts）。
 *  @typedef {{ url:string; idea:string; newProject:string; deleteProject:string; episodeId?:string }} FilmCliOpts */
/** @typedef {{ method:"POST"|"GET"; url:string; body?:Record<string,unknown> }} HttpCall */

/** 从 MCP tools/call 回包里取第一段文本结果；错误信封 / isError 都转成可读错误。
 *  @param {unknown} payload @param {string} failLabel @returns {string} */
function readMcpToolText(payload, failLabel) {
  const root = typeof payload === "object" && payload !== null ? payload : null;
  const error = root !== null && "error" in root ? root.error : null;
  if (error !== null && typeof error === "object" && "message" in error) {
    throw new Error(`${failLabel}：${String(error.message ?? "未知错误")}`);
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
    throw new Error(`${failLabel}：${text}`);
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

/** 解 MCP tools/call 回包里的 {sessionId, projectId}；缺 projectId 即报错，不把 null 喂给 CLI。
 * 全程用 `in` 守卫逐层收窄（外部 HTTP 回包是运行时数据），不做类型断言。
 * @param {unknown} payload @returns {{sessionId:string; projectId:string}} */
export function parseCreateSessionResult(payload) {
  const text = readMcpToolText(payload, "MCP 建会话失败");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("MCP 建会话回包不是合法 JSON，无法交接给 CLI");
  }
  const projectId =
    parsed !== null && typeof parsed === "object" && "projectId" in parsed
      ? parsed.projectId
      : null;
  if (typeof projectId !== "string" || projectId === "") {
    throw new Error("MCP 建会话回包缺 projectId，无法交接给 CLI");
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
    throw new Error("MCP 删项目回包不是合法 JSON，无法交接给 CLI");
  }
  const deleted =
    parsed !== null && typeof parsed === "object" && "deleted" in parsed ? parsed.deleted : null;
  if (typeof deleted !== "boolean") {
    throw new Error("MCP 删项目回包缺 deleted");
  }
  const projectId =
    parsed !== null && typeof parsed === "object" && "projectId" in parsed
      ? parsed.projectId
      : null;
  return { deleted, projectId: typeof projectId === "string" ? projectId : "" };
}

/** 把 project.list 的 superjson 回包排成 CLI 文本（界面项目列表的同一份行）。
 * @param {unknown} payload @returns {string} */
export function formatProjectList(payload) {
  const root = typeof payload === "object" && payload !== null ? payload : null;
  const result = root !== null && "result" in root ? root.result : null;
  const data =
    result !== null && typeof result === "object" && "data" in result ? result.data : null;
  const rows = data !== null && typeof data === "object" && "json" in data ? data.json : null;
  if (!Array.isArray(rows)) {
    return "";
  }
  return rows
    .map((row) => {
      const r = typeof row === "object" && row !== null ? row : null;
      const id = r !== null && "id" in r && typeof r.id === "string" ? r.id : "-";
      const name = r !== null && "name" in r && typeof r.name === "string" ? r.name : "-";
      const updated = r !== null && "updatedAt" in r ? r.updatedAt : null;
      const when = typeof updated === "string" ? updated.slice(0, 10) : String(updated ?? "-");
      return `${id}  ${name}  ${when}`;
    })
    .join("\n");
}
