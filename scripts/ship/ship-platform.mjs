/**
 * ship-platform.mjs — `pnpm ship` 的**平台侧三段 + 分支清理**：建 / 复用 PR →
 * 出判决 → 显式合并并回读主干顶端（规范 §13.6 的阶段 3、5、6），以及阶段 8 的
 * 分支清理（远端与本地 ref 各问一次事实）。
 *
 * ── 为什么单独一件 ─────────────────────────────────────────────
 *
 * 这几段的共同点：它们**只经 `run` / `cnbJson` 与世界打交道**，自己不起进程、
 * 不写文件、不读 git 目录。所以整段可以在用例里用同一份假执行者跑完（见
 * `tests/ship.test.ts` 注入 `run` 的那一组）。而 `ship.mjs` 里剩下的 preflight /
 * commit / push 三段都摸的是**本检出**（HEAD、工作树、碎片、证明），两者混在
 * 一个函数里时，「加一个平台动作」就会把本地那几段的行数一起推过 900 硬闸。
 *
 * 阶段 4（轮询 build）在 `ship-poll.mjs`：它与这里三段**不是同一个变化方向** ——
 * 轮询跟着「一条 build 怎么被读、等多久才算没有结论」动，这里三段跟着「平台对我们
 * 动作的应答」动。拆点与那次 900 行硬闸的现场见该文件头（ISSUE #2258）。
 *
 * ── 本层的形状约定 ────────────────────────────────────────────
 *
 * 每个函数**返回结论，不改调用方的状态**：要么回一个 `CODE`（三态退出码之一），
 * 要么回 `{ number }` 这种中间事实（轮询那一份形状留在 `ship-poll.mjs`）。
 * 往 `codes` 里追加、以及退 0 时那句「结论：exit N」的收口，全留给编排入口 ——
 * 那样「哪一段跑了、各段结论是什么」只有一处记账，函数自己不抢着下总结论。
 *
 * 终态依旧只认两个原值：build 的 `data.status`、PR 的 `is_merged`（取自
 * `ship-core.mjs` 的那两个 reader）。本层一次也不自己判「绿不绿」。
 *
 * ⚠️ 「逐格读数优先于构建级状态」那一层（平台把「被取消」记成构建级 `error`）
 * 跟着轮询一起在 `ship-poll.mjs`；本层只按已分好的三态念结论（ISSUE #2158 第 2 条 /
 * 规范 §13.5.26）。
 */
import path from "node:path";
import { asArray } from "./ship-build.mjs";
import {
  classifyPrMergeable,
  CODE,
  codeTag,
  conflictAdviceLines,
  findPullForBranch,
  readPullCreateError,
  readPullVerdict,
} from "./ship-core.mjs";
import { findLandedPull, openScanReadout, scanPullPages } from "./ship-scan.mjs";
import { PR_ALREADY_OPEN_ERRCODE, readCreatedPullNumber } from "./ship-pull-reuse.mjs";
import { planCreateBody, updatePullBodyOnReuse, updatePullTitleOnReuse } from "./ship-pr-body.mjs";
import { diffBaseRef, pickTitle } from "./ship-title.mjs";
import { cnbJson, short } from "./ship-exec.mjs";
import { reportConflictStage, reportStage } from "./ship-stage.mjs";
import { DEV_HANDLE_ENV_KEY, handlerLabel, ticketReading } from "./ship-ticket.mjs";

export { mergeAndVerify, cleanupBranch } from "./ship-platform-parts.mjs";

/**
 * 编排入口注入给本层的执行面。
 *
 * @typedef {Object} PlatformIO
 * @property {(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult} run 外部命令执行者
 * @property {(s:string)=>void} log 输出通道（用例里指到数组）
 * @property {(name:string,text:string)=>string | null} mkTmp 写一份待回收的临时文件
 * @property {string} root 仓库根（PR 正文里读碎片原文要用）
 * @property {string} slug `org/repo`
 */

