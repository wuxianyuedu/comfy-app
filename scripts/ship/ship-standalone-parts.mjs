import { CODE } from "./ship-core.mjs";
import { runBranches } from "./ship-branches.mjs";
import { runFindIssues } from "./ship-find-issues.mjs";

/**
 * 环境变量里没有 GitHub 令牌时，回落本机 `gh` CLI 的 keyring（`gh auth token`；
 * `gh auth status` 已认证的开发机直接复用，免得为了一格只读工具再配一份 env）。
 * 取不到（gh 不在 / 未认证）就原样返回 —— 那一格自己念「跳过」。
 *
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

/**
 * 「这一跑里人还点名了哪些动作」—— 只读动作的互斥守卫共用这一份清单（排掉自己那一条）。
 *
 * 为什么共用：`--diagnose` 与 `--stage-log` 是同一条纪律的两个入口（只读、一次只做一件），
 * 清单各抄一份的漂移形态是「新加一枚旗标时只补进其中一份」，于是那一跑会把两个动作
 * 一起接下来、屏幕上只念一个的结论。
 *
 * @param {ReturnType<typeof import("./ship-args.mjs").parseArgs>} opt 解析结果
 * @param {string} self 这一条自己的键名（不进自己那份清单）
 * @returns {string[]} 点名的旗标（人读形态）
 */
