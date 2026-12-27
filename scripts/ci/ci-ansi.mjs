/**
 * `ci-ansi.mjs` —— ANSI 控制序列剥离的叶子模块。
 *
 * 单独成文件是为了让 `ci-build-print.mjs` 与 `ci-ga-failure-logs.mjs` 共用同一份剥离，
 * 同时不把 `ci-ga-daily-bundle-escalation.mjs` 的依赖链带进循环。
 */

/** ANSI 转义剥离：写不出原始控制字符（`no-control-regex` 连转义写法也拦），拼出来。 */
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

/**
 * 把日志正文剥成纯文本：ANSI 转义一律去掉，统一换行为 LF。
 *
 * @param {string | null | undefined} text 原始日志
 * @returns {string} 剥过 ANSI 的正文
 */
export function stripAnsi(text) {
  return String(text ?? "")
    .replaceAll(ANSI_ESCAPE, "")
    .replaceAll(/\r\n?/g, "\n");
}
