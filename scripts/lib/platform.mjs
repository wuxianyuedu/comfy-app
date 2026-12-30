/**
 * scripts/lib/platform.mjs — 平台/宿主判断的脚本侧出口（＃7918）。
 *
 * 可执行件解析仍由 `src/lib/process` 那一份唯一实现负责，本模块只转出，
 * 不在脚本侧再造第二套 Windows / pnpm 判断。
 */
export {
  commandInvocation,
  executableExts,
  executableKind,
  isWindows,
  pnpmInvocation,
  powershellHost,
  usableCommand,
  whichCommand,
} from "../launcher-core/shell.mjs";

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isCiEnvironment(env = process.env) {
  return env["CI"] === "1" || env["CI"] === "true" || Boolean(env["CNB_BUILD_ID"]);
}

/**
 * @returns {NodeJS.Platform}
 */
export function currentPlatform() {
  return process.platform;
}
