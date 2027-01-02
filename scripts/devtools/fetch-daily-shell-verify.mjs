/**
 * fetch-daily-shell-verify.mjs — 远端纯壳下载字节与构建信息附件的严格校验。
 *
 * 校验是落盘前置：构建信息必须是 JSON 对象，带 64 位十六进制 sha256 与非负整数 size，
 * 且两者与到手 exe 完全一致。展示口径（`describeBuildInfo`）可以降级，落盘前必须这里通过，
 * 否则 `fetch-daily-shell.mjs` 拒绝覆盖现有 `app.exe` 与构建标记。
 */

/**
 * @param {Buffer} infoBytes 构建信息附件的原始字节
 * @param {{exeBytes: number, exeSha256: string}} actual 到手 exe 的实测值
 * @returns {{ok: boolean, reason: string, inputsHash: string}}
 */
export function verifyBuildInfo(infoBytes, actual) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(infoBytes.toString("utf8"));
  } catch {
    return { inputsHash: "", ok: false, reason: "构建信息附件不是合法 JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { inputsHash: "", ok: false, reason: "构建信息附件不是 JSON 对象" };
  }
  const rec = /** @type {Record<string, unknown>} */ (parsed);
  const sha = typeof rec["sha256"] === "string" ? rec["sha256"].trim().toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/u.test(sha)) {
    return { inputsHash: "", ok: false, reason: "构建信息缺少有效的 sha256" };
  }
  const size = rec["size"];
  if (typeof size !== "number" || !Number.isInteger(size) || size < 0) {
    return { inputsHash: "", ok: false, reason: "构建信息缺少有效的 size" };
  }
  const inputsHash = typeof rec["inputs_hash"] === "string" ? rec["inputs_hash"].trim() : "";
  /** @type {string[]} */
  const mismatches = [];
  if (sha !== actual.exeSha256.toLowerCase()) {
    mismatches.push(
      `sha256 与构建信息不一致（清单 ${sha.slice(0, 12)}… / 实测 ${actual.exeSha256.slice(0, 12)}…）`,
    );
  }
  if (size !== actual.exeBytes) {
    mismatches.push(
      `大小与构建信息不一致（清单 ${String(size)} / 实测 ${String(actual.exeBytes)} 字节）`,
    );
  }
  if (mismatches.length > 0) {
    return { inputsHash, ok: false, reason: mismatches.join("；") };
  }
  return { inputsHash, ok: true, reason: "" };
}
