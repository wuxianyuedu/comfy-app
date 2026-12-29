import { mkdirSync as realMkdirSync, writeFileSync as realWriteFileSync } from "node:fs";
import path from "node:path";
import {
  describeLfsCheckFailure,
  explainRemoteProbeFailure,
  renderMirrorSummary,
  writeDispatchState,
} from "./ci-mirror-failure-report.mjs";
import { pushLfsObjects } from "./ci-mirror-lfs-push.mjs";
import {
  buildRunName,
  dispatchPayload,
  EVENT_TYPE,
  MANUAL_PR_MARKER,
  resolvePrTitle,
} from "./ci-mirror-payload.mjs";
import { verifyLfsObjects, verifyPushedRef } from "./ci-mirror-push-verify.mjs";
import {
  PUSH_MAX_ATTEMPTS,
  realRunGit,
  realSleep,
  runGitWithRetry,
  VERIFY_MAX_ATTEMPTS,
} from "./ci-mirror-retry-policy.mjs";
import { createWireBudget } from "./ci-mirror-wire-budget.mjs";
/**
 * 收尾小结的入参（去掉 `prefix` / `readout`，由各档闭包自己给）。
 * @typedef {Omit<Parameters<typeof renderMirrorSummary>[0], "prefix" | "readout">} MirrorSummaryFields
 */
/** 三态退码与仓内其余档同口径（`0` 有结论 / `1` 有事实是红 / `2` 没跑起来）。 */
export const CODE = { FAIL: 1, NO_FACT: 2, OK: 0 };
/** 镜像仓库缺省坐标（`GITHUB_MIRROR_REPO` 可覆盖）。 */
export const DEFAULT_REPO = "wuxianyuedu/comfy-app";
/** `--master` 模式推的目标分支（GitHub 侧的默认分支；CNB `master` 的唯一镜像出口）。 */
export const MASTER_REF = "master";
/** 本仓检出根（`scripts/` 的上一层）—— 所有 git 子进程在这里跑，不靠继承的工作目录。 */
export const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * 本格那次 `git push` 的完整参数表（含一条「不带本仓钩子」的 `-c`）。
 *
 * 为什么钩子必须被关掉（文件头第 6 条）：平台侧检出是一棵工作区，`.githooks/pre-push`
 * 对每一次 `git push` 都跑，而它判的是「这条分支要不要合进本仓 `master`」—— 与「在镜像
 * 仓库上写一个专属 ref」没有关系。它跑了只会把这一格拦在自己的前置条件上（远端的
 * `refs/remotes/**` 在平台检出里并不存在）。
 *
 * 关的是**这一次调用**（`-c`），不是 `git config`：不落盘、不改检出状态，也就没有
 * 「改完忘了改回去」这一种失败形态。
 *
 * @param {string} url 带凭据的推送 URL
 * @param {string} ref 目标 ref 全名（`refs/heads/...`）
 * @returns {string[]} git 参数表
 */
export function pushArgs(url, ref) {
  return ["-c", "core.hooksPath=", "push", "--force", url, `HEAD:${ref}`];
}

/**
 * 镜像 ref 名：按 PR 请求 ID 收口的专属分支（不带 `refs/heads/` 前缀）。
 *
 * @param {string} iid 平台注入的 PR 请求 ID（纯数字）
 * @returns {string} 形如 `cnb-pr-2649`
 */
export function mirrorRefFor(iid) {
  return `cnb-pr-${iid}`;
}

/**
 * 回显脱敏：把令牌的每一次出现换成占位（URL 形态与裸值形态都覆盖）。
 *
 * @param {string} text 待回显文本
 * @param {string} secret 令牌原值
 * @returns {string} 脱敏后的文本
 */
export function sanitize(text, secret) {
  if (!secret) {
    return text;
  }
  return text.split(`${secret}@`).join("***@").split(secret).join("***");
}

/**
 * 组装推送 URL（令牌只进这一处，回显必须先过 {@link sanitize}）。
 *
 * 用户名：fine-grained PAT 有「必须用真实 GitHub 用户名」的实测反馈（classic 用
 * `oauth2` 通），所以用户名可由 `GITHUB_MIRROR_USER` 覆盖，缺省 `oauth2`；
 * 两形态都支持用户名任意。「值本身失效」与「形态不对」在同一句
 * 「Invalid username or token」里分不开 —— 现场先拿真值在本地 `ls-remote` 定值。
 *
 * @param {string} repo `owner/repo`
 * @param {string} token GitHub 令牌
 * @returns {string} 带 Basic 凭据的 HTTPS URL
 */
