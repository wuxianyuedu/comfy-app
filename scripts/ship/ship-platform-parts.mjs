import {
  classifyBranchDeleteRefusal,
  classifyPrMergeable,
  CODE,
  codeTag,
  combineShipCodes,
  conflictAdviceLines,
  decideCleanBranch,
  readPullVerdict,
} from "./ship-core.mjs";
import { diffBaseRef, pickTitle } from "./ship-title.mjs";
import { renderLocalSyncConclusionLines, syncLocalTrunkAfterMerge } from "./ship-sync.mjs";
import { cnbJson, short } from "./ship-exec.mjs";
import { reportStage } from "./ship-stage.mjs";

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
 * 阶段 6：合并（只在显式 `--merge` 且 CI 绿时），并**回读两件事**再下结论。
 *
 * 平台回执 `merged:true` 只是半个结论：只看它就退 0，等于把「合上了」建立在
 * 一次调用的返回值上。所以再取两件独立事实 —— PR 的 `is_merged`，以及这份碎片
 * 真的在**合并提交里**（`cat-file -e <mergeSha>:<frag>`）。
 *
 * 「合并后的主干顶端」取自平台回执的 `mergeData.sha`，不取 `origin/<trunk>`：
 * squash 合并回执与 git 服务端 ref 传播之间有窗口，窗口内本地那条远端跟踪引用
 * 仍指向上一笔（或合并对象根本还没同步到本检出）。拿陈旧引用查本轮净新增的碎片
 * 必然得到 false，于是「合上了」被判成红。先 `git fetch <远端> <主干>` 刷新引用、
 * 把合并对象取回本检出，再按 sha 查；对象仍取不到 ⇒ 这一格**没有测量**
 * （`READOUT_MISSING`），不落红，也不冒充「都在」。反过来若某处吞了失败，就会报成
 * 「都在」——所以失败一律显式分型，不静默。
 *
 * @param {{
 *   run: PlatformIO["run"],
 *   log: PlatformIO["log"],
 *   slug: string,
 *   number: any,
 *   frags: string[],
 *   baseRef: string | null,
 *   up: Upstream,
 *   merge: boolean,
 *   buildState: "green"|"red"|"cancelled"|"running"|"unknown",
 *   explicitTitle?: string | null, titleFallback?: string | null,
 *   branch?: string | null,
 *   landed?: {title: string, sha: string, verified: boolean} | null,
 *   cleanBranch?: boolean,
 * }} ctx
 *   `branch` 是 preflight 钉住的分支名：给了它，合并动作前会再复核一次当前分支
 *   （跑期内漂移的第二道；第一道在 ship.mjs 进平台段前，相关记录）。
 *   不给（老的调用形状）就跳过这一格 —— 本函数唯一的调用方是 ship.mjs，那里会给。
 *   `landed` 是「落进主干的那一行」的快照，由本函数在**验真之后**填 —— 阶段 7（关单）
 *   要的标题本体取自它，不在那里回推（原因见成功路径上那处注释）。
 *   `cleanBranch` 只是「人这一跳给了哪个旗标」的读数 —— 判断不在这里，本函数只把它念对。
 * @returns {number} 三态退出码之一
 */
