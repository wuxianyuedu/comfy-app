#!/usr/bin/env node
/**
 * `ci-ga-verdict-judge.mjs` —— `api_trigger_ga_verdict` 那条回调 build 的**唯一判定口径**
 * （ISSUE #6369）。
 *
 * ## 它替掉的是哪一段
 *
 * 这条流水线带 `git.enable: false`（绑预合并 sha 必须关检出，否则 clone 服务只 fetch
 * master、`checkout` 直接 `fatal: reference is not a tree`），工作区里**没有仓库代码**，
 * 所以判定逻辑一直内联在 `.cnb.yml` 的 `GA 结论判定` stage script 里。内联那段能打印
 * `sha_check` / `target_check` 两份身份读数，却**只打印、不承重**：`role=callback` 分支
 * 只看 `GA_VERDICT` 就折退码，于是任何一笔送进来的 `failure` 都会把这一跑判红 ——
 * 哪怕它绑的是**另一张 PR、另一笔 sha**（#6365 现场：`pr=6367` 的 `conclusion=failure`
 * 被送进了 #6365 的结论回读格）。
 *
 * 修法不是「再写一份判定」，而是让同一份判定有**两个执行者**：本文件是 Node 侧那份
 * （可测、可单独跑），`.cnb.yml` 里内联的 sh 是另一份。两份逐字同形这件事由
 * `tests/ci-ga-verdict-judge.test.ts` 钉住 —— 它把 `.cnb.yml` 的 script 抽出来，拿同一批
 * 输入喂给两份实现，逐行比 `src` / 日志 / 退码。改一边不改另一边，当场红。
 *
 * ## 三态（fail-closed，一个字没改）
 *
 * `0` = `role=callback` **且**回调与这一跑同源、`GA_VERDICT` 是绿词；
 * `1` = 同源但结论是红词 / 缺席；
 * `2` = 没判过 —— 前提不全、角色不对、或**回调不同源**。
 *
 * 「不同源」必须落 `2` 而不是 `1`：那条结论**不是本跑判了什么**，把它折成红等于拿
 * 别人的判决拦本 PR 的合（#6369），折成绿则是拿别人的绿放行（更坏）。所以它和
 * 「GA 还没送回来」是同一档：没结论，继续等下一个正确回调。
 *
 * 并入 `2` 的是两种形态：
 *   · `sha_check=mismatch` —— `GA_CALLBACK_SHA`（本 build 绑的 sha）与 `CNB_COMMIT`
 *     都非空且不相等；
 *   · `pr_check=mismatch` —— `GA_PR_NUMBER` 与平台注入的 `CNB_PULL_REQUEST_IID`
 *     都非空且不相等。这一条是 #6365 现场缺的那一格：那一跑 `sha_check` 也 match
 *     （回调绑的 sha 就是那条回调 build 的 sha，本来就是同一条 build 的读数），
 *     能把它和本 PR 分开的只有 PR 号。
 *
 * ## 用法
 *
 * ```text
 * node scripts/ci/ci-ga-verdict-judge.mjs            # 读 process.env（线上形态）
 * ```
 *
 * 退出码即三态。**日志全 ASCII**：这条 stage 曾经跑在 PowerShell 宿主上，现在是平台池
 * 的 `sh` 容器 —— 两种宿主都别赌编码。
 */
import path from "node:path";
import process from "node:process";

/** 绿词（有放行含义的结论）。其余一律折成红 —— 与 `verdictFromConclusion()` 同源口径。 */
const GREEN_VERDICTS = new Set(["success", "neutral", "skipped"]);

/**
 * 未判定词（ISSUE #6546）：GA 那一跑是**被后来的一跑取代 / 取消**，不是判据红。
 *
 * 现场（PR #6532）：`test-gates` 的 result 是 `cancelled`，受影响用例 5 块全部 `exit 0`
 * —— 一条断言都没红，而旧口径把它折成 failure，CNB 侧「被取代」与「判据红」长得一样，
 * 读者要翻一份 284KB 的 GA 日志才发现没红任何东西。折 `2`（没判过）而不是 `1`：
 * 它既不该放行（没跑完），也不该冒充判据红。
 */
const UNKNOWN_VERDICTS = new Set(["unknown", "cancelled"]);

/** 本 build 的绑定 sha 与平台 `CNB_COMMIT` 的比对（`match` / `mismatch`；缺一边就比不了）。 */
const SHA_MATCH = "match";
const SHA_MISMATCH = "mismatch";

/**
 * 「本 build 该挂在哪笔预合并 sha 上」的六态（#6218 / #6240）。
 *
 * 前三种「两边都有值、比得出来」，后三种「比不了」—— 后三种指向**不同的下一步**，
 * 不能合成一个 `unbound`：`no-sha` / `unbound` 是派发侧没带 sha（去核 GA 收尾 job），
 * `merge-env-absent` 是平台形态（这一档不注入 `CNB_PULL_REQUEST_*`）。
 */