/**
 * 「远端叫什么、主干基线是哪条」那份解析结果。
 *
 * @typedef {Object} Upstream
 * @property {string | null} remote 远端名
 * @property {string | null} base 基线引用（如 `origin/master`）
 * @property {string} source 来源档位（`upstream` / `sole-remote` / `origin` / `none`）
 */

/**
 * 给 PR 补 `处理人:<短名>` 标签，并**独立回读**再下结论（ISSUE #2204）。
 *
 * `post-pull-labels` 的回执不算结论：issue 侧实测 `create-issue --labels` 不落地，
 * PR 侧同样只认 `list-pull-labels` 里看得见那个名字（与合并 / 关单同一条纪律）。
 *
 * 但它是**留痕读数，不是判据**：未配 handle、或平台没把标签落地，都不改退码 ——
 * 做成硬闸的后果与 #2175 同型（逼人随手填一个值，而假留痕比没留痕难查）。
 * 未配时把这一份检出的 `.env` 绝对路径与命令念出来：四份并行检出时，
 * 「去 `.env` 加一行」指不出是哪一份（#2186 的现场）。
 *
 * @param {{
 *   run: PlatformIO["run"],
 *   log: PlatformIO["log"],
 *   slug: string,
 *   number: any,
 *   handle: string | null | undefined,
 *   root: string,
 * }} ctx
 */
function stampHandlerLabel({ run, log, slug, number, handle, root }) {
  const label = handlerLabel(handle);
  if (!label) {
    log(
      `[ship] 取不到留痕短名 ⇒ PR #${number} 没有 \`处理人:\` 标签` +
        "（这一格是读数，不参与退码）。名字本来有取值链（`dev-handle.mjs`：人填的 → " +
        "`CNB_NPC_NAME` / `CNB_TOKEN_USER_NAME` → `git config user.name` → `cnb`），走到空只可能是" +
        `装配层没传；要人填就写 \`${path.join(root, ".env")}\` 那一行 \`${DEV_HANDLE_ENV_KEY}="<短名>"\`。` +
        " 再 `pnpm ship` 重跑会补上。",
    );
    return;
  }
  cnbJson(run, [
    "pulls",
    "post-pull-labels",
    "--repo",
    slug,
    "--number",
    String(number),
    "--labels",
    label,
    "-v",
  ]);
  const read = cnbJson(run, [
    "pulls",
    "list-pull-labels",
    "--repo",
    slug,
    "--number",
    String(number),
    "-v",
  ]);
  const names = read ? (asArray(read.json) ?? []).map((x) => String(x?.name ?? "")) : [];
  if (names.includes(label)) {
    log(`[ship] ✓ PR #${number} 标签 ${label} 已回读（list-pull-labels）`);
    return;
  }
  log(
    `[ship] PR #${number} 的标签 ${label} **没有落地证明**` +
      `（${read ? "回读里没有这个名字" : "回读没跑起来"}）⇒ 不念「已打上」；` +
      "这一格是读数、不改退码。手工补：",
  );
  log(`[ship]   cnb pulls post-pull-labels --repo ${slug} --number ${number} --labels ${label} -v`);
}

/**
 * 建 / 复用 PR 之后那一眼（ISSUE #3083）：这条 PR 是不是已经因为与 base 冲突而
 * **永远不会**被平台派生 CI。
 *
 * 为什么在这里读：冲突的 PR 平台不派生构建（#3075 现场），而冲突读数在建 PR 那一刻
 * 就能拿到 —— 等到轮询第一眼再看，是把「立刻能说的真因」推迟一拍，还押给「人刚好
 * 没给 --no-wait」。读到冲突就当场收口（调用方按「没跑起来」退 2），出口是人工解
 * 冲突：脚本不自动改代码（#3075 那类取舍要人判）。
 *
 * 读不到 / 缺键 ⇒ 按「未知」处理、**不拦**：缺读数不新增结论，轮询那一眼还会再看。
 * 同一眼顺带报「走到哪了」的 PR 身份（标题是**平台回读**的现标题；不为它发第二次 get-pull）。
 *
 * @param {{run: PlatformIO["run"], log: PlatformIO["log"], slug: string, number: any, baseRef: string | null, via: "新建" | "复用"}} ctx
 * @returns {boolean} true = 冲突（调用方按 `CODE.CONFLICT` 收口）
 */