export function buildPushUrl(repo, token, user = "oauth2") {
  return `https://${user}:${token}@github.com/${repo}.git`;
}

/**
 * 从环境变量收口本次镜像的上下文；缺哪件就念哪件（fail-closed 的「读数」半边）。
 *
 * @param {{env: Record<string, string | undefined>, runGit: (args: string[]) => {code: number, stdout: string, stderr: string}}} io
 * @returns {{ok: true, repo: string, token: string, iid: string, ref: string, headSha: string, mergeTree: string, baseSha: string, cnbCommit: string, cnbMergeSha: string} | {ok: false, reasons: string[]}}
 */
export function resolveContext(io) {
  const { env, runGit } = io;
  const reasons = [];
  const token = env["GITHUB_MIRROR_TOKEN"] ?? "";
  if (!token.trim()) {
    reasons.push("`GITHUB_MIRROR_TOKEN` 未配置（平台侧注入；本地自查用 --dry-run）");
  }
  const iid = (env["CNB_PULL_REQUEST_IID"] ?? "").trim();
  if (!/^\d+$/.test(iid)) {
    reasons.push("`CNB_PULL_REQUEST_IID` 不是纯数字（本格只挂在 PR 流水线的质量门禁那一档上）");
  }
  const headSha = runGit(["rev-parse", "HEAD"]);
  if (headSha.code !== 0 || !/^[0-9a-f]{40}$/i.test(headSha.stdout.trim())) {
    reasons.push(`git rev-parse HEAD 取不到（exit ${headSha.code}）`);
  }
  /* 树指纹（相关记录）：进 payload 的 `merge_tree` 供 GA 配方格核对检出树；取不到留空（GA 侧只打印不核对）。 */
  const mergeTree = runGit(["rev-parse", "HEAD^{tree}"]);
  if (reasons.length > 0) {
    return { ok: false, reasons };
  }
  return {
    /* base sha 只进 payload（GitHub 侧对账用），缺席不阻断 —— 那一格不读它。 */
    baseSha: (env["CNB_PULL_REQUEST_TARGET_SHA"] ?? "").trim(),
    /* CNB_COMMIT（源分支 head）也只进 payload：GitHub 侧重档的「格式化提交与行为改动
     * 分离」判据（reformat-preview-range.mjs）需要它才能认出合成合并预览的两个父。
     * 缺席不阻断 —— 缺了那一档照旧退「没判」，与 CNB 侧缺变量的行为一致。 */
    cnbCommit: (env["CNB_COMMIT"] ?? "").trim(),
    /* PR 预合并 sha（CNB 平台合成的 merge 提交）= commit-statuses 的 sha。
     * GA 回调 build 必须绑这一笔才能把终态写进那张 statuses 集合；与 headSha
     * 「同树不同 sha」，别拿本跑 HEAD 顶替（相关记录探针读数）。 */
    cnbMergeSha: (env["CNB_PULL_REQUEST_MERGE_SHA"] ?? "").trim(),
    headSha: headSha.stdout.trim(),
    mergeTree: /^[0-9a-f]{40}$/i.test(mergeTree.stdout.trim()) ? mergeTree.stdout.trim() : "",
    iid,
    ok: true,
    ref: mirrorRefFor(iid),
    repo: (env["GITHUB_MIRROR_REPO"] ?? DEFAULT_REPO).trim(),
    token: token.trim(),
  };
}

/**
 * `--master` 模式的上下文收口：push 事件上没有 `CNB_PULL_REQUEST_IID`，要的两件
 * 只有令牌与 HEAD；ref 恒为 {@link MASTER_REF}（文件头「--master」一节）。
 *
 * @param {{env: Record<string, string | undefined>, runGit: (args: string[]) => {code: number, stdout: string, stderr: string}}} io
 * @returns {{ok: true, repo: string, token: string, ref: string, headSha: string} | {ok: false, reasons: string[]}}
 */
