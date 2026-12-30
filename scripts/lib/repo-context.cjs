/**
 * 一轮门禁检查共享的仓库上下文快照。
 *
 * 由钩子 / 合并前编排在建好本轮环境后生成一次，后续各判据只读同一份 JSON：
 * 被跟踪文件清单、暂存改动面与合并态信息。快照根不匹配或文件缺失时调用方回落
 * 原路径，因此单独跑某条判据时行为不变。
 */
const fs = require("node:fs");
const path = require("node:path");

const procStats = require("./proc/stats.cjs");

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_NAME = "repo-context.json";
/** @type {Map<string, {mtimeMs: number, size: number, snapshot: Record<string, unknown>}>} */
const snapshotCache = new Map();

/** @param {string} input */
function normalizeRoot(input) {
  try {
    const real = fs.realpathSync(input);
    return (process.platform === "win32" ? real.toLowerCase() : real).replaceAll("\\", "/");
  } catch {
    const resolved = path.resolve(input);
    return (process.platform === "win32" ? resolved.toLowerCase() : resolved).replaceAll("\\", "/");
  }
}

/** @param {string} stdout */
function splitNul(stdout) {
  return stdout
    .split("\0")
    .filter((item) => item !== "")
    .map((item) => item.replaceAll("\\", "/"));
}

/**
 * 生成快照（一次取齐全仓文件清单、暂存面与合并态）。
 * @param {{cwd?: string, out: string, timeoutMs?: number}} options
 */
