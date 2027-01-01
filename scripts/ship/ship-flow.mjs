#!/usr/bin/env node
/**
 * ship-flow.mjs —— ship 主流程（从 ship.mjs 拆出）。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { flagConflicts, parseArgs, singleActionSettled } from "./ship-args.mjs";
import { expandMode, makeStdinConfirm, runFinalStages } from "./ship-mode.mjs";
import { CODE, codeTag, combineShipCodes, parseSlug, resolveUpstream } from "./ship-core.mjs";
import { makeRunner, short, writeScratch } from "./ship-exec.mjs";
import { reportStage } from "./ship-stage.mjs";
import { handleFromProcessEnv, readDevHandleWithSource } from "./ship-ticket.mjs";
import { readAppInstances } from "./ship-reap.mjs";
import { createOrReusePull, reportVerdict } from "./ship-platform.mjs";
import { pollUntilTerminal } from "./ship-poll.mjs";
import { startProgress } from "../gates/progress-heartbeat.mjs";
import { runCommitStage, runPushStage } from "./ship-local.mjs";
import { noCommitTitleFallback } from "./ship-title.mjs";
import { runPreflightStage } from "./ship-preflight.mjs";
import { runGhLogsOnRed } from "./ship-gh-logs.mjs";
import { runStandaloneAction } from "./ship-standalone.mjs";
import { mentionsCloses } from "./ship-pull-body.mjs";
import { resolveGitDir } from "../lib/git-dir.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

export async function runFlow(/** @type {any} */ deps, /** @type {string[]} */ tmpFiles) {
  const root = deps.root ?? process.cwd();
  /** 进程环境是外部输入，与 `run` / `probeCnb` 同一档注入：留痕短名从它读，
   *  用例靠这一格钉住「有 handle / 没 handle」两种现场，而不随开发机的 `.env` 漂。 */
  const env = deps.env ?? process.env;
  /** git 目录怎么解析：默认那份唯一实现，测试里指到临时目录。 */
  const resolveDir = deps.resolveGitDir ?? resolveGitDir;
  /** 写一份临时文件到 git 目录并**登记待回收**；没有落点时回 null（不往工作区猜）。 */
  const mkTmp = (/** @type {string} */ name, /** @type {string} */ text) => {
    const p = writeScratch(root, name, text, resolveDir);
    if (p) {
      tmpFiles.push(p);
    }
    return p;
  };
  const run = deps.run ?? makeRunner(root);
  const opt0 = parseArgs(deps.args ?? scriptArgs());
  /** 模式展开（）：`--mode auto` / `confirm` 是打包旗标的显式别名，展开后与
   * 人亲手给了那三枚旗标完全同义。展开发生在解析层之后、所有阶段之前 ——
   * standalone 分派（只补关那一路认 `closeIssue && !merge`）与互斥清单读到的
   * 都已经是展开后的旗标面。词表外的值留在 `modeBad` 里，由下面那道检查拦。 */
  expandMode(opt0);
  const opt = opt0;
  /** cnb 在不在：**真起一次** `--version` 看退码。不按「PATH 里有没有那个名字」判 ——
   *  在 Windows 垫片上「找得到」与「起得来」是两件事（见 `ship-exec.mjs` 的 `cnbSpawn`）。 */
  const probeCnb = deps.probeCnb ?? (() => run("cnb", ["--version"]).status === 0);
  const log = deps.log ?? ((/** @type {string} */ s) => writeStdout(`${s}\n`));
  const sleep =
    deps.sleep ?? ((/** @type {number} */ ms) => new Promise((res) => setTimeout(res, ms)));
  const now = deps.now ?? (() => Date.now());
  /* `opt` 在上面随模式展开一起解析了（`expandMode` 要在 standalone 分派之前生效），
   * 这里不再第二次 parse —— 两份解析会在「运行期环境变了」之类的场景分叉。 */
  const codes = /** @type {number[]} */ ([]);
  const want = (/** @type {string} */ p) => !opt.only || opt.only === p;
  /** 下面几段共用的远端/基线，在两道守卫之后解析（见 `resolveUpstream` 那一段的注释）。 */
  /** @type {{remote: string | null, base: string | null, source: string}} */
  let up;
  /** @type {string | null} */
  let baseRef;
  /** @type {string | null} */
  let baseBranch;
  /**
   * 把一个外部命令的输出**原样**转述出来 —— **含 stderr**。
   * 钩子与 git 都把关键的话写在 stderr，只转 stdout 等于把理由丢掉、
   * 只留一句「失败了」。本工具存在的理由就是别干这事。
   *
   * @param {{stdout:string,stderr?:string}} r 执行结果
   */
  const relay = (r) => {
    if (r.stdout.trim()) {
      log(r.stdout.trimEnd());
    }
    if (r.stderr?.trim()) {
      log(r.stderr.trimEnd());
    }
  };

  /* 旗标组合的合法性判在 `ship-args.mjs`（与 `parseArgs` 同一层 —— 那一层跟着「命令行
   * 长什么样」动；该次现场 现场把本文件顶过 900 行硬闸，按「声明层与机制层分开」
   * 迁出）。命中 ⇒ 逐行打出后停，一条 git / cnb 命令都不发。 */
  const flagErrors = flagConflicts(opt);
  if (flagErrors.length > 0) {
    for (const line of flagErrors) {
      log(line);
    }
    return CODE.NOT_RUN;
  }
  /** `--mode confirm`：合并 / 关单 / 删分支每步先问一次。确认应答器**恒定义**
   *  （造一个闭包不开 stdin，调用才读流），非 confirm 模式的三个调用点都在
   *  `modeConfirm` 分支里、一次也不会被走到 —— 这样 tsc 不需要跨 const 收窄，
   *  也不引入断言（ 对断言收窄零容忍）。可注入（`deps.confirm`，测试喂
   *  PassThrough）；缺省 = 读真实 stdin，fail-closed。 */
  const modeConfirm = opt.mode === "confirm";
  const confirmStep = deps.confirm ?? makeStdinConfirm();
  /** confirm 模式下被拒的动作（读数，不改退码；收尾结论行前汇总一遍）。 */
  const confirmSkipped = /** @type {string[]} */ ([]);

  /* ── 远端名与主干基线：在两道守卫（未知旗标 / `--only` 单独跑）之后解析一次 ──
   * push / PR 正文 / fetch / 「回读主干顶端」四段都要用它，所以不能等各段各自去推。
   *
   * ⚠️ 「上游 `@{u}`」与「主干基线」**不是同一件事**，这一格错过一次：
   * `git push -u origin feat/x` 把这条分支的上游设成**它在远端的副本**
   * （`origin/feat/x`），于是拿 `@{u}` 当基线就是 `feat/x...HEAD` —— 自己与自己比，
   * 结果恒空，碎片那一查报「0 份 ⇒ 单 PR 单变更不成立」。而撞上它的正是
   * **推送之后的那一次跑**，也就是 `pnpm ship --merge` 那一跳（实测在
   * `pnpm ship --no-wait` 上：exit 1「没有 changelog.d/ 碎片」）。
   * 所以远端名先落地，再取 `refs/remotes/<远端>/HEAD` 那条**本地就有**的符号引用
   * （零网络）当主干；两处都取不到时才退 `<远端>/master` 并标明是推的。
   *
   * 远端名同样是每台克隆自己的事实，不写死（并行检出里见过 `cnb`，本检出实测只有
   * `origin`）。推不出远端名时**不在这里**判红：
   * 各阶段拿 `up.remote === null` 自己退 NOT_RUN —— 「取不到远端」与
   * 「这一步跑出来是红的」是两件事（三态退出码那条口径）。 */
  const upRes = run("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  const remotesRes = run("git", ["remote"]);
  const headRes = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  const localBranch = headRes.stdout.trim();
  /* 第一趟只要「远端叫什么」—— 主干那条符号引用是按远端名去问的，得先知道远端名。 */
  const probe = resolveUpstream({
    upstream: upRes.stdout,
    remotes: remotesRes.stdout.split("\n"),
    localBranch,
  });
  up = resolveUpstream({
    upstream: upRes.stdout,
    remotes: remotesRes.stdout.split("\n"),
    localBranch,
    remoteHead: probe.remote
      ? run("git", ["symbolic-ref", "--quiet", `refs/remotes/${probe.remote}/HEAD`]).stdout
      : null,
  });
  /* 基线引用要**真的存在**才拿来比：拿不存在的 ref 做 `A...HEAD`，git 失败、stdout 为空，
   * 而这一查的语义是「这条分支带进来了什么」—— 空串会被读成「什么都没带」，
   * 一条听起来完全正当的假结论。所以正面验一次，验不到就往下标成「没有事实源」。 */
  baseRef =
    up.base !== null && run("git", ["rev-parse", "--verify", "--quiet", up.base]).status === 0
      ? up.base
      : null;
  /** 主干**分支名**（PR 的 `--base` 要的是它，不是 `<远端>/<分支>`）。推不出就不给
   *  `master` 兜底 —— 兜一个猜的分支名，报出来的是「PR 建到了不存在的主干上」。 */
  baseBranch = baseRef ? baseRef.split("/").slice(1).join("/") : null;

  /** 仓库 slug 与 cnb 在场性 —— 装配层的事实（阶段 0 的屏幕输出与「只补关」那一路都要用）。 */
  const slugRes = up.remote ? run("git", ["remote", "get-url", up.remote]) : { stdout: "" };
  let slug = parseSlug(slugRes.stdout);
  /* 留痕短名在**所有**要它的格子之前取一次：whoami、领取 / 结束 / 列表、preflight 的
   * 单子身份读数、PR 标签、关单后的结束评论。各格自己再读一次会让同一次跑里出现两套答案
   * （进程环境与 `.env` 在两次读之间变过就会分叉）。 */
  const who = readDevHandleWithSource({ root, env });
  /* 这台机器上「有没有人**真的**填过」是另一件事：取值链保证给得出名字，但
   * 「单子会建、标签打不上」那一档的判据（`ship-issue-new.mjs` 的回读）必须能分辨
   * 「你填了却没落地」与「这名字是取的、本来就不会有标签」。只看 `COMFYAPP_DEV_HANDLE`。 */
  const explicitHandle = handleFromProcessEnv({ root, env });
  const handle = who.name;
  /* ── 与主流程互斥的单件动作（`--whoami` / `--diagnose` / `--rerun-ci` /
   * `--branches` / 单子那几格 / 只补关）—— 分派与各自的互斥守卫都收在
   * `ship-standalone.mjs`，这里只决定「这一跳还要不要往下走」以及把**这一次** probe 的
   * cnb 在场性带出去（后面每段都要它，别 probe 第二遍）。 */
  const standalone = await runStandaloneAction({
    opt,
    run,
    log,
    relay,
    probeCnb,
    slug,
    up,
    localBranch,
    root,
    resolveDir,
    handle,
    whoSource: who.source,
    explicitHandle,
    mkTmp,
    settle: (cs) => finish(cs),
    env,
    /* 落盘 sink 的 argv 记账与它是同一个表达式（`ship-result.mjs` 里 `deps.args ??
     * scriptArgs()`）—— `--status` 靠它把「本地上一次跑」里的本跑记录跳过。 */
    currentArgv: deps.args ?? scriptArgs(),
    fetchImpl: deps.fetchImpl ?? globalThis.fetch,
    sleep,
  });
  if (standalone.handled) {
    return standalone.code;
  }
  const cnbOk = standalone.cnbOk;

  // ── 阶段 0：preflight（实现见 `ship-preflight.mjs`）──────────────
  if (want("preflight")) {
    const pf = await runPreflightStage({
      run,
      log,
      relay,
      opt,
      root,
      up,
      baseRef,
      baseBranch,
      slug,
      cnbOk,
      handle,
      handleSource: who.source,
      explicitHandle,
      readInstances: deps.readInstances ?? readAppInstances,
    });
    codes.push(...pf.codes);
    if (pf.action === "stop") {
      return pf.code;
    }
    if (pf.action === "finish") {
      return finish(codes);
    }
    if (pf.action === "dry-run") {
      return CODE.GREEN;
    }
    /* slug 由 preflight 的 `!slug` 闸收窄后带回：阶段 0 之后的平台动作不再面对 null。 */
    const { branch, frags, landableFrags, staged, unstagedModified, untracked, sha } = pf;
    slug = pf.slug;
    /* 落地验真的碎片面 = 本分支带进来的那几份（）：工作区在途的下一件差事
     * 的碎片不属于这次合并的证据，混进去会把下一次合并误判成「没验真」。 */
    const mergeFrags = /** @type {string[] | undefined} */ (landableFrags) ?? frags;
    /* 「走到哪了」第一格：阶段名 + 关键身份。进度与退码是两套信息 ——
     * 这一行说「预检走完了」，结论那行才说「结果是什么」。 */
    reportStage(log, "预检通过", {
      branch,
      sha: short(sha),
      repo: slug,
      碎片: `${frags.length} 份`,
    });

    // ── 阶段 1：commit（实现见 `ship-local.mjs`，判据仍在 `ship-core.mjs`）──
    if (want("commit")) {
      const r = runCommitStage({
        opt,
        root,
        staged,
        unstagedModified,
        untracked,
        log,
        run,
        relay,
      });
      codes.push(...r.codes);
      if (r.stop) {
        return finish(codes);
      }
    }

    // ── 阶段 2：push（合并前固定动作由 pre-push 钩子自己跑）────
    if (want("push")) {
      const r = runPushStage({
        up,
        branch,
        root,
        resolveDir,
        log,
        run,
        relay,
      });
      codes.push(...r.codes);
      if (r.stop) {
        return finish(codes);
      }
    }

    // ── 阶段 3-6：平台侧（需要 cnb，实现见 `ship-platform.mjs`）──
    if (!cnbOk) {
      codes.push(CODE.NOT_RUN);
      return finish(codes);
    }
    /* 跑期内切分支即漂移：阶段 0 抬头记的是那时的分支，而平台段（PR 的
     * `--head`、轮询归属的 sha）若按**现读**的 HEAD 取数，外部一次 `git checkout` 就会让
     * 「抬头记的分支」与「轮询读的 sha」在同一次跑里互相矛盾，且轮询会为另一条分支的
     * sha 空等。所以在进入平台段之前复核一次：分支被换 ⇒ 停（2），不拿不自洽的读数往下走。
     * commit 段正常加笔不算漂移 —— 分支名不变，只有 sha 前进，而 sha 正是在这里钉住一次、
     * 供 PR / 轮询 / 判决全程复用的。 */
    const branchNow = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
    if (branchNow !== branch) {
      log(
        `[ship] 跑期内分支被切换（${branch} → ${branchNow || "(取不到)"}）⇒ 停（${codeTag(
          CODE.GUARD_REFUSED,
        )}）：` +
          "本轮前面的读数记的是旧分支，而平台动作会落到新分支上，两者已经不自洽。" +
          "回到原来的分支重跑（PR 已存在会复用，不重建）。",
      );
      codes.push(CODE.GUARD_REFUSED);
      return finish(codes);
    }
    const newSha = run("git", ["rev-parse", "HEAD"]).stdout.trim();

    if (want("pull-request")) {
      /* `--pr-body-file` 是**输入端**：只读一处，读完把原文交给平台段（建 PR 与复用
       * 更新都吃同一份）。读不到 / 空文件在这里停（2）—— 给了旗标却发一份空正文，
       * 在屏幕上与「不给旗标」分不开，而这两件的本意正相反。
       * 原文里的 `Closes` 只提示、不改写：关单是统一动作（合并后 `--close-issue`），
       * 但删不删是人的判断，脚本不替他改正文。 */
      let prBody = null;
      if (opt.prBodyFile) {
        const bodyPath = path.resolve(root, opt.prBodyFile);
        try {
          prBody = fs.readFileSync(bodyPath, "utf8");
        } catch {
          log(
            `[ship] --pr-body-file 读不到（${bodyPath}）⇒ 正文没有落点，PR 不建也不更新（${codeTag(
              CODE.NOT_RUN,
            )}）。`,
          );
          codes.push(CODE.NOT_RUN);
          return finish(codes);
        }
        if (!prBody.trim()) {
          log(
            `[ship] --pr-body-file 给的是空文件（${bodyPath}）⇒ 不把「空」当成「没给」：` +
              `这一格按用法错停下（${codeTag(CODE.NOT_RUN)}）。`,
          );
          codes.push(CODE.NOT_RUN);
          return finish(codes);
        }
        if (mentionsCloses(prBody)) {
          log(
            "[ship] --pr-body-file 的正文里有 `Closes`：本项目的关单是统一动作" +
              "（合并验真之后由 `--close-issue` 收），单条 PR 不自己关单 —— 已按原文注入、不改写。",
          );
        }
      }
      const { number, stop } = createOrReusePull({
        run,
        log,
        mkTmp,
        root,
        slug,
        branch,
        frags: mergeFrags,
        baseRef,
        baseBranch,
        explicitTitle: opt.title,
        titleFallback: noCommitTitleFallback(opt),
        handle,
        prBody,
      });
      /* 该次现场：收口码由那一格给（冲突 ⇒ 3 / 已落地守卫 ⇒ 6 / 建不出来 ⇒ 2），
       * 出口话术在那一格已经念过；冲突的 PR 平台不会派生 CI，往下走（轮询最长
       * 45 分钟预算）只是把同一句「没有结论」推迟。 */
      if (stop !== null) {
        codes.push(stop);
        return finish(codes);
      }
      if (!number) {
        codes.push(CODE.NOT_RUN);
        return finish(codes);
      }
      codes.push(CODE.GREEN);

      // ── 阶段 4：poll ─────────────────────────────────────────
      if (!(want("poll") && opt.wait)) {
        log("[ship] 跳过轮询（--no-wait / --only）⇒ 不合并。");
        codes.push(CODE.GREEN);
        return finish(codes);
      }
      /* 轮询是这条链上最长的等待：段内读数由 `pollUntilTerminal`
       * 自己打，这条线补的是「它已经等了多久」—— 一段 20 秒没动静时读得出。 */
      const pollProgress = startProgress({ label: "CI 轮询", intervalMs: 20_000 });
      let poll;
      try {
        poll = await pollUntilTerminal({
          run,
          log,
          slug,
          newSha,
          now,
          sleep,
          number,
          baseRef,
        });
      } finally {
        pollProgress.done();
      }
      if (poll.stop !== null) {
        codes.push(poll.stop);
        return finish(codes);
      }
      const { buildState, buildSn } = poll;

      // ── 阶段 5：verdict ──────────────────────────────────────
      if (want("verdict")) {
        codes.push(reportVerdict({ run, log, slug, number, buildState, buildSn, baseRef }));
        /* 判红 ⇒ 自动回读一次 GA 失败日志（规范 §13.6）：台面上直接给出 run / job /
         * step / 注解 / 窗口 / 一行归因；没有令牌只念一行，不改三态（`runGhLogsOnRed`
         * 的返回值刻意不进 `codes` —— 日志取不到不等于判红）。 */
        await runGhLogsOnRed({
          buildState,
          number,
          repo: slug,
          /* CNB 侧优先读 relay 正文：判红时本地从站内取日志，
           * 不必出站 github.com。`run` / `slug` 与主流程同一份执行者与坐标。 */
          cnbIo: slug ? { run, slug } : undefined,
          env,
          log,
          fetchImpl: deps.fetchImpl ?? globalThis.fetch,
          sleep,
          dryRun: opt.dryRun,
        });
      }

      // ── 阶段 6-8：终局三跳（合并 / 关单 / 删分支）—— 模式下的装配 ──
      /* 实现收在 `ship-mode.mjs` 的 `runFinalStages`（）：问不问 / 跳不跳 /
       * 念什么出口是「模式怎么改变阶段 6–8 的走法」，与装配层的变化方向不同；
       * 判定本身仍在 `ship-platform` / `ship-close`。`landed` 由合并那一跳在
       * **验真之后**就地填（阶段 7 要从它的标题本体取号，那里不回推 —— 合并会把
       * HEAD 挪走，`pickTitle` 那时算不出这条分支的第一笔）；`confirmSkipped`
       * 是同一个数组的引用，`finish()` 在结论行之前汇总它。 */
      const landed = { title: "", sha: "", verified: false };
      const fin = await runFinalStages({
        run,
        log,
        want,
        opt,
        modeConfirm,
        confirmStep,
        confirmSkipped,
        slug,
        number,
        frags: mergeFrags,
        baseRef,
        up,
        buildState,
        branch,
        landed,
        handle,
        handleExplicit: who.explicit,
        mkTmp,
      });
      codes.push(...fin.codes);
    }
  }

  return finish(codes);

  /**
   * @param {number[]} cs 各段结论
   * @returns {number} 合并后的退出码
   */
  function finish(cs) {
    /* 一条结论都没有 ≠ 「都跑了且是绿的」。这一格错过一次：`--only=commit` /
     * `--only=push` / `--only=pull-request` 会把阶段 0 整段跳过（后面每一段都嵌在
     * `want("preflight")` 里面），于是 `cs` 是空数组，而 `combineShipCodes([])`
     * 回 `0` —— 屏幕上落出「全绿到终态」，实际**一段都没跑**。三态口径里那第三条
     * 「没跑起来 ⇒ 2」本来就是给这种形状准备的，只是空数组此前没人接。
     * 空账这一格按 `NOT_RUN` 而不是按「请求过的阶段列表」判：将来再加段、或有人
     * 把某段改成条件跳过，都掉不进同一个假绿灯。 */
    if (cs.length === 0) {
      log(
        `[ship] 本次没有任何一段落下结论${opt.only ? `（--only=${opt.only} 用不上：阶段 0 之外的每一段都排在它后面）` : ""}` +
          " ⇒ 记「没跑起来」（exit 2），**不是**「通过」。",
      );
      return CODE.NOT_RUN;
    }
    const code = combineShipCodes(cs);
    /* 单件动作的 0 只表示「这一件做完了」，不是「写链跑到绿到终态」——
     * 码表那句「全绿到终态」在 `--result` 轮询一个 running 的后台跑时会和上一行
     * 「没给结论」直接打架。结论行因此按「这次跑的是什么」分词：
     * 写链继续用码表词，单件动作用「单件动作完成」，被跟踪那一跑的死活另有正文交代。 */
    const word = singleActionSettled(opt)
      ? "单件动作完成（**不代表**写链绿到终态）"
      : code === CODE.GREEN
        ? "全绿到终态"
        : code === CODE.RED
          ? "有事实是红的"
          : "有一步没跑起来（**不等于**通过）";
    /* 确认模式的跳过必须在结论行**之前**汇总（结论行之后再补一行，就成了
     * 「一句声明被自己的下一行修正」的形状）。跳过不是失败 —— 但也不许长得像执行过。 */
    if (confirmSkipped.length > 0) {
      log(
        `[ship] 确认模式：${confirmSkipped.length} 个动作未授权被跳过（${confirmSkipped.join("、")}）` +
          " —— 各自的手动出口在上面，**跳过不是执行过**。",
      );
    }
    log(`[ship] 结论：exit ${code} —— ${word}`);
    return code;
  }
}