function reportPullConflict({ run, log, slug, number, baseRef, via }) {
  const pr = cnbJson(run, ["pulls", "get-pull", "--repo", slug, "--number", String(number), "-v"]);
  const pv = pr ? readPullVerdict(pr.json) : null;
  if (!pv) {
    reportStage(log, `${via} PR`, { pr: number, title: "(回读没跑起来)" });
    log(
      "[ship] PR 可合并状态回读没跑起来（get-pull 取不到）⇒ 这一眼按「未知」处理，不拦：" +
        "缺读数不新增结论，轮询那一格还会再看。",
    );
    return false;
  }
  reportStage(log, `${via} PR`, { pr: number, title: pv.title || "(空)", state: pv.state });
  log(
    `[ship] PR #${number}：mergeable_state=${pv.mergeableState} blocked_on=${pv.blockedOn || "(无)"}`,
  );
  if (classifyPrMergeable(pv) !== "conflict") {
    return false;
  }
  log(
    `[ship] ✗ PR #${number} 与 base 冲突 ⇒ 平台不会为这条 PR 派生 CI` +
      `（${codeTag(CODE.CONFLICT)}；这不是「还在排队」，干等到超时也没有结论）。`,
  );
  reportConflictStage({ run, log, number, baseRef, blockedOn: pv.blockedOn });
  for (const line of conflictAdviceLines({ number, baseRef })) {
    log(line);
  }
  return true;
}

/**
 * 已落地守卫：这条分支或这一笔是不是已经随某条已合并 PR 进过主干。
 *
 * 阶段 0（推之前）与建 PR 之前共用这一份判据与话术：守卫若只住在平台段，
 * push 段会先把已清理的远端分支重新推活，然后才退 6。
 *
 * @param {{run: PlatformIO["run"], log: PlatformIO["log"], slug: string, headSha: string, branch: string}} ctx
 * @returns {{stop: number | null, landed: ReturnType<typeof findLandedPull>}} `stop` 非 null 时调用方以此码收口
 */
export function landedBranchGuard({ run, log, slug, headSha, branch }) {
  const landed = findLandedPull({ run, slug, headSha, branch });
  if (landed.prNumber && landed.kind === "sha") {
    log(
      `[ship] 不建新 PR：HEAD ${short(headSha)} 已随 PR #${landed.prNumber} 落地（平台逐条认的 \`is_merged\`；${codeTag(CODE.GUARD_REFUSED)}）。`,
    );
    log(
      "[ship]   这一批内容已经在主干里 ⇒ 要接着改请开新分支（`pnpm ship --branch feat/<描述>`）。" +
        "把同一批内容再合一次，主干上就多一笔重复提交，还白烧一轮 CI。",
    );
    return { stop: CODE.GUARD_REFUSED, landed };
  }
  if (landed.prNumber && landed.kind === "branch") {
    /* squash 合并在同一条分支上补笔后 head.sha 对不上历史 PR（主干那笔是
     * squash 出来的新 sha），只按 sha 认落地在这一形上失明 —— 开放清单又没有这条分支的
     * PR，于是「没有就建」长出重复 PR。按 `head.ref` 认已合并的历史 PR 补上这一档：
     * 命中同样停（守卫类退码），话术念的是「分支的历史 PR 已合并」，不是「这一笔已落地」。 */
    log(
      `[ship] 不建新 PR：这条分支已随 PR #${landed.prNumber} 落地（closed 清单按 \`head.ref\` 认的已合并历史 PR；${codeTag(CODE.GUARD_REFUSED)}）。`,
    );
    log(
      "[ship]   同名分支重开 PR 会把旧落地的内容混进同一条（内容已落地的分支照样派生出" +
        "重复 PR + 一轮白烧的红 CI）⇒ 要接着改请开新分支：`pnpm ship --branch feat/<描述>`。",
    );
    return { stop: CODE.GUARD_REFUSED, landed };
  }
  if (landed.unknownPr) {
    /* sha 相同而 `is_merged` 缺键 ⇒ 没有读数；当「未落地」就会长出拦不住的幽灵 PR。 */
    log(
      `[ship] 落地判读缺数：closed 清单里 PR #${landed.unknownPr} 的 head.sha 与 HEAD 逐字相同，` +
        `而 \`is_merged\` 缺键 ⇒ 落没落地**没有读数**，不按「未落地」建 PR（${codeTag(CODE.READOUT_MISSING)}）。核平台那条 PR 的页面；键补上了再重跑。`,
    );
    return { stop: CODE.READOUT_MISSING, landed };
  }
  return { stop: null, landed };
}