async function prepareRepoContext({ cwd = process.cwd(), out, timeoutMs = 30_000 }) {
  const { mapLimit, runProcess } = await import("./proc/index.mjs");
  const root = path.resolve(cwd);
  const gitBase = ["-c", "core.quotePath=false"];
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
  const results = await mapLimit(
    [
      { key: "tracked", args: [...gitBase, "ls-files", "-z"] },
      { key: "staged", args: [...gitBase, "diff", "--cached", "--name-only", "-z"] },
      { key: "mergeHead", args: ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"] },
    ],
    2,
    (task) =>
      runProcess("git", task.args, {
        cwd: root,
        env,
        timeoutMs,
        maxOutputBytes: 64 * 1024 * 1024,
      }),
  );
  const [tracked, staged, merge] = results;
  if (!tracked?.ok || !staged?.ok) {
    return {
      ok: false,
      reason: `读取仓库上下文失败：${tracked?.ok ? "" : `ls-files ${tracked?.stderr || "失败"}`} ${
        staged?.ok ? "" : `diff --cached ${staged?.stderr || "失败"}`
      }`.trim(),
    };
  }
  const rawStagedFiles = splitNul(staged.stdout);
  let files = rawStagedFiles;
  let mergeNarrowed = false;
  const mergeHead = merge?.ok ? merge.stdout.trim() : "";
  if (mergeHead) {
    const narrowed = await mapLimit(
      [
        [...gitBase, "diff", "--cached", mergeHead, "--name-only", "-z"],
        [...gitBase, "diff", mergeHead, "--name-only", "-z"],
      ],
      2,
      (args) =>
        runProcess("git", args, {
          cwd: root,
          env,
          timeoutMs,
          maxOutputBytes: 64 * 1024 * 1024,
        }),
    );
    const [narrowedLeft, narrowedRight] = narrowed;
    if (!narrowedLeft?.ok || !narrowedRight?.ok) {
      return { ok: false, reason: "合并态收窄读取失败" };
    }
    files = [...new Set([...splitNul(narrowedLeft.stdout), ...splitNul(narrowedRight.stdout)])];
    mergeNarrowed = true;
  }
  const snapshot = {
    version: SNAPSHOT_VERSION,
    root: normalizeRoot(root),
    createdAt: new Date().toISOString(),
    mergeHead: mergeHead || null,
    trackedFiles: splitNul(tracked.stdout),
    stagedFiles: files,
    stagedRawCount: rawStagedFiles.length,
    mergeNarrowed,
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(snapshot)}\n`, "utf8");
  return { ok: true, snapshot, out };
}

/** @param {string} file */
function readSnapshot(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  const entry = snapshotCache.get(file);
  if (entry && entry.mtimeMs === stat.mtimeMs && entry.size === stat.size) {
    return entry.snapshot;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.version !== SNAPSHOT_VERSION ||
      typeof parsed.root !== "string" ||
      !Array.isArray(parsed.trackedFiles) ||
      !Array.isArray(parsed.stagedFiles)
    ) {
      return null;
    }
    snapshotCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, snapshot: parsed });
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @param {string} [root]
 * @param {Record<string, string | undefined>} [env]
 */
function snapshotForRoot(root = process.cwd(), env = process.env) {
  const explicit = env["COMFY_REPO_CONTEXT"];
  const logd = env["LOGD"];
  const file =
    typeof explicit === "string" && explicit.trim() !== ""
      ? explicit
      : typeof logd === "string" && logd.trim() !== ""
        ? path.join(logd, SNAPSHOT_NAME)
        : "";
  if (!file) {
    return null;
  }
  const snapshot = readSnapshot(file);
  if (!snapshot || snapshot.root !== normalizeRoot(root)) {
    return null;
  }
  return snapshot;
}

/**
 * 共享的全仓被跟踪路径；没有可用快照返回 null（调用方回落原路径）。
 * @param {string} [root]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[] | null}
 */
function getTrackedFiles(root = process.cwd(), env = process.env) {
  const snapshot = snapshotForRoot(root, env);
  if (!snapshot) {
    return null;
  }
  procStats.noteReuse("git ls-files", 1);
  return snapshot.trackedFiles;
}

/**
 * 共享的本次提交判决面；没有可用快照返回 null。
 * @param {string} [root]
 * @param {Record<string, string | undefined>} [env]
 * @returns {{files: string[], rawCount: number, mergeNarrowed: boolean} | null}
 */
function getCommitFace(root = process.cwd(), env = process.env) {
  const snapshot = snapshotForRoot(root, env);
  if (!snapshot) {
    return null;
  }
  procStats.noteReuse("git diff --cached", 1);
  return {
    files: snapshot.stagedFiles,
    rawCount: Number(snapshot.stagedRawCount) || 0,
    mergeNarrowed: snapshot.mergeNarrowed === true,
  };
}

/**
 * 共享的被跟踪路径成员判断；没有可用快照返回 null。
 * @param {string} root
 * @param {string} rel
 * @returns {boolean | null}
 */
function isTrackedPath(root, rel) {
  const shared = getTrackedFiles(root);
  if (!shared) {
    return null;
  }
  return shared.includes(rel.replaceAll("\\", "/"));
}

/**
 * 共享的 MERGE_HEAD 读数；无快照或非合并态返回 null，快照不可用返回 undefined。
 * @param {string} [root]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null | undefined}
 */
function getMergeHead(root = process.cwd(), env = process.env) {
  const snapshot = snapshotForRoot(root, env);
  if (!snapshot) {
    return undefined;
  }
  procStats.noteReuse("git rev-parse MERGE_HEAD", 1);
  return typeof snapshot.mergeHead === "string" && snapshot.mergeHead ? snapshot.mergeHead : null;
}

/** 清空进程内快照缓存（测试用）。 */
function resetSnapshotCache() {
  snapshotCache.clear();
}

module.exports = {
  SNAPSHOT_VERSION,
  prepareRepoContext,
  snapshotForRoot,
  getTrackedFiles,
  getCommitFace,
  getMergeHead,
  isTrackedPath,
  resetSnapshotCache,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const outIndex = argv.indexOf("--out");
  const cwdIndex = argv.indexOf("--cwd");
  const out = outIndex === -1 ? "" : argv[outIndex + 1];
  const cwd = cwdIndex === -1 ? process.cwd() : argv[cwdIndex + 1];
  if (argv[0] !== "prepare" || !out) {
    process.stderr.write(
      "用法：node scripts/lib/repo-context.cjs prepare --out <path> [--cwd <dir>]\n",
    );
    process.exitCode = 2;
  } else {
    /** @param {unknown} error */
    const fail = (error) => {
      process.stderr.write(
        `[repo-context] ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 2;
    };
    prepareRepoContext({ cwd: cwd ?? process.cwd(), out })
      .then((result) => {
        if (!result.ok) {
          process.stderr.write(`[repo-context] ${result.reason}\n`);
          process.exitCode = 2;
          return;
        }
        process.stdout.write(`[repo-context] 已生成 ${out}\n`);
      })
      .catch(fail);
  }
}
