#!/usr/bin/env node
/**
 * `ship-gh-logs-cnb-first.mjs` —— `--gh-logs pr:<号>` 的**站内优先**分支（ISSUE #3437 起，
 * ISSUE #6091 拆出）：先按 PR 号在 CNB 侧找 relay 正文，命中就直接呈现，零出站 github.com；
 * 缺席时有 `onDemand` 的调用方才自己发起一次按需搬运、等回读。
 *
 * ## 为什么单独一层（§12.6 R5 的硬闸）
 *
 * 这一段从 `ship-gh-logs.mjs` 里搬出来，不是「拆得好玩」：`scripts/**` 的文件长度是
 * **硬闸 900 行、无基线可登记**，而 #6091 的两处改动（身份判据 + 派发带 merge_sha）
 * 把它顶到了 909 行。按职责拆（`pr:` 形态的站内优先分支 vs. `sha:` / `run:` / GitHub
 * 回退），两边都留得住读得动，判据一条没松。
 *
 * ## 边界（与搬出来之前逐字一致）
 *
 * · **不改三态**：每一格都回 `CODE.GREEN`，缺的只是日志；
 * · **取不到 ≠ 判红**：`no-marker` / `sha-mismatch` / 附件读不回 / 读异常各有各的话术；
 * · **派红自动回读不伸手**（`onDemand` 缺席的旧调用方行为逐字不变）；
 * · 呈现仍走调用方给的 `renderRelayLogs` 与 `renderHelpers()`，本模块不抄第二份。
 */
import {
  ensureOnDemandLogs,
  readPullMergeBuildSha,
  triggerOnDemandLogs,
} from "./ship-ga-logs-on-demand.mjs";
import { findRelayComment, resolveRelayLogs } from "./ship-ga-logs-cnb.mjs";
import { CODE } from "./ship-core.mjs";

/**
 * 那三件 sha 工具（`shaMatches` / `shaVerdict` / `shortRelaySha`）住在主模块里，而主模块
 * 又要 import 本模块 —— 于是三件工具都由调用方递进来（同一份实现，不在本模块里重写
 * 一遍，§12.18）。
 *
 * @typedef {{
 *   shortRelaySha: (sha: unknown) => string,
 *   shaMatches: (want: string | null | undefined, got: unknown) => boolean,
 *   shaVerdict: (want: string | null | undefined, got: unknown) => string,
 * }} ShaHelpers
 */

/**
 * `runCnbFirstLogs` 的入参形状（`io` / `log` / `number` / `helpers`）。
 *
 * 类型块**整段写在同一行**：拆开后剥掉类型语法只剩 `Record<string, any>` 这类纯英文，
 * 会被注释语言硬闸判成英文散文（§12.4.6）。
 *
 * @typedef {{io: Record<string, any>, log: (l: string) => void, number: number, helpers: Record<string, any>}} CnbFirstCtx
 */

/**
 * `pr:` 形态该认领哪一笔的 relay（ISSUE #6189 / #6660）。
 *
 * 两条路 + 一条兜底：
 *
 *   ① 显式 `--gh-logs sha:<sha>` —— 用户点名了，说了算；
 *   ② 那一条 `pull_request` build 绑的 sha（`readPullMergeBuildSha`）—— 预合并 build
 *      恒绑在预合并 sha 上，GA 侧 marker 里那个 `sha=` 写的就是它；
 *   ③ 都取不到 ⇒ 回 `null`，退回「PR 上最新一笔 relay」并念出「本次没有 sha 判据」。
 *
 * ⚠️ `pulls get-pull` 的 `data.head.sha` **不进这条链**（ISSUE #6660 实测）：它是
 * **源分支头**，与预合并 sha「同树不同 sha」。它过去排在②之前，于是认领侧拿
 * `e7cc7002…` 去比 marker 的 `6ea2e03b…`，**恒 sha-mismatch** —— 而那份 relay 就挂在
 * 同一张 PR 里（PR #6595 现场：真取不到，绕一大圈手工才拿到失败行）。
 *
 * 本地 HEAD（`io.headSha`，源分支头）**同样不进**：与上面同一枚值、同一个死因。
 *
 * @param {CnbFirstCtx} ctx 上下文（要 `io.cnbIo` 与 `number`）
 * @param {string | null} explicit 显式 `sha:<sha>`（null = 没点名）
 * @returns {string | null} 目标 sha；取不到时 null
 */