export function namedActions(opt, self) {
  /** @type {Array<[string, unknown, string]>} */
  const table = [
    ["whoami", opt.whoami, "--whoami"],
    ["diagnose", opt.diagnose, "--diagnose"],
    ["stageLog", opt.stageLog, "--stage-log"],
    ["ghLogs", opt.ghLogs, "--gh-logs"],
    ["ghPrs", opt.ghPrs, "--gh-prs"],
    ["merge", opt.merge, "--merge"],
    ["closeIssue", opt.closeIssue, "--close-issue"],
    ["cleanBranch", opt.cleanBranch, "--clean-branch"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["branch", opt.branch !== null && opt.branch !== undefined, "--branch"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["message", opt.message !== null && opt.message !== undefined, "--message"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["messageFile", opt.messageFile !== null && opt.messageFile !== undefined, "--message-file"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["title", opt.title !== null && opt.title !== undefined, "--title"],
    ["add", opt.adds.length > 0, "--add"],
    ["allowStaged", opt.allowStaged === true, "--allow-staged"],
    ["only", opt.only, "--only"],
    ["reap", opt.reap, "--reap"],
    [
      "mode",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      (opt.mode !== null && opt.mode !== undefined) || (opt.modeBad ?? []).length > 0,
      "--mode",
    ],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["claim", opt.claim !== null && opt.claim !== undefined, "--claim"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["release", opt.release !== null && opt.release !== undefined, "--release"],
    ["claims", opt.claims, "--claims"],
    ["branches", opt.branches, "--branches"],
    ["status", opt.status, "--status"],
    ["result", opt.result, "--result"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["fetchIssue", opt.fetchIssue !== null && opt.fetchIssue !== undefined, "--fetch-issue"],
    [
      "screenshotReply",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      (opt.screenshotReply !== null && opt.screenshotReply !== undefined) ||
        opt.screenshotReplyBad.length > 0,
      "--screenshot-reply",
    ],
    [
      "findIssues",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      (opt.findIssues !== null && opt.findIssues !== undefined) || opt.findIssuesBad.length > 0,
      "--find-issues",
    ],
    [
      "newIssue",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      (opt.newIssue !== null && opt.newIssue !== undefined) || opt.newIssueBad.length > 0,
      "--new-issue",
    ],
    [
      "comment",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      (opt.comment !== null && opt.comment !== undefined) || opt.commentBad.length > 0,
      "--comment",
    ],
    [
      "editIssue",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      (opt.editIssue !== null && opt.editIssue !== undefined) || opt.editIssueBad.length > 0,
      "--edit-issue",
    ],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ["bodyFile", opt.bodyFile !== null && opt.bodyFile !== undefined, "--body-file"],
    /* `--pr-body-file` 是主流程那一段的输入（建 / 复用 PR 时注入正文），只读那几条
     * 动作没有执行者 —— 与其它主流程旗标同一档：不静默收下。 */
    ["prBodyFile", opt.prBodyFile !== null, "--pr-body-file"],
    ["rerunCi", opt.rerunCi, "--rerun-ci"],
  ];
  return table.filter(([key, on]) => on && key !== self).map(([, , label]) => label);
}

/**
 * 分支落地读数动作：只读、一次只做一件，不许和显式动作同行。
 *
 * @param {{
 *   opt: ReturnType<typeof import("./ship-args.mjs").parseArgs>,
 *   run: (cmd: string, args: string[]) => import("./ship-exec.mjs").ExecResult,
 *   log: (s: string) => void,
 *   settle: (codes: number[]) => number,
 *   slug: string | null,
 *   up: {remote: string | null, base: string | null, source: string},
 * }} io
 * @returns {{ handled: true, code: number }}
 */
export function handleBranchesAction({ opt, run, log, settle, slug, up }) {
  const withAction = [
    opt.merge ? "--merge" : null,
    opt.cleanBranch ? "--clean-branch" : null,
    opt.reap ? "--reap" : null,
    opt.rerunCi ? "--rerun-ci" : null,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    opt.claim === null || opt.claim === undefined ? null : "--claim",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    opt.release === null || opt.release === undefined ? null : "--release",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    opt.newIssue === null || opt.newIssue === undefined ? null : "--new-issue",
    opt.adds.length > 0 ? "--add" : null,
    opt.allowStaged === true ? "--allow-staged" : null,
    opt.claims ? "--claims" : null,
    opt.whoami ? "--whoami" : null,
    opt.only ? "--only" : null,
  ].filter(Boolean);
  if (withAction.length > 0) {
    log(
      `[ship] [ERROR] --branches 是只读读数，不能和 ${withAction.join(" / ")} 同行 —— ` +
        `要删请逐条点名，或把 --branches 单独跑一遍再决定。`,
    );
    return { handled: true, code: CODE.NOT_RUN };
  }
  return {
    handled: true,
    code: settle([
      runBranches({
        run,
        log,
        slug,
        remote: up.remote ?? "origin",
        trunk: up.base ?? "master",
      }),
    ]),
  };
}

/**
 * 查重单的只读入口。
 *
 * @param {{
 *   opt: ReturnType<typeof import("./ship-args.mjs").parseArgs>,
 *   cnbOk: boolean,
 *   slug: string | null,
 *   run: (cmd: string, args: string[]) => import("./ship-exec.mjs").ExecResult,
 *   log: (s: string) => void,
 *   settle: (codes: number[]) => number,
 * }} io
 * @returns {{ handled: true, code: number }}
 */
export function handleFindIssuesAction({ opt, cnbOk, slug, run, log, settle }) {
  const clashes = namedActions(opt, "findIssues");
  if (clashes.length > 0) {
    log(`[ship] [ERROR] --find-issues 只读、一次只做一件：不与 ${clashes.join(" / ")} 同跑。`);
    return { handled: true, code: CODE.NOT_RUN };
  }
  if (opt.findIssuesBad.length > 0 || opt.findIssues === null) {
    log(
      `[ship] [ERROR] --find-issues 收的是关键词（自由文本）：${opt.findIssuesBad.join(" / ") || "(缺关键词)"} ⇒ 这一格没有结论。`,
    );
    return { handled: true, code: CODE.NOT_RUN };
  }
  if (!cnbOk || !slug) {
    log(`[find-issues] 没有执行者（${cnbOk ? "仓库 slug 取不到" : "cnb 不在"}）⇒ 没有结论。`);
    return { handled: true, code: CODE.NOT_RUN };
  }
  return {
    handled: true,
    code: settle([
      runFindIssues({
        run,
        log,
        slug,
        keyword: opt.findIssues,
        state: opt.findState ?? "all",
        label: opt.findLabel,
      }),
    ]),
  };
}