const NO_SHA = "no-sha";
const UNBOUND = "unbound";
const MERGE_ENV_ABSENT = "merge-env-absent";
const BOUND = "bound";
const OTHER_SHA = "other-sha";

/** PR 号的同源判定（这一格是 #6369 补的：此前只有 sha 那一半）。
 *  与 `SHA_MATCH` / `SHA_MISMATCH` 共用同一组词 —— 日志里两者都是 `_check=` 的读数。 */
const PR_MISMATCH = SHA_MISMATCH;

/**
 * 三态退码。与 `scripts/ci/ci-github-mirror-push.mjs` 的 `CODE` 并存一处口径：
 * 这里不 import 它 —— 那个模块是镜像格用的（带平台请求层），而这一条 build 只做 env
 * 折叠，多拉一份依赖只是给 `git.enable: false` 的场景添一处加载面。
 */
export const JUDGE_CODE = Object.freeze({ OK: 0, FAIL: 1, NO_FACT: 2 });

/**
 * 把环境变量归一成去空白的字符串（缺席 / 非字符串 ⇒ 空串）。
 *
 * `sh` 那边是 `${VAR:-}` —— 两者的差别只在「变量存在但是数字」这种形态，而这条
 * build 的 env 全是模型塞进来的字符串，逐字对得上。
 *
 * @param {unknown} value 原值
 * @returns {string} 归一后的字符串
 */
