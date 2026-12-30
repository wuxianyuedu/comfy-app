/**
 * 「这份路径在不在当前树里」的统一读取：优先复用本轮仓库上下文快照，
 * 快照不可用时回落到既有 git 查询。
 */
const { spawnSync } = require("node:child_process");

const { resolveRepoRoot } = require("./git-dir.mjs");
const repoContext = require("./repo-context.cjs");

/** @type {boolean | null} */
let gitCheckoutCache = null;

/** @param {string} root */
function isGitCheckout(root) {
  gitCheckoutCache ??= resolveRepoRoot(root) !== null;
  return gitCheckoutCache;
}

/**
 * 路径在树上缺席（索引里没有它，或只在历史树上而没有磁盘文件）。
 * @param {string} root
 * @param {string} rel
 */
function absentFromTrackedTree(root, rel) {
  const tracked = repoContext.isTrackedPath(root, rel);
  if (tracked !== null) {
    return !tracked;
  }
  /* 夹具 / 非 git 目录没有「另一棵树」，回落老口径（照判陈旧）。 */
  if (!isGitCheckout(root)) {
    return false;
  }
  /* 先看这一轮的对象树上**认不认**这份路径（索引里有没有它）。 */
  const indexed = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "--error-unmatch", "--", rel],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  /* `git` 起不来 / 不是仓库（128 之类）：没有「另一棵树」可问 ⇒ 回落老口径。 */
  if (indexed.error || (indexed.status !== 0 && indexed.status !== 1)) {
    return false;
  }
  if (indexed.status !== 0) {
    /* 索引里也没有它 ⇒ 这份路径在这棵树上压根不存在。 */
    return true;
  }
  /* 索引里有它但磁盘没有 = 真删了（陈旧），不是缺席；用 --cached 区分并集语义。 */
  const cached = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "--cached", "--error-unmatch", "--", rel],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return cached.status !== 0;
}

module.exports = { isGitCheckout, absentFromTrackedTree };
