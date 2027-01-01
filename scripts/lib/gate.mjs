/**
 * scripts/lib/gate.mjs — gate/CLI 统一输出协议（＃7918）。
 *
 * 所有迁移后的脚本都用 `{ ok, code, problems, details }` 作为 `--json` 的机读结果：
 *   · `code` 走三态：0 通过 / 1 失败 / 2 没跑成；
 *   · `ok` 只由 `code === 0` 推出，避免两个字段各说各话；
 *   · `problems` 永远是字符串数组，`details` 放结构化明细。
 */
import process from "node:process";

/**
 * @param {{ok?: boolean, code?: number, problems?: unknown[], details?: unknown}} [input]
 * @returns {{ok: boolean, code: number, problems: string[], details: unknown}}
 */
export function gateResult(input = {}) {
  const rawCode = input.code;
  const code =
    typeof rawCode === "number" && Number.isInteger(rawCode) ? rawCode : input.ok === false ? 1 : 0;
  const problems = Array.isArray(input.problems) ? input.problems.map((p) => String(p)) : [];
  return {
    ok: code === 0,
    code,
    problems,
    details: input.details ?? null,
  };
}

/**
 * @param {{ok?: boolean, code?: number, problems?: unknown[], details?: unknown}} result
 * @param {{pretty?: boolean}} [options]
 * @returns {string}
 */
export function formatGateJson(result, options = {}) {
  const normalized = gateResult(result);
  return JSON.stringify(normalized, null, options.pretty === false ? 0 : 2);
}

/**
 * 原样写一段文本到 stdout（不追加换行，换行由调用方给）。
 *
 * 公共层统一托管 stdout 出口：脚本不再散落裸 `process.stdout.write`，流式分片、
 * 不带换行的 `--json` 这类形态也能保持逐字语义。
 *
 * @param {string} text
 * @param {() => void} [onFlushed] 写完后回调（需要等流冲出去再退出的入口用）
 * @returns {boolean} 底层流的写入受理结果（与 `process.stdout.write` 同形）
 */
export function writeStdout(text, onFlushed) {
  return process.stdout.write(String(text), onFlushed);
}

/**
 * 按 `--json` 档输出标准结果并返回退出码；非 JSON 档由调用方自己打人读输出。
 *
 * @param {{ok?: boolean, code?: number, problems?: unknown[], details?: unknown}} result
 * @param {{json?: boolean, stdout?: {write: (text: string) => unknown}, pretty?: boolean}} [options]
 * @returns {number}
 */
export function emitGateResult(result, options = {}) {
  const normalized = gateResult(result);
  if (options.json === true) {
    const stdout = options.stdout ?? process.stdout;
    stdout.write(
      `${formatGateJson(normalized, options.pretty === undefined ? {} : { pretty: options.pretty })}\n`,
    );
  }
  return normalized.code;
}

/**
 * @param {{ok?: boolean, code?: number, problems?: unknown[], details?: unknown}} result
 * @returns {number}
 */
export function gateExitCode(result) {
  return gateResult(result).code;
}