export function pickPrClaimSha(ctx, explicit) {
  const { io, log, number } = ctx;
  if (explicit !== null) {
    return explicit;
  }
  if (!io["cnbIo"]) {
    return null;
  }
  const cnb = { run: io["cnbIo"].run, slug: io["cnbIo"].slug };
  const fromBuild = readPullMergeBuildSha({ ...cnb, pr: number });
  if (fromBuild !== null) {
    log(
      `[ship] PR #${String(number)} 的认领 sha：那条 \`pull_request\` build 绑的预合并 sha ${shortOf(fromBuild)}`,
    );
    return fromBuild;
  }
  return null;
}

/**
 * 8 位短 sha（只在本模块念读数用，呈现层有它自己的那几件）。
 *
 * @param {string} sha sha 读数
 * @returns {string} 前 8 位
 */
function shortOf(sha) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return String(sha ?? "").slice(0, 8);
}

/**
 * 「退回 GitHub 链路」这一句话**到底能不能兑现**（ISSUE #6439）。
 *
 * 过去这一跳只念「退回 GitHub 链路」，读者于是以为日志随后就会有 —— 而没有令牌时
 * 那条路根本走不通（`ship-gh-logs.mjs` 只念一行「未设置令牌 ⇒ 跳过」就退）。
 * 两环一起断的现场（#6439：CNB 侧附件 500 + 本机无令牌）就这样被念成一句含糊的
 * 「取不到」，看不出是**两条路都断**。
 *
 * 这一格只**读环境**、只**念读数**：不改三态、不改退码、不发一条请求。
 *
 * @param {Record<string, any>} io 注入面（读 `env`）
 * @returns {string} 一句人读得懂的回退能力读数
 */
export function ghFallbackReadout(io) {
  const env = io["env"] ?? {};
  const hasMirror = String(env.GITHUB_MIRROR_TOKEN ?? "").trim() !== "";
  const hasToken = String(env.GITHUB_TOKEN ?? "").trim() !== "";
  if (hasMirror || hasToken) {
    return `GitHub 出站链路这一侧：令牌就位（${hasMirror ? "GITHUB_MIRROR_TOKEN" : "GITHUB_TOKEN"}）⇒ 回退能取正文`;
  }
  return (
    "GitHub 出站链路这一侧：**未设置令牌**（GITHUB_MIRROR_TOKEN / GITHUB_TOKEN 都没有）" +
    "⇒ 这一跳只会念一行跳过，取不到任何正文。要补这一格就在本机 `.env` 里配一枚带 `actions: read` 的令牌；" +
    "不配也能绕：失败**哪一格 / 哪个 step** 可从公开 API `GET /repos/<镜像仓>/actions/runs/<id>/jobs` 读到（只给元数据），" +
    "失败**行**要靠本地重跑对应的门禁脚本。"
  );
}

/**
 * `pr:` 形态的站内优先分支。
 *
 * 调用方给的 `helpers` 里，三件 sha 工具与呈现件都在这儿（键名见 {@link ShaHelpers}）。
 *
 * 入参的键与类型见 {@link CnbFirstCtx}。
 *
 * @param {CnbFirstCtx} ctx 上下文
 * @returns {Promise<number | null>} 呈现了日志时回 `CODE.GREEN`；null = 这一格没结论，
 *   由调用方照原路退回 GitHub 链路（缺的只是日志）
 */