/**
 * 阶段 0（commit / push 之前）的已落地守卫：push 段排在平台段之前，已落地就一个 ref 都不动地停。
 * 命中时补一句「ref 没动」的读数，再返回守卫码。
 *
 * @param {{run: PlatformIO["run"], log: PlatformIO["log"], slug: string, headSha: string, branch: string}} ctx
 * @returns {number | null}
 */
export function landedBranchStopAtPreflight(ctx) {
  const guard = landedBranchGuard(ctx);
  if (guard.stop === null) {
    return null;
  }
  ctx.log("[ship] 已在阶段 0 拦下：提交与推送都未执行，远端 ref 没有变化。");
  return guard.stop;
}

/**
 * 阶段 3：拿这条分支的 PR —— 已有开放的复用，**已落地的不建**，两种都不是才建。
 *
 * 幂等是必需的：同一条分支上第二次 `pnpm ship`（第一次只推到建 PR、CI 还没绿）
 * 不能长出第二个 PR，也不能因为「已经有了」而报失败。
 *
 * ⚠️ 但「开放清单里没有」不等于「这条分支没合过」：合并成功那一刻 PR 转 `closed`，
 * 只认开放的那条幂等就在那一刻失效，于是合并之后再跑一次会长出一条**内容已在主干的
 * 幽灵 PR**（能被再 squash 一次，主干落重复提交 + 白烧一轮 CI）—— 这一格由落地判定拦下
 * （ISSUE #2250）。
 *
 * @param {PlatformIO & {
 *   branch: string,
 *   frags: string[],
 *   baseRef: string | null,
 *   baseBranch: string | null,
 *   explicitTitle?: string | null | undefined, titleFallback?: string | null | undefined,
 *   handle?: string | null,
 *   prBody?: string | null,
 * }} ctx
 * @returns {{number: any, stop: number | null}} PR 号与收口码。`stop` 非 null 时
 *   调用方直接以此码收尾：冲突（`CODE.CONFLICT`，ISSUE #3083，出口话术这一格已念）、
 *   已落地守卫（`CODE.GUARD_REFUSED`，ISSUE #2250）、建不出来（`CODE.NOT_RUN`）。
 *   `stop` 为 null 时 `number` 一定拿得到（继续往下走）。
 *   `prBody` 是 `--pr-body-file` 读进来的原文：建 PR 时注入；复用已有 PR 时
 *   **整篇更新**（不给就一个字节都不动，见 `ship-pr-body.mjs` 的口径）。
 */