export function mergeAndVerify(ctx) {
  const {
    run,
    log,
    slug,
    number,
    frags,
    baseRef,
    up,
    merge,
    buildState,
    explicitTitle,
    /* 一份「落进主干的那一行」的快照，由本函数在**验真之后**填。
     * 传不传都行（不传就是没人要这份读数），所以老的调用形状不会坏。 */
    landed = null,
    cleanBranch = false,
    branch = null /* preflight 钉住的分支名（见 JSDoc）：不传则跳过漂移复核。 */,
  } = ctx;
  if (!merge) {
    log("[ship] 未给 --merge ⇒ 停在判决处。合并是显式动作。");
    return CODE.GREEN;
  }
  if (buildState !== "green") {
    /* 相关记录：「CI 未绿」不再只有「红了」一种念法 —— 按码表分型：
     * 冲突（平台**根本不派生**，退 3）、cancelled（那一跑没有结论，退 2）、
     * 无终态且可合并（还在排队，退 4）、无终态且读数缺失（退 5）。
     * 只有「buildState 本身是红的」才退 1；回读没跑起来 / 缺键都不新增结论。 */
    if (buildState === "red") {
      log("[ship] 拒绝合并：CI 是红的 ⇒ 修红的那一格再重跑。");
      return CODE.RED;
    }
    const pr = cnbJson(run, [
      "pulls",
      "get-pull",
      "--repo",
      slug,
      "--number",
      String(number),
      "-v",
    ]);
    const pv = pr ? readPullVerdict(pr.json) : null;
    const cls = classifyPrMergeable(pv);
    if (cls === "conflict") {
      log(
        `[ship] 拒绝合并：PR #${number} 与 base 冲突 ⇒ 平台不会为这条 PR 派生 CI` +
          `（${codeTag(CODE.CONFLICT)}；没跑起来 ≠ 失败，这不是「CI 红了」）。`,
      );
      for (const line of conflictAdviceLines({ number, baseRef })) {
        log(line);
      }
      return CODE.CONFLICT;
    }
    if (buildState === "cancelled") {
      log(`[ship] 拒绝合并：那一跑被取消，没有结论（${codeTag(CODE.NOT_RUN)}）。`);
      return CODE.NOT_RUN;
    }
    /* buildState = unknown / running：CI 没出终态。可合并 ⇒ 排队；取不到 ⇒ 读数缺失。 */
    if (cls === "mergeable") {
      log(
        `[ship] 拒绝合并：CI 没出终态（当前是 ${buildState}，PR 可合并 ⇒ 还在排队，` +
          `${codeTag(CODE.CI_PENDING)}）。`,
      );
      return CODE.CI_PENDING;
    }
    log(
      `[ship] 拒绝合并：CI 没出终态（当前是 ${buildState}），且 PR 可合并状态取不到` +
        `（${codeTag(CODE.READOUT_MISSING)}；不猜「红了」也不猜「排队」）。`,
    );
    return CODE.READOUT_MISSING;
  }
  /* 跑期内漂移的**第二道**复核（第一道在 ship.mjs 进平台段前，相关记录）：
   * 第一道拦在轮询之前，而轮询最长 45 分钟 —— 期间一次 `git checkout`，
   * squash 合进去的就是**新分支的头**，这条 PR 的读数却全是旧分支的。
   * 合并是不可回退动作，所以在它之前再读一次分支名；本地读，成本近零。
   * 与第一道不会重复触发成误报：第一道命中就停在那里，走不到这里；
   * 这里命中说明切换发生在第一道之后。 */
  if (branch) {
    const branchNow = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
    if (branchNow !== branch) {
      log(
        `[ship] 合并前复核：跑期内分支被切换（${branch} → ${branchNow || "(取不到)"}）⇒ 不合并：` +
          "合进去的头已经不是这一轮读数记的那条分支。" +
          `回到原来的分支重跑（PR 已存在会复用，CI 结论沿用，不会白烧；${codeTag(CODE.GUARD_REFUSED)}）。`,
      );
      return CODE.GUARD_REFUSED;
    }
  }
  /* squash 标题的权威顺序：人给的 `--title` > **平台上这条 PR 的现标题** > branch-first
   * 推导（相关记录）。复用一条已在平台上改过标题的 PR 时，照 branch-first 写 squash
   * 那一行，主干上就落一条「标题与内容不符」的历史 —— 评审在平台上读到的标题与
   * `git log` 里那一行本该是同一句。没给 `--title` 才回读：给了就以人为准，省一次往返。 */
  let platformTitle = null;
  /* 标题要用的区间基线：复用的 PR 可能指向另一条特性分支（栈式 PR），
   * 这时本地 upstream 不是它的目标分支 —— 以平台回读的 `base.ref` 为准（相关记录）。 */
  let baseForTitle = baseRef;
  if (!(explicitTitle ?? "").trim()) {
    const prNow = cnbJson(run, [
      "pulls",
      "get-pull",
      "--repo",
      slug,
      "--number",
      String(number),
      "-v",
    ]);
    const pvNow = prNow ? readPullVerdict(prNow.json) : null;
    platformTitle = pvNow ? pvNow.title : null;
    baseForTitle = diffBaseRef({
      run,
      log,
      baseRef,
      targetBranch: pvNow ? pvNow.baseBranch : null,
      remote: up.remote,
    });
    if (!prNow) {
      /* 「回读没跑起来」与「这条 PR 没在平台上改过标题」必须在屏幕上长得不一样：
       * 前者是读数缺失（退回 branch-first 是权宜，标题可能真的被人改过），
       * 后者退回 branch-first 就是正确结论。混成一格，出问题时人无法分辨走的是什么。 */
      log(
        "[ship] 平台标题回读没跑起来（get-pull 取不到）⇒ squash 标题退回 branch-first 推导；" +
          "这一句是**读数缺失**，不是「这条 PR 没在平台上改过标题」。",
      );
    }
  }
  const { title } = pickTitle({
    run,
    log,
    baseRef: baseForTitle,
    explicit: explicitTitle,
    platform: platformTitle,
    fallback: ctx.titleFallback,
  });
  if (!title) {
    log(
      "[ship] 标题几处都取不到 ⇒ 不合并：squash 那一行是主干上读者第一眼读到的东西，" +
        "给它一个空串等于留下一行没有内容的历史。这一格按「没有执行者」处理。",
    );
    return CODE.NOT_RUN;
  }
  const mg = cnbJson(run, [
    "pulls",
    "merge-pull",
    "--repo",
    slug,
    "--number",
    String(number),
    "--merge-style",
    "squash",
    "--commit-title",
    /* 标题**原样**落进主干，不追加编号尾数（规范 §13.13）：那枚尾数与 issue 号共用编号空间，
     * 而 squash 那一行是主干上读者的第一眼。剥历史尾数与推定关单两处判据保留不动 ——
     * 主干上大量旧提交仍带着它，读者仍需保护（只停新增，不改历史）。 */
    title,
    "-v",
  ]);
  /** @type {{merged?:boolean,sha?:string} | null} */
  const mergeData = mg?.json ? (mg.json.data ?? null) : null;
  if (mergeData?.merged !== true) {
    log("[ship] 合并调用没给出 merged:true ⇒ 不假定它成功了，去平台上核对。");
    return CODE.RED;
  }
  // 回读两件事：平台说合上了，**且**碎片真的在合并提交里（只看平台回执 = 半个结论）。
  const baseParts = (baseRef ?? "").split("/");
  const trunkBranch = baseParts.slice(1).join("/");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
  const remote = baseParts[0] ?? up.remote ?? "origin";
  /* 先刷新主干引用，把合并提交对象取回本检出。squash 回执与 git 服务端 ref 传播之间
   * 有窗口：窗口内这条引用仍指向上一笔，合并对象根本没同步到本地。所以下面不拿
   * `origin/<trunk>` 当「主干顶端」，只认平台回执里的 mergeSha —— 验真读的是合并后的
   * 那一个。对象取不到时这一格没有测量，落「读数未刷新」而不是红。 */
  run("git", ["fetch", remote, trunkBranch || "master"]);
  const mergeSha = (mergeData.sha ?? "").trim();
  const stillOpen = cnbJson(run, [
    "pulls",
    "get-pull",
    "--repo",
    slug,
    "--number",
    String(number),
    "-v",
  ]);
  const back = stillOpen ? readPullVerdict(stillOpen.json) : null;
  /* 合并提交对象没同步到本检出（或回执根本没给 sha）⇒ 这一格拿不到测量对象。
   * 与 `is_merged` 缺键同一口径：拿不到测量 ≠ 测量结果是红的。 */
  const mergeCommitLocal =
    mergeSha !== "" && run("git", ["cat-file", "-e", `${mergeSha}^{commit}`]).status === 0;
  const fragMissing = (/** @type {string} */ sha) =>
    frags.filter((f) => run("git", ["cat-file", "-e", `${sha}:${f}`]).status !== 0);
  let fragOnMaster = mergeCommitLocal ? fragMissing(mergeSha).length === 0 : false;
  /* 相关记录：首查 false 未必是「碎片真的不在」——上面的 fetch 可能正落在
   * squash 回执与 git 服务端 ref 传播的窗口里，取回来的引用还指上一笔。
   * 重取一次再判；仍不在才落 false，并把比对对象（哪个 sha、缺哪些路径）念出来，
   * 让「没找到」可归因（本地滞后 / 传播窗口 ≠ 平台没落地）。 */
  if (mergeCommitLocal && !fragOnMaster) {
    run("git", ["fetch", remote, trunkBranch || "master"]);
    fragOnMaster = fragMissing(mergeSha).length === 0;
    if (fragOnMaster) {
      log("[ship] 碎片验真：复取主干后确认碎片都在合并提交里（首查落在传播窗口内）。");
    } else {
      const missing = fragMissing(mergeSha).join("、") || "(无)";
      log(`[ship] 碎片验真比对对象：合并提交 ${short(mergeSha)}；未在其树中的碎片：${missing}`);
    }
  }
  log(
    `[ship] 合并回执 sha=${short(mergeData.sha)} 回读 is_merged=${back ? (back.isMergedTri === "unknown" ? "(缺键)" : back.isMerged) : "?"} 合并提交可解析=${mergeCommitLocal} 碎片在合并提交里=${mergeCommitLocal ? fragOnMaster : "(未判定)"}`,
  );
  /* 相关记录：回读没跑起来 / 缺 `is_merged` 键 ⇒ 没有读数，不落红（行为变更：此前退 1）。 */
  if (!back || back.isMergedTri === "unknown") {
    log(
      `[ship] 合并后回读${back ? "缺 `is_merged` 键" : "没跑起来"} ⇒ 合没合上**没有读数**，不按「没合上」处理（${codeTag(CODE.READOUT_MISSING)}）。`,
    );
    return CODE.READOUT_MISSING;
  }
  /* 验真读的是「合并后的那一个」：对象没同步到本地时没有测量对象，不能把陈旧引用
   * / 缺失对象读成「碎片不在主干」这一事实。平台说合上了、而这一格没结论 ⇒ 读数缺失。 */
  if (back.isMerged && !mergeCommitLocal) {
    log(
      `[ship] 合并提交 ${short(mergeSha)} 还没同步到本检出 ⇒ 碎片在不在合并提交里**没有读数**，` +
        `不把「引用未刷新」读成「没合上」（${codeTag(CODE.READOUT_MISSING)}）。` +
        "合并事实以平台 is_merged=true 为准，本轮不重复合并。",
    );
    return CODE.READOUT_MISSING;
  }
  if (!(back.isMerged && fragOnMaster)) {
    return CODE.RED;
  }
  /* 「走到哪了」（相关记录）：形态 + 合并提交 sha + 目标分支，全取自平台回执。 */
  reportStage(log, "合并", {
    pr: number,
    form: "squash",
    sha: short(mergeData.sha ?? ""),
    target: trunkBranch || "master",
  });
  /* 验真过了才写这份读数，且**在这里**写：下面的本地同步会把 HEAD 挪走，
   * 而 `pickTitle` 取的是「这条分支相对主干带进来的第一笔」，跳过这步就再也算不出来；
   * 阶段 7（关单）要的正是「落进主干的那一行标题本体」——它是**这一刻**的快照。 */
  if (landed) {
    landed.title = title;
    landed.sha = mergeSha;
    landed.verified = true;
  }
  /* 本地同步跟 PR 的实际 base 走（相关记录）：结论行按**这次同步的真实结果**分岔
   *（相关记录），实现见 `ship-sync.mjs`；合并验真的结论不依赖这一步。 */
  const trunk = trunkBranch || "master";
  const localSync = syncLocalTrunkAfterMerge({ run, log, remote, trunk });
  for (const line of renderLocalSyncConclusionLines({ ...localSync, remote, trunk, cleanBranch })) {
    log(line);
  }
  return CODE.GREEN;
}