export function resolveMasterContext(io) {
  const { env, runGit } = io;
  const reasons = [];
  const token = env["GITHUB_MIRROR_TOKEN"] ?? "";
  if (!token.trim()) {
    reasons.push(
      "`GITHUB_MIRROR_TOKEN` 未配置（push 流水线经 imports 注入；本地自查用 --dry-run）",
    );
  }
  const headSha = runGit(["rev-parse", "HEAD"]);
  if (headSha.code !== 0 || !/^[0-9a-f]{40}$/i.test(headSha.stdout.trim())) {
    reasons.push(`git rev-parse HEAD 取不到（exit ${headSha.code}）`);
  }
  if (reasons.length > 0) {
    return { ok: false, reasons };
  }
  return {
    headSha: headSha.stdout.trim(),
    ok: true,
    ref: MASTER_REF,
    repo: (env["GITHUB_MIRROR_REPO"] ?? DEFAULT_REPO).trim(),
    token: token.trim(),
  };
}

/**
 * 执行镜像：推 LFS 对象 → 核对对象 → 推 HEAD → 回读远端 ref → 派发。每一跳各自独立成读数，前一跳没通后一跳不发。
 *
 * @param {{env: Record<string, string | undefined>, fetchImpl?: typeof fetch, runGit?: typeof realRunGit, sleep?: (ms: number) => Promise<void>, now?: () => number, dryRun?: boolean, log?: (line: string) => void, readout?: boolean, once?: boolean, root?: string, writeFileSync?: (file: string, data: string) => void, mkdirSync?: (dir: string, opts: object) => void, cnbJson?: (run: any, args: string[]) => any}} io
 *   `cnbJson` 是 PR 标题回读的取数动作（`ci-mirror-payload.mjs`；用例给假件，
 *   缺省走真 `cnb` 子进程）。
 * @returns {Promise<number>} 仓内三态退码
 */
