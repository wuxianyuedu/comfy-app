/**
 * 环境变量里没有 GitHub 令牌时，回落本机 `gh` CLI 的 keyring（`gh auth token`）。
 * 取不到（gh 不在 / 未认证）就原样返回 —— 调用方自己念「跳过」。
 */

/**
 * @param {Record<string, string | undefined>} env 进程环境
 * @param {(cmd: string, args: string[]) => {stdout: string, stderr: string, status: number, error: string | null}} run 执行者
 * @returns {Record<string, string | undefined>} 带令牌（或原样）的环境
 */
export function withGhKeyringToken(env, run) {
  try {
    const token = run("gh", ["auth", "token"]).stdout.trim();
    return token === "" ? env : { ...env, GITHUB_TOKEN: token };
  } catch {
    return env;
  }
}
