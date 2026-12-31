/**
 * `ci-dependency-update-git.mjs` —— 依赖升级候选的 git 命令面：执行子进程、切基线分支、
 * 提交并推回 CNB 源库。拆出编排层是为了守住基础设施层文件长度棘轮（§12.6 R5）。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

/* 住在 `pnpm-resolve.ts`（`executable-resolve.ts` 不再转出，见那里的说明）；跨宿主叶子，`.ts` 必写。 */
import { resolveCommandInvocation } from "../../src/lib/process/pnpm-resolve.ts";

/** 本仓检出根（`scripts/` 的上一层）—— 所有命令与 git 子进程在这里跑。 */
const ROOT = path.resolve(import.meta.dirname, "../..");

/** GitHub 托管 runner 没有全局 git 身份；提交时显式带上固定 bot 身份。 */
const COMMIT_IDENTITY = [
  "-c",
  "user.name=github-actions[bot]",
  "-c",
  "user.email=41898282+github-actions[bot]@users.noreply.github.com",
];

/**
 * 跑一条命令，返回 stdout+stderr 与退码（不抛错：非零本身就是读数）。
 *
 * 参数一律走数组、**不开 shell**（`spawn-shell-scan.mjs` 那条判据守的就是这件事）。
 * 而「不开 shell 怎么在 Windows 上起得动」由 `resolveCommandInvocation` 的
 * `mjsBinRoot` 那一跳回答：`pnpm` / `git` 在 Windows 上命中的是
 * `.CMD` 垫片 —— Node 直起批处理是 `EINVAL`（规范 §2.1.1 的实测，与 Node 版本无关），
 * 所以先问 `node_modules/.bin` 里那份垫片「它指向哪儿」，拿到包真身的 JS 入口就用
 * `process.execPath` 起。解析不到（`cargo` 这类原生可执行文件、或在 PATH 上的 git）
 * 就照原样起这个名字 —— **不退回 `shell: true`**。
 *
 * @param {string} command 命令
 * @param {string[]} args 参数
 * @param {string} cwd 工作目录
 * @returns {{status: number, output: string}}
 */
export function run(command, args, cwd) {
  const invocation = resolveCommandInvocation(command, args, {
    probeArgs: [],
    mjsBinRoot: ROOT,
  });
  const done = spawnSync(invocation.command, invocation.args, {
    cwd,
    encoding: "utf8",
    timeout: 10 * 60_000,
  });
  return {
    status: done.status ?? -1,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    output: `${done.stdout ?? ""}${done.stderr ?? ""}`,
  };
}

/**
 * 从基线提交切出（或重置）这一组的分支；必须在下手改 package.json / 锁文件之前做，
 * 否则上一组已提交的分支上留着工作区改动，checkout 会被 git 拒绝。
 * @param {string} branch 分支名
 * @param {string} baseSha 基线提交
 * @returns {{ok: true} | {ok: false, detail: string}}
 */
export function checkoutBranch(branch, baseSha) {
  const done = run("git", ["checkout", "-B", branch, baseSha], process.cwd());
  if (done.status === 0) {
    return { ok: true };
  }
  return {
    ok: false,
    detail: `git checkout 退 ${String(done.status)}：${done.output.trim().slice(-600)}`,
  };
}

/**
 * 在这棵检出上提交改动并推到 CNB 源库。
 *
 * 推送地址显式取 CNB（不能用 `origin`）：GitHub Actions 检出的 `origin` 是镜像仓，
 * 令牌也不进 URL / remote 配置，只经 `git -c http.extraHeader=…` 传给 CNB。
 *
 * @param {string} branch 分支名
 * @param {string[]} files 这一笔要提交的路径（逐个点名，不 `git add -A`）
 * @param {{empty?: boolean | undefined, token: string, slug: string, log: (line: string) => void}} input `empty` = 只推一笔空提交（重试那一跳）；`token` 推分支令牌（`repo-code:rw`）；`slug` CNB 源库坐标（`组织/仓库`）；`log` 日志输出
 * @returns {{ok: true} | {ok: false, detail: string}}
 */
export function pushBranch(branch, files, input) {
  const repoRoot = process.cwd();
  const { empty = false, token, slug, log } = input;
  const pushUrl = `https://cnb.cool/${slug}.git`;
  /** @type {Array<[string, string[]]>} */
  const steps = empty
    ? [
        ["commit", ["--allow-empty", "-m", `chore(deps): 重对齐 ${branch}`]],
        ["push", ["--force", pushUrl, `HEAD:refs/heads/${branch}`]],
      ]
    : [
        ["add", ["--", ...files]],
        [
          "commit",
          [
            "-m",
            `chore(deps): 依赖升级候选（${branch}）`,
            "-m",
            "由 .github/workflows/dependency-updates.yml 产出；只出候选，不自动合并。",
          ],
        ],
        ["push", ["--force", pushUrl, `HEAD:refs/heads/${branch}`]],
      ];
  for (const [verb, args] of steps) {
    const real =
      verb === "push"
        ? ["-c", `http.extraHeader=Authorization: Bearer ${token}`, verb, ...args]
        : verb === "commit"
          ? [...COMMIT_IDENTITY, verb, ...args]
          : [verb, ...args];
    const done = run("git", real, repoRoot);
    if (done.status !== 0) {
      return {
        ok: false,
        detail: `git ${verb} 退 ${String(done.status)}：${done.output.trim().slice(-600)}`,
      };
    }
  }
  log(`[deps] 已推 ${branch}`);
  return { ok: true };
}
