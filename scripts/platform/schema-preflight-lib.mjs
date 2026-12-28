// ── 发起成片前的库结构预检（agent:film / agent:codefilm 共用）──
// 只读 GET /api/schema：stale / missing / syncing 时立即以明确退码退出，
// 不再把「写剧本 / 分镜必然失败」留到服务端回裸 SQL 错误。

export const SCHEMA_BLOCK_EXIT_CODE = 13;

const BLOCKING_PHASES = new Set(["stale", "missing", "syncing"]);

/** @param {{url:string}} opts @returns {{method:"GET",url:string}} */
export function buildSchemaStatusCall(opts) {
  return { method: "GET", url: `${opts.url}/api/schema` };
}

/** @param {unknown} status @returns {string} */
function phaseOf(status) {
  if (typeof status !== "object" || status === null || !("phase" in status)) {
    return "unknown";
  }
  return typeof status.phase === "string" ? status.phase : "unknown";
}

/** @param {unknown} status @returns {string|null} 阻塞时的完整说明；可继续时返回 null */
export function schemaPreflightBlock(status) {
  if (typeof status !== "object" || status === null) {
    return null;
  }
  const phase = phaseOf(status);
  if (!BLOCKING_PHASES.has(phase)) {
    return null;
  }
  const detailValue = "detail" in status ? status.detail : undefined;
  const detail = typeof detailValue === "string" && detailValue ? `原因：${detailValue}。` : "";
  const readout = `GET /api/schema 读数：${JSON.stringify(status)}`;
  if (phase === "stale") {
    return (
      `库结构陈旧（schema stale）：写剧本 / 分镜会失败，已中止发起。${detail}` +
      `需要人在界面底部状态栏点「立即同步」确认一次（或运行 pnpm db:push），同步完成后重试；` +
      `当前只读读数：${readout}`
    );
  }
  if (phase === "missing") {
    return (
      `库结构未就绪（schema missing）：数据库表还没建，已中止发起。${detail}` +
      `需要人在界面底部状态栏点「立即同步」确认一次（或运行 pnpm db:push），同步完成后重试；` +
      `当前只读读数：${readout}`
    );
  }
  return (
    `数据库结构正在同步中（schema syncing）：已中止发起，请等状态变为 ready 后重试；` +
    `当前只读读数：${readout}`
  );
}

/** @param {unknown} status @returns {string} JSON 模式下的结构化回包文本 */
export function formatSchemaBlockJson(status) {
  const phase = phaseOf(status);
  const outcome = phase === "stale" ? "schema_stale" : "schema_not_ready";
  const message = schemaPreflightBlock(status) ?? `库结构未就绪（schema ${phase}）：已中止发起。`;
  return `${JSON.stringify({
    ok: false,
    outcome,
    error: {
      code: phase === "stale" ? "SCHEMA_STALE" : "SCHEMA_NOT_READY",
      message,
    },
    phase,
    schema: status,
  })}\n`;
}