export function createOrReusePull(ctx) {
  const {
    run,
    log,
    mkTmp,
    root,
    slug,
    branch,
    baseRef,
    baseBranch,
    explicitTitle,
    handle,
    prBody = null,
  } = ctx;
  /* 开放清单按页扫（ISSUE 2964）：只看第一页在「目标 PR 被挤出首页」时静默失效 ——
   * 开放 PR 一多，最老那条永远匹配不到，幂等退化成「没就建」，撞平台 409 才露头。页界与落地判定同一口径。 */
  const open = scanPullPages(ctx, {
    state: "open",
    visit: (json) => findPullForBranch(json, branch),
  });
  /* 三种「没命中」分开念（ISSUE #2964）：读数与话术在 `ship-scan.mjs`，
   * 这里只负责把它们原样打出来。 */
  for (const line of openScanReadout(open)) {
    log(line);
  }
  let number = open.hit;
  if (number) {
    log(`[ship] 已有开放 PR #${number} ⇒ 复用，不重建（幂等）`);
    /* 标题：给了 `--title` 就更新并独立回读；没给就明说「标题未刷新」（ISSUE #3629）——
     * 复用路径此前根本不读这枚旗标，人给了却两头没有回音。 */
    const titleStop = updatePullTitleOnReuse({ run, log, slug, number, explicitTitle });
    if (titleStop !== null) {
      return { number, stop: titleStop };
    }
    /* 正文：自动事实段无条件刷新（机器当场量的当前事实）；人写的正文按
     * 「给了才覆盖」注入（ISSUE #3629）。写没落地就停在这里，不带着一份
     * 过期正文去等 CI。 */
    const bodyStop = updatePullBodyOnReuse({ ...ctx, prBody, number });
    if (bodyStop !== null) {
      return { number, stop: bodyStop };
    }
    stampHandlerLabel({ run, log, slug, number, handle, root });
    return {
      number,
      stop: reportPullConflict({ run, log, slug, number, baseRef, via: "复用" })
        ? CODE.CONFLICT
        : null,
    };
  }
  /* 开放清单里没有 ⇒ 还不能直接建：这条分支可能**已经合过了**（ISSUE #2250）。 */
  const headSha = run("git", ["rev-parse", "HEAD"]).stdout.trim();
  const guard = landedBranchGuard({ run, log, slug, headSha, branch });
  if (guard.stop !== null) {
    return { number: null, stop: guard.stop };
  }
  const landed = guard.landed;
  if (!landed.ran) {
    log(
      "[ship] 落地判定没读到 closed 清单（平台没答）⇒ 按**未判定**处理，照旧建 PR：" +
        "缺读数不新增结论、也不撤销结论（「取不到」不等于「没落地」）。",
    );
  }
  /* 区间跟 PR 的目标分支走（ISSUE #3021）：新建时目标就是下面 `--base` 传出去的那条，
   * 取数前先刷新它的远端跟踪引用 —— 过期的 `origin/<父分支>` 会把别人的提交算进来。 */
  const baseForDiff = diffBaseRef({
    run,
    log,
    baseRef,
    targetBranch: baseBranch,
    remote: baseRef ? (baseRef.split("/")[0] ?? null) : null,
  });
  const { title } = pickTitle({
    run,
    log,
    baseRef: baseForDiff,
    explicit: explicitTitle,
    fallback: ctx.titleFallback,
    ticketNumbers: ticketReading({ root, fragments: ctx.frags }).numbers,
  });
  if (!title) {
    log(
      '[ship] 标题两处都取不到 ⇒ 不建 PR：`--title ""` 建出来的是一条没有标题的 PR，' +
        "而读者第一件事读的就是它。这一格按「没有执行者」处理，不是「已建」。",
    );
    return { number: null, stop: CODE.NOT_RUN };
  }
  /* 正文拼装在 `ship-pr-body.mjs`：`--pr-body-file` 注进来的那一份在**前**，
   * 自动事实段在后（分隔与口径见那一份文件头）。不给旗标时输出与从前逐字节相同。 */
  const plan = planCreateBody({ ...ctx, baseForDiff });
  /* 守卫排在落临时文件**之前**：`mkTmp` 的回收挂在 `main` 的 `finally` 上，
   * 先建再退虽然不会留垃圾，但会让「这次没建 PR」那一次也在盘上写过一份
   * 提交信息原文 —— 而 #2037 修的就是这类东西不该留在盘上。 */
  if (!baseBranch) {
    log(
      "[ship] 推不出主干分支名（基线引用不可用）⇒ 不建 PR：拿一个猜的 `--base` 建出去，" +
        "得到的是「PR 指向一条不存在的主干」，而平台会照建不误。这一格退 NOT_RUN。",
    );
    return { number: null, stop: CODE.NOT_RUN };
  }
  /* 正文仍然超上限 ⇒ 一次网络往返都不发（ISSUE #2248）：已经量到的上限不该押给
   * 执行者去替我重新发现。`plan.reason` 会把「人写的正文有多大」一起念出来。 */
  if (plan.stop !== null) {
    log(plan.reason);
    return { number: null, stop: plan.stop };
  }
  const body = plan.body;
  const bf = mkTmp("ship-pr-body", body);
  if (!bf) {
    /* 正文可能上千行，`--body <串>` 会撞上 Windows 的 32k argv 上限，
     * 所以这一格只能走文件。取不到 git 目录 = 不在真检出里 ⇒ 说清楚
     * 而不是往工作区猜一个落点。 */
    log("[ship] 取不到 git 目录 ⇒ PR 正文没有落点，这一格没有执行者（不是「不需要」）。");
    return { number: null, stop: CODE.NOT_RUN };
  }
  const made = cnbJson(run, [
    "pulls",
    "post-pull",
    "--repo",
    slug,
    "--base",
    baseBranch,
    "--head",
    branch,
    "--head-repo",
    slug,
    "--title",
    title,
    "--body-file",
    bf,
    "-v",
  ]);
  if (!made) {
    log("[ship] 建 PR 没拿到可解析的响应 ⇒ 这一格没有结论（不是「失败」也不是「成功」）");
    return { number: null, stop: CODE.NOT_RUN };
  }
  /* #4318：取号认成功 data.number / 409 已有开放 PR 的 errparam.number；判定在独立模块。 */
  const created = readCreatedPullNumber(made.json);
  number = created.number;
  if (created.via === "duplicate") {
    log(
      `[ship] 建 PR 撞平台 409：该分支已有开放 PR #${number}` +
        `（errcode=${PR_ALREADY_OPEN_ERRCODE}，号在 errparam.number）⇒ 复用，不重建（#4318）。`,
    );
  }
  if (!number) {
    /* 能解析却无号：「已建」那句话必须有一个号撑着，原文与 stderr 一起给。 */
    log(
      "[ship] 建 PR 的响应解析出来了，但里面**没有 PR 号** ⇒ 不打印「已建」，" +
        "这一格按「没跑起来」处理（exit 2）。",
    );
    log(`[ship]   退码 ${made.code} · 响应原文（截 500 字）：${made.raw.slice(0, 500)}`);
    const platErr = readPullCreateError(made.json);
    if (platErr) {
      log(
        `[ship]   平台给的拒绝：errcode=${platErr.errcode || "(无)"} · ${platErr.errmsg || "(无)"}`,
      );
    }
    if (made.stderr.trim()) {
      log(`[ship]   stderr：${made.stderr.trim().slice(0, 500)}`);
    }
    return { number: null, stop: CODE.NOT_RUN };
  }
  if (created.via !== "duplicate") {
    log(`[ship] ✓ 已建 PR #${number}`);
  }
  stampHandlerLabel({ run, log, slug, number, handle, root });
  return {
    number,
    stop: reportPullConflict({
      run,
      log,
      slug,
      number,
      baseRef,
      via: created.via === "duplicate" ? "复用" : "新建",
    })
      ? CODE.CONFLICT
      : null,
  };
}

