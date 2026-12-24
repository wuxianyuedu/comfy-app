import { currentBranchAndRemote, logParallelSessionAdvice, parsePorcelain } from "./ship-local.mjs";
import { logInstanceReading } from "./ship-reap.mjs";

/**
 * 本检出应用实例的读数入口（读不出来只念一句，不改退码）。
 *
 * @param {(s: string) => void} log
 * @param {(root: string) => Promise<{running?: boolean, pids?: number[], via?: string|null}>} readInstances
 * @param {string} root
 */
export async function logInstancesSafe(log, readInstances, root) {
  try {
    logInstanceReading(log, await readInstances(root));
  } catch (error) {
    log(
      `[ship] 本检出应用实例：读不出来（${error instanceof Error ? error.message : String(error)}）` +
        " ⇒ 这一格不构成结论，也不参与退码",
    );
  }
}

/**
 * 合并态复算的结论：判据自己退 1 = 真红（压 RED 并停手）；零失败 = 绿；
 * 其余（退出码取不到 / 判据退 2 = 它自己答「没有结论」）= 不压码。
 *
 * @param {Array<{ status: number | null }>} failures
 * @returns {"red" | "green" | null}
 */
export function mergeStateVerdict(failures) {
  if (failures.length === 0) {
    return "green";
  }
  return failures.some((f) => f.status === 1) ? "red" : null;
}

/**
 * 读取当前 HEAD / 工作树 / 分支碎片状态；在途碎片只进读数、不参与落地验真。
 *
 * @param {{
 *   run: (cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult,
 *   log: (s:string)=>void,
 *   baseRef: string | null,
 * }} ctx
 */
export function readWorktreeState({ run, log, baseRef }) {
  logParallelSessionAdvice({ run, log, ...currentBranchAndRemote(run) });
  const shaRes = run("git", ["rev-parse", "HEAD"]);
  const sha = shaRes.stdout.trim();
  const dirty = run("git", ["-c", "core.quotePath=false", "status", "--porcelain"]);
  const { staged, unstagedModified, untracked } = parsePorcelain(dirty.stdout);
  /* 「单 PR 单变更」数的是**这条分支相对上游带进来的**碎片。正确的面是**两者取并**：
   * 分支相对上游基线已提交的 + 还没提交的。 */
  const branchFragRes = baseRef
    ? run("git", [
        "-c",
        "core.quotePath=false",
        "diff",
        "--name-only",
        `${baseRef}...HEAD`,
        "--",
        "changelog.d",
      ])
    : { stdout: "" };
  const workFragRes = run("git", [
    "-c",
    "core.quotePath=false",
    "status",
    "--porcelain",
    "--",
    "changelog.d",
  ]);
  const frags = [
    ...new Set([
      ...branchFragRes.stdout
        .split("\n")
        .map((s) => s.trim())
        .filter((p) => p.endsWith(".md")),
      ...workFragRes.stdout
        .split("\n")
        .map((l) => l.slice(2).trim()) // `XY <path>`：前两列是状态位
        .filter((p) => p.endsWith(".md")),
    ]),
  ];
  /* 落地验真只认**本分支带进来的**碎片：工作区里可能躺着下一件差事的在途碎片
   * （未提交、不属于本分支），把它也算进「必须在合并提交里」会让并行工作的下一次
   * 合并被误判成「没验真」。分支侧 diff 是「这个 PR 带了什么」的权威面。 */
  const landableFrags = branchFragRes.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((p) => p.endsWith(".md"));
  const workOnlyFrags = frags.filter((p) => !landableFrags.includes(p));
  if (workOnlyFrags.length > 0) {
    log(
      `[ship] 在途碎片（工作区有、未随本分支落地 ⇒ 不参与合并验真）：${workOnlyFrags.join("、")}`,
    );
  }
  return { sha, staged, unstagedModified, untracked, frags, landableFrags };
}