/**
 * 阶段 8：把**这一次跑的**那条分支收掉 —— 远端与本地各删一次，各自独立回读。
 *
 * 与合并、关单同一条纪律：**回执不算结论**。所以两边都不看 `git push --delete` /
 * `git branch -D` 的退码，而是各问一次事实 ——
 *   · 远端：`git ls-remote --heads <远端> <分支>` 里还有没有那条；
 *   · 本地：`git show-ref --verify refs/heads/<分支>` 还查不查得到。
 * 回读本身没跑起来（网络 / 非零）落 `NOT_RUN` 而不是「已删」—— 「没拿到测量」与
 * 「测量结果是红的」是两件事，这一族从头到尾就是在守这一条。
 *
 * 本地为什么用 `-D` 而不是 `-d`：本仓 PR 是 **squash 合并**，本地那笔永远不是主干那笔的
 * 祖先，`-d` 的祖先判据在这条形状下**恒假**（实测六条已合并分支全部被拒）。写成 `-d`
 * 等于把这条能力做成"永远不生效"。代价由前两道守卫承担：只在 `landedVerified` 为真时才走到，
 * 且**删之前先把那笔 sha 打出来**当恢复线（`git branch <名> <sha>`）。
 *
 * @param {{
 *   run: PlatformIO["run"],
 *   log: PlatformIO["log"],
 *   remote: string | null,
 *   branch: string,
 *   landedVerified: boolean,
 *   cleanBranch: boolean,
 * }} ctx
 * @returns {number} `CODE` 之一
 */
