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
import { ensureOnDemandLogs, triggerOnDemandLogs } from "./ship-ga-logs-on-demand.mjs";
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
  const cnb = { run: io.cnbIo.run, slug: io.cnbIo.slug };
  const { shaMatches, shaVerdict, shortRelaySha } = helpers;
  /** @param {{meta: Record<string, any> | null, text: string | null}} relay 读回来的那条 relay @returns {void} */
  const render = (relay) =>
    helpers.renderRelayLogs(
      relay.text,
      relay.meta,
      { dir: io.dir, log, windowMaxBytes: io.windowMaxBytes },
      helpers.renderHelpers(),
    );
  /* ISSUE #6138：按需派发要的目标 sha 是 **PR 的预合并 sha**（平台 `get-pull` 的
   * `data.head.sha`），不是本地 HEAD。`wantSha` 只给显式 `sha:<sha>`；`headSha`（源分支头）
   * 与 marker 里那个预合并 sha「同树不同 sha」，**故意不进**这一条链 —— 拿它当目标
   * sha 只会造出一条恒不命中的日志（那正是本单现场）。真实取数在
   * `pickOnDemandTargetSha` 里，只认平台那一个字段；dry-run 那一档只读不写，照样取，
   * 于是计划里念出来的就是真会发出去的那一枚。 */
  if (io.dryRun) {
    if (io.onDemand) {
      triggerOnDemandLogs({
        ...cnb,
        dryRun: true,
        explicitSha: io.sha ?? null,
        log,
        pr: number,
      });
      log(
        `[ship] --dry-run 计划：随后轮询 CNB PR #${String(number)} 的 scope=all relay 评论并站内读回（一条写动作都不发）。`,
      );
    }
    return null;
  }
  try {
    /* ISSUE #5890：`pr:` 形态要的是**当前 HEAD 那一跑**的日志，不是「最近一次有人搬过
     * 的那一条」。目标 sha 的优先级：显式 `sha:<sha>` > `headSha`（调用方从 PR HEAD 读）
     * > 不给。前两条是**读**哪一条 relay 的判据；派发那一路（ISSUE #6138）另有取数，
     * 见下面 `triggerOnDemandLogs` / `ensureOnDemandLogs` 的 `targetSha` 那一格。 */
    const wantSha = io.sha ?? io.headSha ?? null;
    const relay = resolveRelayLogs({ ...cnb, number, sha: wantSha });
    if (relay.failed === "none" && relay.text !== null && relay.meta) {
      log(
        `[ship] CNB 侧 relay 身份：run ${relay.meta.run} · sha ${shortRelaySha(relay.meta.sha)}${shaVerdict(wantSha, relay.meta.sha)}`,
      );
      render(relay);
      return CODE.GREEN;
    }
    if (relay.failed === "sha-mismatch") {
      /* 这一格是 #5890 的正题：relay 有，但没有**当前 HEAD 那一笔**的。如实说，不拿旧
       * sha 的日志冒充当前失败；也不再退回 GitHub 链路替它猜 —— 但**按需搬运照常发起**：
       * 这一跑判红而 GA 还没搬，正是该按需搬一次的时刻。 */
      log(
        `[ship] CNB 侧有 ${String(relay.shas.length)} 笔 relay，但没有当前 HEAD ${shortRelaySha(wantSha)} 那一笔` +
          `（列表里的是 ${relay.shas.map((x) => shortRelaySha(x)).join(" · ") || "（空）"}）⇒ ` +
          "不拿旧 sha 的日志冒充当前失败。",
      );
      if (io.onDemand) {
        log(
          "[ship] 当前这一跑的日志还没搬进 CNB ⇒ 发起一次按需搬运并等回读（GA 判红收尾跑到过的不会重复写）",
        );
        const ensured = await ensureOnDemandLogs({
          ...cnb,
          baselineAssetPath: relay.meta?.assetPath ?? null,
          dryRun: false,
          intervalMs: io.onDemand.intervalMs,
          log,
          maxMs: io.onDemand.maxMs,
          now: io.onDemand.now,
          pr: number,
          sleep: io.onDemand.sleep ?? (() => Promise.resolve()),
          /* ISSUE #6091：把这一跑的身份一路带到触发与命中判据上 —— 不带它，按需搬回来
           * 的 relay 是 `sha=`（空串），命中退化成「附件路径变了」。
           * ISSUE #6138：这一格过去递的是 `wantSha`（= 本地 HEAD），而派发链拿它当
           * `GA_LOG_MERGE_SHA` 用不了（预合并 sha 才认）。现在只递**显式点名**的那一枚，
           * 其余交给 `pickOnDemandTargetSha` 从平台 PR 详情里取。 */
          targetSha: io.sha ?? null,
        });
        if (ensured.relay && shaMatches(wantSha, ensured.relay.meta.sha)) {
          log(
            `[ship] CNB 侧 relay 身份：run ${ensured.relay.meta.run} · sha ${shortRelaySha(ensured.relay.meta.sha)}${shaVerdict(wantSha, ensured.relay.meta.sha)}`,
          );
          render(ensured.relay);
          return CODE.GREEN;
        }
      }
      log(
        `[ship] ⇒ **当前 HEAD 无可用 GA 日志附件**（这一跑 GA 还没把日志搬进 CNB）。` +
          `要核这一跑本身先 \`pnpm ship --diagnose <sn>\`，等 relay 写完再回读一次 \`--gh-logs pr:${String(number)}\`。`,
      );
      return CODE.GREEN;
    }
    /* 有 marker 却读不回正文 = 读失败，不是「日志不存在」；此时**不**重复发起搬运
     * （那会白派一条 GA run），如实退回原链路。只有连 marker 都没有，才是 #3667 那个
     * 根因：判绿 run 一条评论都没写。 */
    const stale = findRelayComment(cnb.run, cnb.slug, number);
    if (io.onDemand && stale === null) {
      const ensured = await ensureOnDemandLogs({
        ...cnb,
        dryRun: false,
        intervalMs: io.onDemand.intervalMs,
        log,
        maxMs: io.onDemand.maxMs,
        now: io.onDemand.now,
        pr: number,
        sleep: io.onDemand.sleep ?? (() => Promise.resolve()),
        /* ISSUE #6138：见上 —— 显式 `sha:<sha>` 优先，其余由派发链自己从平台取。 */
        targetSha: io.sha ?? null,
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
      log("[ship] CNB 侧没有 GA 日志 relay 评论 ⇒ 退回 GitHub 链路（快速回退留盘）");
    } else {
      log("[ship] CNB 侧有 relay 评论但附件没读回 ⇒ 退回 GitHub 链路（不重复发起搬运）");
    }
  } catch (error) {
    log(`[ship] CNB 侧读回异常 ⇒ 退回 GitHub 链路（不改三态）：${String(error)}`);
  }
  return null;
}