export async function runMirror(io) {
  const { dryRun = false, env } = io;
  const log =
    io.log ??
    ((line) => {
      console.log(line);
    });
  const readout = io.readout ?? false;
  /* once（相关记录）：托管机实验档「四跳各只试一次」（推送 / 回读 / LFS 推送 /
   * LFS 核对，最后一跳自相关记录起一并纳入）。墙钟预算照旧（首刀不裁的纪律不变），
   * 次数收到 1 —— 「失败了也不重试」是这一档的实验语义本身，不是预算的副产品。 */
  const once = io.once ?? false;
  /** 收尾小结（相关记录）：每个终局都把 wire / LFS / 派发并排成**最后一行**。
   *  @param {MirrorSummaryFields} fields */
  const summarize = (fields) => {
    log(renderMirrorSummary({ prefix: "mirror", readout, ...fields }));
  };
  /* 派发形状落盘（相关记录）：主列末尾那一格 `GitHub 判决回读` 读它，从而在「本跑
   * 根本没派发」时不再把 45m 轮询预算花完。落盘失败不改本格三态。 */
  const { root = ROOT, writeFileSync = realWriteFileSync, mkdirSync = realMkdirSync } = io;
  /** @param {boolean} d @param {string} r */
  const leave = (d, r) => {
    writeDispatchState(writeFileSync, root, { dispatched: d, reason: r }, mkdirSync);
  };
  const fetchImpl = io.fetchImpl ?? fetch;
  const runGit = io.runGit ?? realRunGit;
  const sleep = io.sleep ?? realSleep;
  const ctx = resolveContext({ env, runGit });
  if (!ctx.ok) {
    for (const reason of ctx.reasons) {
      log(`[mirror] 没跑起来的原因：${reason}`);
    }
    log("[mirror] 结论：exit 2 —— 有一步没跑起来（不等于通过，也不等于「没有要同步的」）");
    summarize({ lfs: null, wire: "没跑（前提没配齐）" });
    leave(false, "前提没配齐（令牌 / IID / HEAD 取不到）⇒ 派发没发生");
    return CODE.NO_FACT;
  }
  const url = buildPushUrl(
    ctx.repo,
    ctx.token,
    (env["GITHUB_MIRROR_USER"] ?? "").trim() || "oauth2",
  );
  /* PR 标题：读不到就留空，不判红、不改三态（`ci-mirror-payload.mjs` 口径 1）。
   * dry-run 刻意不读平台 —— 它承诺「不发任何请求」，那一档看到的是回落格式。 */
  const prTitle = dryRun ? "" : resolvePrTitle({ cnbJson: io.cnbJson, env, iid: ctx.iid, log });
  /* 相关记录：没有 PR 号的那一档（按需派发 `workflow_dispatch` 走的是同一个脚本、
   * 但没有 IID）**显式**送一枚 `manual` 当 run 标题的前缀 —— 否则 GA 的 run 列表上
   * 一串 `PR #manual · <sha>` 既念不出「哪张 PR / 哪张单」，也读不出「这是按需档」
   * 与「自动档漏了 PR 号」的区别。自动档（有 IID）一字不变。 */
  const prLabel = ctx.iid === "" ? MANUAL_PR_MARKER : ctx.iid;
  const payload = dispatchPayload({
    baseSha: ctx.baseSha,
    cnbCommit: ctx.cnbCommit,
    cnbMergeSha: ctx.cnbMergeSha,
    headSha: ctx.headSha,
    mergeTree: ctx.mergeTree,
    prNumber: ctx.iid,
    ref: ctx.ref,
    title: prTitle,
  });
  const baseNote = ctx.baseSha
    ? ` · base ${ctx.baseSha.slice(0, 8)}`
    : " · base 缺席（payload 留空）";
  /* 配方（相关记录）：base/head/merge_tree 三元组是这一跑的快照身份，GA 配方格打同一套字段名对账同树。 */
  log(
    `[mirror] 计划：HEAD ${ctx.headSha.slice(0, 8)} · tree ${ctx.mergeTree || "缺席"} → ` +
      `${ctx.repo}:${ctx.ref} · LFS 增量推送 → 推 refs · 派发 ${EVENT_TYPE}${baseNote}`,
  );
  /* 派发前的自证：这一跑在 GitHub run 列表里会叫什么（与 workflow 的 run-name 同口径）。
   * 读不到标题时这一行就是老格式 —— 一眼能看出「标题没读到」而不是「标题渲染坏了」。
   * 按需档（没有 PR 号）交给工作流那侧的 `pr_label` 送词，这里只念「会叫什么」。 */
  log(
    `[mirror] GitHub run 标题：${buildRunName({
      prNumber: prLabel,
      sha: ctx.headSha,
      title: prTitle,
      cnbCommit: ctx.cnbCommit,
    })}`,
  );
  if (dryRun) {
    log("[mirror] DRY-RUN：没推也没派发，payload 如下 ——");
    log(JSON.stringify(payload, null, 2));
    log(
      "[mirror] DRY-RUN：实跑时先 LFS 增量推送（不带 --all，失败 ⇒ exit 1 不派发）再推 refs、回读、派发",
    );
    return CODE.OK;
  }
  /* 不再先探活（相关记录的现场：探活 6 次耗 201s、一次内容推送都没发起）。网络不通时
   * push 自己的回话与 ls-remote 同一形，双跳只是把同一次出网试两遍；这里第一刀就是内容推送，
   * egress 类才重试，预算从这一刀起算。
   *
   * ⚠️ 顺序是 **LFS 对象先推、refs 后推**（文件头第 9 条）：GitHub 的 pre-receive 会拒掉
   * 「推送里引用到的 LFS 对象远端还不存在」的那一推（`GH008: … unknown Git LFS objects`），
   * 反过来排就是死锁 —— refs 推不进去时 LFS 那一跳永远轮不到，新加 LFS 资产的 PR 必红。
   * 对象核对通过才推 refs：对象没到齐时推了 refs 也只是让 GitHub 侧拿指针文件跑假红。 */
  const lfs = await pushLfsObjects({
    log,
    maxAttempts: once ? 1 : undefined,
    prefix: "mirror",
    runGit,
    runGitWithRetry,
    sanitize,
    sleep,
    token: ctx.token,
    url,
  });
  if (lfs.code !== CODE.OK) {
    log(
      "[mirror] 结论：exit 1 —— LFS 对象没送过去（refs 还没推）⇒ 不推 refs、不派发（先让 lfs 那一跳通过）",
    );
    summarize({
      elapsedMs: lfs.elapsedMs,
      failure: lfs.failure,
      lfs: false,
      objects: lfs.objects,
      retries: lfs.attempts - 1,
      wire: "没跑（LFS 先行，还没到这一跳）",
    });
    leave(
      false,
      `LFS 对象没送过去（${lfs.failure?.label ?? "类别见上一行"}）⇒ refs 没推、派发没发生`,
    );
    return lfs.code;
  }
  /* `git lfs push` 退 0 也不等于对象在远端可下载：按 batch API 逐个核对，别只看退出码。
   * 它同样排在 refs 之前（GH008 认的就是「对象在不在远端」）。 */
  const lfsCheck = await verifyLfsObjects({
    fetchImpl,
    log,
    /* 这一跳的韧性：与 refs 回读 / LFS 推送同口径（网络抖动 / 远端 5xx 重试），`--once` 档仍各只试一次。 */
    maxAttempts: once ? 1 : VERIFY_MAX_ATTEMPTS,
    now: io.now,
    prefix: "mirror",
    repo: ctx.repo,
    runGit,
    sleep,
    token: ctx.token,
  });
  if (lfsCheck.code !== CODE.OK) {
    log(`[mirror] 结论：exit ${String(lfsCheck.code)} —— ${lfsCheck.note}`);
    /* 这一跳没有 git-lfs 原话，给小结专属读数，别落回「其他」那类缺省。 */
    summarize({
      elapsedMs: lfs.elapsedMs,
      failure: describeLfsCheckFailure(lfsCheck.note),
      lfs: false,
      objects: lfsCheck.objectsText,
      retries: lfs.attempts - 1 + (lfsCheck.attempts - 1),
      wire: "没跑（LFS 先行，还没到这一跳）",
    });
    leave(false, `LFS 对象核对没通过（${lfsCheck.note}）⇒ refs 没推、派发没发生`);
    return lfsCheck.code;
  }
  log(`[mirror] LFS 对象回读：${lfsCheck.note}`);
  /* 推送预算的起点就在**推 refs 第一刀之前**（`ci-mirror-wire-budget.mjs` 的语义没变）：
   * LFS 先行之后不能把起点提到格子上头 —— 那会让 LFS 的 60s 预算 + 首刀 240s 吃掉推送的重试窗。 */
  const wireBudget = createWireBudget(io.now);
  const push = await runGitWithRetry(pushArgs(url, `refs/heads/${ctx.ref}`), {
    budgetMs: wireBudget(),
    label: "推送",
    log,
    maxAttempts: once ? 1 : PUSH_MAX_ATTEMPTS,
    now: io.now,
    prefix: "mirror",
    runGit,
    sleep,
  });
  if (push.code !== 0) {
    const pushText = sanitize(`${push.stdout}\n${push.stderr}`, ctx.token);
    log(`[mirror] 推送本身没通（exit ${push.code}）：${explainRemoteProbeFailure(pushText)}`);
    for (const line of pushText.split("\n")) {
      if (line.trim()) {
        log(`[mirror]   ${line}`);
      }
    }
    log(
      "[mirror] 结论：exit 2 —— 前提没落地（egress / 目标仓库 / 令牌这三层之一，看上面那句是哪一种；不是这一格判出的红）",
    );
    summarize({
      elapsedMs: lfs.elapsedMs,
      lfs: true,
      objects: lfs.objects,
      retries: lfs.attempts - 1 + (push.attempts - 1),
      wire: `败（exit ${String(push.code)}）`,
    });
    leave(
      false,
      `refs 推送没通（exit ${String(push.code)}：egress / 仓库 / 令牌三层之一）⇒ 派发没发生`,
    );
    return CODE.NO_FACT;
  }
  /* 推成功 ≠ 远端那条 ref 前进到了本次 HEAD：回读一次，按远端事实交账（见 verify 模块头）。 */
  const refCheck = await verifyPushedRef({
    headSha: ctx.headSha,
    log,
    maxAttempts: once ? 1 : VERIFY_MAX_ATTEMPTS,
    now: io.now,
    prefix: "mirror",
    ref: `refs/heads/${ctx.ref}`,
    runGit,
    runGitWithRetry,
    sanitize,
    sleep,
    token: ctx.token,
    url,
  });
  if (refCheck.code !== CODE.OK) {
    log(`[mirror] 结论：exit ${String(refCheck.code)} —— ${refCheck.note}`);
    summarize({
      elapsedMs: lfs.elapsedMs,
      lfs: true,
      objects: lfs.objects,
      retries: lfs.attempts - 1 + (push.attempts - 1),
      wire: `推了但没到位（${refCheck.note}）`,
    });
    leave(false, `refs 推送后回读不符（${refCheck.note}）⇒ 派发没发生`);
    return refCheck.code;
  }
  log(`[mirror] 推送后回读：${refCheck.note}`);
  const wireNote = `通（refs/heads/${ctx.ref} @ ${ctx.headSha.slice(0, 8)}）`;
  let res;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${ctx.repo}/dispatches`, {
      body: JSON.stringify(payload),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": "application/json",
        "User-Agent": "comfy-app-cnb-mirror",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      method: "POST",
      /* 派发跳的墙钟预算（相关记录）：不挂到 undici 默认超时。 */
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    log(`[mirror] 派发请求没跑起来（网络层）：${String(error)}`);
    summarize({
      dispatch: "没跑（网络层）",
      elapsedMs: lfs.elapsedMs,
      lfs: true,
      objects: lfs.objects,
      retries: lfs.attempts - 1,
      wire: wireNote,
    });
    leave(false, "派发请求在网络层没跑起来 ⇒ 派发没发生");
    return CODE.NO_FACT;
  }
  if (res.status !== 204) {
    const body = await res.text().catch(() => "");
    log(`[mirror] 派发被拒：HTTP ${res.status}（payload 与令牌都在，拒的是请求本身）`);
    if (body.trim()) {
      log(`[mirror]   ${sanitize(body, ctx.token)}`);
    }
    summarize({
      dispatch: `败（HTTP ${String(res.status)}）`,
      elapsedMs: lfs.elapsedMs,
      lfs: true,
      objects: lfs.objects,
      retries: lfs.attempts - 1,
      wire: wireNote,
    });
    leave(false, `派发被拒（HTTP ${String(res.status)}）⇒ GitHub 侧没有这一跑`);
    return CODE.FAIL;
  }
  log(`[mirror] ✓ 已推 ${ctx.repo}:${ctx.ref} @ ${ctx.headSha.slice(0, 8)} · 已派发 ${EVENT_TYPE}`);
  summarize({
    dispatch: "通",
    elapsedMs: lfs.elapsedMs,
    lfs: true,
    objects: lfs.objects,
    retries: lfs.attempts - 1,
    wire: wireNote,
  });
  leave(
    true,
    `已派发 ${EVENT_TYPE}（${ctx.repo}:refs/heads/${ctx.ref} @ ${ctx.headSha.slice(0, 8)}）`,
  );
  return CODE.OK;
}

/**
 * `--master` 那一档的执行面（`runMasterMirror`）在 `ci-github-mirror-master.mjs`
 * （相关记录：两份文件都在 §12.6 R5 的 900 行闸内）。它反过来要 import 本文件的判据与话术，
 * 静态互相 import 会成环 ⇒ 入口那段**动态**取它，这里不转出。
 */

/**
 * 退码出口：读数档与承重档之间的那**唯一一道**分界（相关记录）。
 *
 * `--readout` 只折「对外那一位数」：上面每一行照旧念自己的三态原值（`结论：exit 2 —— …`），
 * 所以「这一格没判成事」与「这一格是被折成 0 的、因为它不承重」在读数里分得开。
 * 旗标已在相关记录期望第 3 条落地时摘除（同批把 `.cnb.yml` 主列 `GitHub 镜像同步` /
 * `GitHub 判决回读` 两格的 `--readout` 一并摘掉）：现在 `readout=false` 走真实三态退码，
 * 推不出去/派发失败即退非零、直接拦合并 —— 这正是期望第 3 条要的 fail-closed。
 *
 * @param {number} code `runMirror()` 给出的三态
 * @param {boolean} readout 读数档（本地自查 / 回退；PR 与 push 两条平台侧出口都不带）
 * @returns {number} 交给进程的退出码
 */
export function exitCodeFor(code, readout) {
  return readout ? CODE.OK : code;
}

/**
 * 入口**装载**那一跳的墙钟上限（文件头第 10 条，`861623ced` 的回归）。
 *
 * 只界「动态 import `ci-github-mirror-master.mjs`」这一个最无终点的等待：它是本地盘上
 * 的模块装载（正常 <1s），30s 给的是冷启动 / 杀软扫描的余量。
 * **为什么不界整层**：跑起来之后的推送 240s、LFS 首刀 240s 各自都有上限（另有两次回读各
 * 60s），合计在 `.cnb.yml` 那格 `timeout: 10m` 的外框里；再压一个更小的数会把「慢但活着」误判成
 * 悬挂，压一个更大的数又落在 10m 之外 ⇒ 形同虚设（这条上限必须是「装载」的）。
 *
 * @type {number}
 */
export const MIRROR_ENTRY_TIMEOUT_MS = 30_000;

/** @param {unknown} h 定时器句柄 @returns {h is ReturnType<typeof setTimeout>} 是否可以交给 clearTimeout（非句柄值本就是空操作） */
export const isTimeoutHandle = (h) =>
  typeof h === "number" || typeof h === "string" || (typeof h === "object" && h !== null);
