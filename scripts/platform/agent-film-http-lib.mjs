// agent-film 的 HTTP 错误解析（从 agent-film-lib.mjs 拆出，守住 400 行 max-lines 预算）。
/**
 * HTTP 非 2xx 的可读错误：tRPC 错误信封里取 `error.json.message`（服务端可行动提示
 * 一字不丢），取不到才回落响应正文前 500 字。
 * @param {number} status @param {string} text @returns {string} */
export function describeHttpFailure(status, text) {
  let message = "";
  try {
    const body = JSON.parse(text);
    const error = body && typeof body === "object" ? body.error : undefined;
    const json = error && typeof error === "object" ? error.json : undefined;
    if (json && typeof json === "object" && typeof json.message === "string") {
      message = json.message.trim();
    } else if (error && typeof error === "object" && typeof error.message === "string") {
      message = error.message.trim();
    }
  } catch {
    /* catch-ignore: 非 JSON 正文按纯文本截断 */
  }
  if (message === "") {
    message = text.replaceAll(/\s+/g, " ").trim().slice(0, 500);
  }
  return `HTTP ${status}: ${message || "请求失败"}`;
}