export function cleanupBranch(ctx) {
  const { run, log, remote, branch, landedVerified, cleanBranch: requested } = ctx;
  const plan = decideCleanBranch({ requested, landedVerified, branch });
  if (!plan.act) {
    if (plan.code === CODE.NOT_RUN) {
      log(`[ship] 分支清理**没有执行**：${plan.reason}`);
      return CODE.NOT_RUN;
    }
    return CODE.GREEN;
  }
  const name = plan.branch;
  if (!remote) {
    log(
      "[ship] 推不出远端名 ⇒ 远端那一半没有执行者，这一格按「没跑起来」处理，" +
        "不去删本地那一半冒充「清理完成」。",
    );
    return CODE.NOT_RUN;
  }
  const sha = run("git", ["rev-parse", "--short", name]).stdout.trim();
  log(
    `[ship] 清理分支 ${name} · 被删那笔 ${sha || "(取不到)"} —— 要恢复：` +
      `git branch ${name} ${sha || "<sha>"}`,
  );
  /** @type {number[]} */
  const codes = [];
  /* 两边回读结果各记一笔，收尾合成「走到哪了」那一行（相关记录），不新发问世界。 */
  let remoteOutcome = "读数缺失";
  /* 本地侧三分支都赋值（`show-ref` 非零按「已删」算），故不给初值（no-useless-assignment）。 */
  /** @type {string} */
  let localOutcome;
  const del = run("git", ["push", remote, "--delete", name]);
  const echo = [del.stdout, del.stderr].map((s) => (s || "").trim()).filter(Boolean);
  for (const line of echo) {
    log(`[ship]   ${line.split("\n").join("\n[ship]   ")}`);
  }
  const back = run("git", ["ls-remote", "--heads", remote, name]);
  if (back.status !== 0) {
    log(`[ship] 远端回读没跑起来（exit ${back.status}）⇒ 这一格不判「已删」，也不判「还在」`);
    codes.push(CODE.NOT_RUN);
  } else if (back.stdout.trim()) {
    log(`[ship] 远端回读：${remote} 的 heads 里**仍然有** ${name}（删没掉）`);
    remoteOutcome = "仍在";
    codes.push(CODE.RED);
  } else {
    log(`[ship] ✓ 远端回读：${remote} 的 heads 里已无 ${name}`);
    remoteOutcome = "已删";
    codes.push(CODE.GREEN);
  }
  const rm = run("git", ["branch", "-D", name]);
  const rmEcho = [rm.stdout, rm.stderr].map((s) => (s || "").trim()).filter(Boolean);
  for (const line of rmEcho) {
    log(`[ship]   ${line.split("\n").join("\n[ship]   ")}`);
  }
  const verify = run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
  if (rm.status !== 0 && verify.status === 0) {
    log(`[ship] 本地那一半没删掉（exit ${rm.status}）⇒ 这一格是红的，不记「已清理」`);
    /* 归因与出口（相关记录）：git 拒删最常见的一形是「分支被 worktree 检出占用」——
     * 本仓常态是并行 worktree 检出（硬规则 30）。stderr 里的占用路径按形给出口，退码不改：
     * 诚实红是对的，缺的是「为什么」与「怎么手工收」。 */
    const toplevel = run("git", ["rev-parse", "--show-toplevel"]).stdout.trim();
    const refusal = classifyBranchDeleteRefusal(rm.stderr, toplevel || null);
    const cause =
      refusal.kind === "current-worktree"
        ? `这条分支正被**当前检出**占着（${refusal.path}）⇒ 先切走再删：` +
          `\`git checkout --detach ${sha || "<恢复线 sha>"}\` 然后 \`git branch -D ${name}\``
        : refusal.kind === "other-worktree"
          ? `这条分支被别的 worktree 检出占用（${refusal.path}）⇒ 到那个检出切走（或收掉它）` +
            `后再删：\`git branch -D ${name}\``
          : "git 拒删（stderr 原话在上面）⇒ 手工出口：`git worktree list` 看哪个检出占着它，切走后再删";
    log(`[ship]   原因与出口：${cause}`);
    localOutcome = "仍在";
    codes.push(CODE.RED);
  } else if (verify.status === 0) {
    log(`[ship] 本地回读：refs/heads/${name} **还在**`);
    localOutcome = "仍在";
    codes.push(CODE.RED);
  } else {
    log(`[ship] ✓ 本地回读：refs/heads/${name} 已不在（恢复线见上面那行 sha）`);
    localOutcome = "已删";
    codes.push(CODE.GREEN);
  }
  reportStage(log, "清分支", { branch: name, remote: remoteOutcome, local: localOutcome });
  return combineShipCodes(codes);
}
