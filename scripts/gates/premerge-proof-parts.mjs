/**
 * `premerge-check --json` 的读数（逐段码）。
 *
 * @typedef {object} PremergeReport
 * @property {number} [code]
 * `segments` 的条目按**可缺**写：这是 `premerge-check --json` 的 `JSON.parse` 产物
 * （下面 `s?.key` / `s?.code` 那一族兜底就是为「某一段只报了一半」写的）。
 * @property {Array<{key?: string, label?: string, code?: number} | null | undefined>} [segments]
 */

/**
 * `base-check --base --json` 的读数（逐条归属）。
 *
 * @typedef {object} BaseCheckReport
 * @property {string} [summary]
 * @property {Array<{label?: string, currentCode?: number, verdict?: string}>} [rows]
 */

/**
 * 解析 pre-push 的 stdin（一行一个待推送的 ref）。
 *
 * @param {string} stdinText
 * @returns {{localRef: string, localSha: string, remoteRef: string, remoteSha: string}[]}
 */
export function parseRefLines(stdinText) {
  return String(stdinText)
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols.length >= 4)
    .map((cols) => ({
      localRef: cols[0] ?? "",
      localSha: cols[1] ?? "",
      remoteRef: cols[2] ?? "",
      remoteSha: cols[3] ?? "",
    }));
}

/**
 * 远端 URL 归一：去空白、去尾斜杠、去 `.git` 后缀、小写主机名与协议头。
 *
 * 只归一**确实等价**的那几处（协议大小写、尾斜杠、`.git` 后缀）：凭据、端口、路径大小写
 * 都不动 —— 那几处一动就可能把两个不同的远端判成同一个，而这一判的误判方向是「跳过」。
 *
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function normalizeRemoteUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text) {
    return "";
  }
  return text
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .replace(/^(?<scheme>\w+):\/\//, (_m, scheme) => `${String(scheme).toLowerCase()}://`);
}
