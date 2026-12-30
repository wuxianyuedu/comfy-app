import repoContext from "../lib/repo-context.cjs";

/**
 * `git ls-files` 走索引、不扫盘：未跟踪的临时文件不该进图。
 * 有共享快照时优先复用，否则回落调用方给的 git 执行器。
 * @param {string} root
 * @param {(args: string[]) => string | null} git
 * @returns {string[] | null}
 */
export function trackedPaths(root, git) {
  const shared = repoContext.getTrackedFiles(root);
  if (shared) {
    return shared;
  }
  /* `-c core.quotePath=false`：路径要原样（机制见 `scripts/lib/changed-scope.mjs`
   * 的文件头「口径 ④」）。转义过的路径在图里认不出来 ⇒ 按路径消费的用例会漏跑。 */
  const out = git(["-c", "core.quotePath=false", "ls-files"]);
  if (out === null) {
    return null;
  }
  return out
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}