/**
 * 阶段 5：把 CI 终态与 PR 的可合并状态一起念出来，并给出下一动作。
 *
 * 红的时候**不自己归因** —— 点名既有执行者 `base-check.mjs`。这一格是整条链上
 * 最容易顺手加一句「大概是你哪条改动导致的」的地方，而那句话没有执行者。
 *
 * ⚠️ 「被取消」**不算红**：那一跑没跑完，产物一个字都没被验证过 —— 说它红就是
 * 替平台编了一个不存在的产物问题。它落在「没跑到结论」那一档（`CODE.NOT_RUN`），
 * 处置是重跑，不是查产物（ISSUE #2158 第 2 条 / 规范 §13.5.26）。
 *
 * @param {{
 *   run: PlatformIO["run"],
 *   log: PlatformIO["log"],
 *   slug: string,
 *   number: any,
 *   buildState: "green"|"red"|"cancelled"|"running"|"unknown",
 *   buildSn: string | null,
 *   baseRef?: string | null,
 * }} ctx
 *   `baseRef` 只用于「冲突」那一支的出口话术（点名该合哪条基线）；不给就念占位写法。
 * @returns {number} 三态退出码之一
 */
export function reportVerdict(ctx) {
  const { run, log, slug, number, buildState, buildSn, baseRef = null } = ctx;
  const pr = cnbJson(run, ["pulls", "get-pull", "--repo", slug, "--number", String(number), "-v"]);
  const pv = pr ? readPullVerdict(pr.json) : null;
  if (pv) {
    log(
      `[ship] PR #${number}：mergeable_state=${pv.mergeableState} blocked_on=${pv.blockedOn || "(无)"} is_merged=${pv.isMergedTri === "unknown" ? "(缺键)" : pv.isMerged}`,
    );
  }
  if (buildState === "green") {
    log(`[ship] ✓ CI 绿（build ${buildSn}）。下一动作：pnpm ship --merge`);
    return CODE.GREEN;
  }
  if (buildState === "cancelled") {
    log(
      `[ship] ✗ CI 那一跑**被取消**（build ${buildSn}）—— 不是产物坏了：那一跑没跑完，下游格根本没跑。`,
    );
    log("[ship] 下一动作：重跑这一跑（锁被另一跑顶掉 / 人为终止）再读一次；不要去查产物。");
    log(`[ship] 日志：https://cnb.cool/${slug}/-/build/logs/${buildSn}`);
    return CODE.NOT_RUN;
  }
  if (buildState === "red") {
    log(
      `[ship] ✗ CI 红（build ${buildSn}）。日志：https://cnb.cool/${slug}/-/build/logs/${buildSn}`,
    );
    log(`[ship] 失败格与失败行：pnpm ship --diagnose ${buildSn}（只读，不用再手抄 stage 日志）。`);
    log(
      "[ship] 归因交给既有执行者：`node scripts/gates/base-check.mjs <拦住你的那条>` —— 本脚本不自己判「是我的还是主干的」。",
    );
    return CODE.RED;
  }
  /* ISSUE #3083：「没拿到终态」必须分型 —— 冲突（平台**永不**派生，出口是解冲突）、
   * 可合并（才可能真在排队）、取不到（缺键 / 回读没跑起来，照实念，不猜）。
   * 三种念法三个码（同属「没跑起来家族」，压过红、不是失败）。 */
  const cls = classifyPrMergeable(pv);
  if (cls === "conflict") {
    log(
      `[ship] ✗ PR #${number} 与 base 冲突 ⇒ 平台不会为这条 PR 派生 CI：` +
        `「没拿到 build 终态」的真因是冲突，不是「还在排队」（${codeTag(CODE.CONFLICT)}）。`,
    );
    for (const line of conflictAdviceLines({ number, baseRef })) {
      log(line);
    }
    return CODE.CONFLICT;
  }
  if (cls === "unknown") {
    log(
      `[ship] 没拿到 build 终态，且 PR #${number} 的可合并状态取不到` +
        "（mergeable_state 缺键 / 平台还在算 / 回读没跑起来）⇒ 这一格没有结论，" +
        `不进入合并；不猜「还在排队」（${codeTag(CODE.READOUT_MISSING)}）。`,
    );
    return CODE.READOUT_MISSING;
  }
  log(
    "[ship] 没拿到 build 终态（PR 可合并，可能仍在排队）⇒ 这一格没有结论，不进入合并" +
      `（${codeTag(CODE.CI_PENDING)}）。`,
  );
  return CODE.CI_PENDING;
}