function envText(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 两串比对：任一侧为空 ⇒ 「比不了」，落 `match`（**不作恶**）。
 *
 * 为什么「比不了」不是 `mismatch`：这一档的平台形态本来就不注入 `CNB_PULL_REQUEST_*`
 * （#6218 实测），拿「环境里没有」去判「不同源」会把**每一跑**都判成不同源，于是
 * 回调格永远退 2、PR 永远出不了结论 —— 那不是收紧，是整条判决链断掉。
 *
 * @param {string} left 本 build 的读数
 * @param {string} right 平台注入的读数
 * @returns {string} `match` / `mismatch`
 */
function sameValue(left, right) {
  if (left === "" || right === "") {
    return SHA_MATCH;
  }
  return left === right ? SHA_MATCH : SHA_MISMATCH;
}

/**
 * 「本 build 该挂在哪笔预合并 sha 上」（六态，逐字对 `.cnb.yml` 内联那段）。
 *
 * @param {{sha: string, mergeSha: string}} io 本 build 的绑定 sha、平台注入的预合并 sha
 * @returns {string} 六态之一
 */
export function targetCheck({ mergeSha, sha }) {
  if (sha === "" && mergeSha === "") {
    return NO_SHA;
  }
  if (sha === "") {
    return UNBOUND;
  }
  if (mergeSha === "") {
    return MERGE_ENV_ABSENT;
  }
  return sha === mergeSha ? BOUND : OTHER_SHA;
}

/**
 * 把一份 env 折成判定结果（纯函数：日志行 + 退码）。
 *
 * 日志顺序与 `.cnb.yml` 内联那段逐行同形，新增的只有 `pr_check=` 那一段读数 ——
 * 它在 `pr` 与平台那枚都对得上 / 都对不上时才值得念，所以不占新的一行。
 *
 * @param {Record<string, string | undefined>} env 回调 build 的环境变量
 * @returns {{code: number, lines: string[]}} 三态退码与逐行日志
 */
export function judgeVerdict(env) {
  const role = envText(env["GA_ROLE"]);
  const sha = envText(env["GA_CALLBACK_SHA"]);
  const pr = envText(env["GA_PR_NUMBER"]);
  const cnbSha = envText(env["CNB_COMMIT"]);
  const mergeSha = envText(env["CNB_PULL_REQUEST_MERGE_SHA"]);
  /* #6369：本 PR 的号（平台注入）。与 `mergeSha` 同一族「PR 建上才有」的变量 ——
   * 缺席时同上，pr_check 落 match（比不了），不作恶。 */
  const cnbPr = envText(env["CNB_PULL_REQUEST_IID"]);
  const short = sha.slice(0, 8);
  const cnbShort = cnbSha.slice(0, 8);
  const mergeShort = mergeSha.slice(0, 8);
  const target = targetCheck({ mergeSha, sha });
  const shaCheck = sameValue(sha, cnbSha);
  const prCheck = sameValue(pr, cnbPr);
  const lines = [
    `[ga-verdict] callback sha=${sha} (short=${short}) pr=${pr} role=${role}`,
    `[ga-verdict] callback cnb_commit=${cnbSha} (short=${cnbShort}) sha_check=${shaCheck}`,
    `[ga-verdict] callback merge_sha=${mergeSha} (short=${mergeShort}) pr=${pr} target_pr=${pr} target_check=${target}`,
    `[ga-verdict] callback cnb_pr=${cnbPr} pr_check=${prCheck}`,
    /* 回调**自报的身份**（ISSUE #6452）：这一行是回读格在「没有构建历史读权」时唯一
     * 拿得到的归属证据 —— 它读的是本 build 自己的日志（`get-build-stage`，
     * `repo-cnb-trigger:r`，正是派发那一跳用的那枚），而 `.cnb.yml` 的内联 sh 与这里
     * 逐行同形（对拍见 `tests/ci-ga-verdict-judge.test.ts`）。平台不让我们写 status 的
     * `description`（实测回读到的仍是回调 build 自己的终态摘要），别再试第二次。 */
    /* ⚠️ 自报行**一行一条、`sha=` 在前**（ISSUE #6480 现场）：`.cnb.yml` 那边是
     * `echo "[ga-verdict] callback self sha=$sha pr=$pr"`，而 `echo` 内建不解释 `\n`
     * —— 旧写法在那边原样落成**一行字面量**（`\n` 与 `sha=` 的位置都不对），两份
     * 从来不同形，而回读格的正则要「`sha=<40位>` 与 `pr=` 同一行、`sha=` 在前」⇒
     * 线上那份恒认不出自报身份。现在两份都只打一行，形状逐字相同。 */
    `[ga-verdict] callback self sha=${sha} pr=${pr}`,
  ];
  /* `merge-env-absent` 的**处置**（ISSUE #6548）：此前这一档只念状态名、停在「比不了」，
   * 读者拿不到下一步。它的实情是平台形态 —— `api_trigger*` 这一档不注入
   * `CNB_PULL_REQUEST_*`，而**本 build 的绑定 sha 就是派发时写进去的预合并 sha**，
   * 本身就是权威归属键（回读格「按本跑 sha 定向枚举」用的正是同一枚）。
   * 所以这里明确：不是缺证据、不需要补什么，判决照常按绑定 sha 走。
   * 与 `.cnb.yml` 内联那段逐行同形（对拍见 `tests/ci-ga-verdict-judge.test.ts`）。 */
  if (target === MERGE_ENV_ABSENT) {
    lines.push(
      "[ga-verdict] target disposition: merge-env-absent -> bound sha is authoritative, readout enumerates callbacks by GA_CALLBACK_SHA (no action here)",
    );
  }
  if (role !== "callback") {
    lines.push("[ga-verdict] role is not callback, inconclusive (not a pass)");
    return { code: JUDGE_CODE.NO_FACT, lines };
  }
  /* 同源校验（ISSUE #6369）：这一格的读数**只对本跑有意义**。不同源 ⇒ 没结论（2），
   * 且点名「收到的是哪一笔」，让「等下一个正确回调」成为可判的下一步 ——
   * 折红会把别人的失败算到本 PR 头上，折绿则是更坏的放行。 */
  const mismatch = [
    shaCheck === SHA_MISMATCH ? `sha(${short} != ${cnbShort})` : "",
    prCheck === PR_MISMATCH ? `pr(${pr} != ${cnbPr})` : "",
  ].filter(Boolean);
  if (mismatch.length > 0) {
    lines.push(
      `[ga-verdict] callback not of this run: ${mismatch.join(" ")} ` +
        `-> inconclusive (not a pass), wait for this run's callback`,
    );
    return { code: JUDGE_CODE.NO_FACT, lines };
  }
  const verdict = envText(env["GA_VERDICT"]).toLowerCase();
  if (GREEN_VERDICTS.has(verdict)) {
    lines.push(`[ga-verdict] callback conclusion=${verdict} sha=${short} -> success`);
    return { code: JUDGE_CODE.OK, lines };
  }
  /* 被取代 / 取消（ISSUE #6546）：折 `2`（没判过），话术点名「不是判据红」。
   * 与 `.cnb.yml` 内联那段的 `unknown | cancelled` 分支逐行同形（对拍见
   * `tests/ci-ga-verdict-judge.test.ts`）。 */
  if (UNKNOWN_VERDICTS.has(verdict)) {
    lines.push(
      `[ga-verdict] callback conclusion=${verdict} sha=${short} -> inconclusive (superseded/cancelled, not a red assertion)`,
    );
    return { code: JUDGE_CODE.NO_FACT, lines };
  }
  lines.push(`[ga-verdict] callback conclusion=${verdict} sha=${short} -> failure`);
  return { code: JUDGE_CODE.FAIL, lines };
}

/**
 * 主流程：判一次、把日志逐行打出去、返回三态。
 *
 * @param {{env?: Record<string, string | undefined>, log?: (line: string) => void}} io
 * @returns {number} 0 / 1 / 2
 */
export function main(io = {}) {
  const log =
    io.log ??
    ((line) => {
      console.log(line);
    });
  const { code, lines } = judgeVerdict(io.env ?? process.env);
  for (const line of lines) {
    log(line);
  }
  return code;
}

const invokedDirectly =
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (invokedDirectly) {
  process.exitCode = main();
}