export async function runCnbFirstLogs(ctx) {
  const { helpers, io, log, number } = ctx;
  const cnb = { run: io["cnbIo"].run, slug: io["cnbIo"].slug };
  const { shaMatches, shaVerdict, shortRelaySha } = helpers;
  /** @param {{meta: Record<string, any> | null, text: string | null}} relay 读回来的那条 relay @returns {void} */
  const render = (relay) =>
    helpers["renderRelayLogs"](
      relay.text,
      relay.meta,
      { brief: io["brief"] === true, dir: io["dir"], log, windowMaxBytes: io["windowMaxBytes"] },
      helpers["renderHelpers"](),
    );
  /* ISSUE #6138 / #6189：`pr:` 形态的认领与派发都以 **PR 的预合并 sha** 为目标，不是
   * 本地 HEAD。`headSha`（源分支头）与 marker 里那个预合并 sha「同树不同 sha」，
   * **故意不进**这一条链 —— 拿它当目标 sha 只会造出一条恒不命中的日志（那正是本单现场）。
   * 取数在 `pickPrClaimSha`（认领）与 `pickOnDemandTargetSha`（派发）里，两处都不认本地
   * HEAD；dry-run 那一档只读不写，照样取，于是计划里念出来的就是真会发出去的那一枚。 */
  if (io["dryRun"]) {
    if (io["onDemand"]) {
      /* ISSUE #6189：派发的目标 sha 与上面认领那一路同源（{@link pickPrClaimSha}）——
       * 计划里念出来的就是真会发出去的那一枚，也是随后会去认领的那一枚。 */
      const planned = triggerOnDemandLogs({
        ...cnb,
        dryRun: true,
        explicitSha: pickPrClaimSha({ helpers, io, log, number }, io["sha"] ?? null),
        log,
        pr: number,
      });
      log(
        planned.reused
          ? `[ship] --dry-run：去重命中 ⇒ 真跑也不会再派发，随后直接等 PR #${String(number)} 上那一跑的 relay 落地（一条写动作都不发）。`
          : `[ship] --dry-run 计划：随后轮询 CNB PR #${String(number)} 的 scope=all relay 评论并站内读回（一条写动作都不发）。`,
      );
    }
    return null;
  }
  try {
    /* ISSUE #5890：`pr:` 形态要的是**这一跑**的日志，不是「最近一次有人搬过的那一条」。
     * 目标 sha 的优先级见 `pickPrClaimSha`：显式 `sha:<sha>` > PR 的预合并 sha >
     * 那条 `pull_request` build 的 sha > 不给（#6189）。**本地 HEAD 不在这一串里**。 */
    const wantSha = pickPrClaimSha({ helpers, io, log, number }, io["sha"] ?? null);
    const relay = resolveRelayLogs({ ...cnb, number, sha: wantSha });
    if (relay.failed === "none" && relay.text !== null && relay.meta) {
      const headSha = String(/** @type {{headSha?: unknown}} */ (relay.meta).headSha ?? "");
      log(
        `[ship] CNB 侧 relay 身份：run ${relay.meta.run} · marker sha=${shortRelaySha(relay.meta.sha)} · head_sha=${shortRelaySha(headSha) || "n/a"}${shaVerdict(wantSha, relay.meta.sha, headSha)}`,
      );
      render(relay);
      return CODE.GREEN;
    }
    if (relay.failed === "sha-mismatch") {
      /* 这一格是 #5890 的正题：relay 有，但没有**当前 HEAD 那一笔**的。如实说，不拿旧
       * sha 的日志冒充当前失败；也不再退回 GitHub 链路替它猜 —— 但**按需搬运照常发起**：
       * 这一跑判红而 GA 还没搬，正是该按需搬一次的时刻。 */
      log(
        `[ship] CNB 侧有 ${String(relay.shas.length)} 笔 relay，但没有目标 sha ${shortRelaySha(wantSha)} 那一笔` +
          `（列表里的是 ${relay.shas.map((x) => shortRelaySha(x)).join(" · ") || "（空）"}）⇒ ` +
          "不拿旧 sha 的日志冒充当前失败。",
      );
      /* ISSUE #6189：把本地 HEAD 与目标 sha 的关系念出来 —— 两者在 PR 场景**恒不同**
       * （本地是源分支头，目标是平台预合并 sha），不念的话读者会以为「对不上 = 取错了」。
       * 顺带给出点名出口：真要看某一笔就 `--gh-logs sha:<那一笔>`。 */
      log(
        `[ship] 目标 sha 是 PR 的预合并 sha（不是本地 HEAD：本地是 ${shortRelaySha(io["headSha"])}，两者「同树不同 sha」）；` +
          "要核某一笔提交就点名 `--gh-logs sha:<sha>`。",
      );
      if (io["onDemand"]) {
        log(
          "[ship] 当前这一跑的日志还没搬进 CNB ⇒ 发起一次按需搬运并等回读（GA 判红收尾跑到过的不会重复写）",
        );
        const ensured = await ensureOnDemandLogs({
          ...cnb,
          baselineAssetPath: relay.meta?.assetPath ?? null,
          dryRun: false,
          intervalMs: io["onDemand"].intervalMs,
          log,
          maxMs: io["onDemand"].maxMs,
          now: io["onDemand"].now,
          pr: number,
          sleep: io["onDemand"].sleep ?? (() => Promise.resolve()),
          /* ISSUE #6091：把这一跑的身份一路带到触发与命中判据上 —— 不带它，按需搬回来
           * 的 relay 是 `sha=`（空串），命中退化成「附件路径变了」。
           * ISSUE #6138 / #6189：递的就是上面认领用的那一枚（显式指令 > 预合并 sha >
           * `pull_request` build 的 sha）—— 认领与派发**同源**，不出现「等的是 A、
           * 发出去的是 B」那种永远等不到的等待。 */
          targetSha: wantSha,
        });
        const ensuredHeadSha = String(
          /** @type {{headSha?: unknown} | undefined} */ (ensured.relay?.meta)?.headSha ?? "",
        );
        if (ensured.relay && shaMatches(wantSha, ensured.relay.meta.sha, ensuredHeadSha)) {
          log(
            `[ship] CNB 侧 relay 身份：run ${ensured.relay.meta.run} · marker sha=${shortRelaySha(ensured.relay.meta.sha)} · head_sha=${shortRelaySha(ensuredHeadSha) || "n/a"}${shaVerdict(wantSha, ensured.relay.meta.sha, ensuredHeadSha)}`,
          );
          render(ensured.relay);
          return CODE.GREEN;
        }
      }
      log(
        `[ship] ⇒ **当前这一跑无可用 GA 日志附件**（目标 sha ${shortRelaySha(wantSha)}：GA 还没把日志搬进 CNB）。` +
          `要核这一跑本身先 \`pnpm ship --diagnose <sn>\`，等 relay 写完再回读一次 \`--gh-logs pr:${String(number)}\`。`,
      );
      return CODE.GREEN;
    }
    /* 有 marker 却读不回正文 = 读失败，不是「日志不存在」；此时**不**重复发起搬运
     * （那会白派一条 GA run），如实退回原链路。只有连 marker 都没有，才是 #3667 那个
     * 根因：判绿 run 一条评论都没写。 */
    const stale = findRelayComment(cnb.run, cnb.slug, number);
    if (io["onDemand"] && stale === null) {
      const ensured = await ensureOnDemandLogs({
        ...cnb,
        dryRun: false,
        intervalMs: io["onDemand"].intervalMs,
        log,
        maxMs: io["onDemand"].maxMs,
        now: io["onDemand"].now,
        pr: number,
        sleep: io["onDemand"].sleep ?? (() => Promise.resolve()),
        /* ISSUE #6138 / #6189：同一条认领用的目标 sha（见上）。 */
        targetSha: wantSha,
      });
      if (ensured.relay) {
        render(ensured.relay);
        return CODE.GREEN;
      }
      /* ISSUE #6091：措辞要分清两件事 —— 「派发后没有新 relay 落地」不是「日志为空」，
       * 更不是「已落地」。这一跑在 GA 侧可能压根没起（派发丢了），那句话本身就是读数。 */
      log(
        "[ship] 按需搬运没拿到日志（派发后没有新 relay 落地）⇒ 退回 GitHub 链路（快速回退留盘，缺的只是日志）",
      );
    } else if (stale === null) {
      log(
        `[ship] CNB 侧没有 GA 日志 relay 评论 ⇒ 退回 GitHub 链路（快速回退留盘；目标 sha ${shortRelaySha(wantSha)} 的那一跑还没搬过日志）`,
      );
      log(`[ship] ${ghFallbackReadout(io)}`);
    } else {
      /* ISSUE #6439：这一格过去只说「附件没读回」，不说**为什么** —— 读者分不出是
       * 平台 500、附件坏了，还是本工作区没有这一族的读权限。原因来自
       * `resolveRelayLogs` 的 `why`（`describeAttachmentMiss` 那一口），判定一字不改。 */
      log(
        `[ship] CNB 侧有 relay 评论但附件没读回（${relay.why ?? "原因未知"}）⇒ 退回 GitHub 链路（不重复发起搬运）`,
      );
      log(`[ship] ${ghFallbackReadout(io)}`);
    }
  } catch (error) {
    log(`[ship] CNB 侧读回异常 ⇒ 退回 GitHub 链路（不改三态）：${String(error)}`);
  }
  return null;
}
