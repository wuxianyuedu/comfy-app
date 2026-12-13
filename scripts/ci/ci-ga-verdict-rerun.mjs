#!/usr/bin/env node
/**
 * `ci-ga-verdict-rerun.mjs` —— 回读格盯着一笔**已经跑完**的回调 build 一直念「排队/启动中」
 * 时，把派发那一跳重跑一遍（ISSUE #6506）。
 *
 * ## 它治的是哪一种「挂到预算走满」
 *
 * 回读格等的是 GA 送回来的结论（`ci-ga-verdict-callback.mjs` → 回调 build 写一条
 * commit-status）。回调 build **已建档**但永远跑不出结论判定那一格时，回读格每一眼念的
 * 都是「回调 build 已建档、尚未跑到结论判定（排队/启动中）」，一直念到 70m 预算收工退 `2`
 * —— 而等它自己是等不出来的。
 *
 * 现场（PR #6499 · 回读格 `cnb-9m9-1k9i0sfsk` · 回调 `cnb-kfc-1k9i2k1qh`）：
 *
 *   · `state=error` 在轮询窗口里反复出现（平台理由「任务执行失败，返回码：2」）；
 *   · `状态=Pending` 12 次之后转 `State=Failed`，而**从来没有过** `Running`；
 *   · `updateTime` 从 `10:57:17` 到 `10:58:53` 一动没动（96s 里 13 眼）——
 *     那一笔在被平台收掉之后再也不会写新日志。
 *
 * 判据因此只有一条：**同一笔回调 build 上，读数取到了而「状态」与「更新时间」连续若干眼
 * 一个字都不变**。不动 = 它没有在推进；而回读格能拿到新结论的唯一办法，是让 GA 侧再送
 * 一次。`Running` 那一枚在场时**一律不重跑**（它是「这一笔正在写日志」的正面证据，
 * 慢不等于坏）。
 *
 * ## 为什么重跑用的是「派发整条 GA 流水线」这一步
 *
 * 回调 build 是平台侧的流水线，本仓没有它的重跑入口（`--rerun-ci` 推空提交重派的是
 * CNB 这一侧）。而结论的唯一来源是 GA 那一跑 —— 重跑它，收尾 job 就会再回调一次。
 * 本仓现成的、带痕迹的那条入口是 `scripts/ci/ci-ga-verdict-callback.mjs`
 * （`POST /{repo}/-/build/start`，`event=api_trigger_ga_verdict`）：它绑的仍是同一个
 * 预合并 sha，送的是「重跑已派发」而不是任何结论 ⇒ 读回侧判「这一笔还没跑完」照旧等，
 * 而回调 build 重新起一遍就会把日志写全。**不是**再派发一整条 GA 流水线：那要多跑
 * 一小时的四组判据，只为一条能自己重来的短流水线付这个代价没有依据。
 *
 * ## 边界：它一次也不改判决
 *
 * 重跑成功只是让「等得到」重新成立；重跑失败、或者重跑之后仍然不动 ⇒ 一字不改地照原路
 * 走满预算退 `2`（fail-closed 拦合）。次数上限（{@link MAX_RERUNS}）是防它变成一条
 * 「每 10s 起一个 build」的放大器。
 *
 * @module scripts/ci/ci-ga-verdict-rerun — 「回调 build 不动了就再送一次」那一枚读数
 */

/** 同一笔回调 build 连续多少眼一动不动才认它「没在推进」（回读格 10s 一眼 ⇒ 约 3 分钟）。 */
export const STALL_POLLS = 18;

/** 一轮回读最多重跑几次（防放大器：每次重跑都会起一条回调 build）。 */
export const MAX_RERUNS = 2;

/**
 * 这一眼读数里「这一笔还在不在动」的签名。
 *
 * 只取**平台真的答得出来**的那几枚：`sn`（读的是哪一笔）、`state`（流水线级 `status`）、
 * `stageCn`（逐格 `id=status` 串 —— 从「一格都没起」到「哪一格在跑 / 哪一格挂了」每一次
 * 都在变）。
 *
 * ⚠️ **`updateTime` 那一枚在应答里不存在**（#6506 现场复核：`pipelinesStatus[]` 只有
 * `id` / `name` / `status` / `duration` / `stages` / `labels` / `ip`）。第一版拿它当
 * 「最后写入时刻」，本机与线上都恒读不到 ⇒ 签名恒空 ⇒ 判据一次都不会触发。它留着只为
 * 形状兼容，恒空串；真正的「在不在动」由上面那两枚承担。
 *
 * @param {{sn?: unknown, state?: unknown, stateCn?: unknown, updateTime?: unknown}} reading 那一笔的读数
 * @returns {string} 签名（空串表示这一眼没有读数可判）
 */
export function stallSignatureOf(reading = {}) {
  /** @param {unknown} v 原值 @returns {string} 去空白后的字符串 */
  const pick = (v) => String(v ?? "").trim();
  /* `state` 是回读格折好的那枚（status 项的 `state`），`stateCn` / `updateTime` 是回调
   * build 自己的读数（平台 `get-build-status` 的中文列）—— 两处都取，任一处动了就算动。 */
  const parts = [
    pick(reading.sn),
    pick(reading.state),
    pick(reading.stateCn),
    pick(reading.updateTime),
  ];
  /* 四枚全空 ⇒ 这一眼没有读数可判（调用方据此**不计数**，别把「没读到」当「没在动」）。 */
  return parts.every((part) => part === "") ? "" : parts.join("|");
}

/**
 * 这一眼该不该重跑一次（**纯函数**：不读平台、不写日志）。
 *
 * @param {{stall: number, reruns: number, running: boolean}} state 当前累计读数
 * @returns {boolean} true ⇒ 重跑一次
 */
export function shouldRerun({ stall, reruns, running }) {
  /* `running` 是「这一笔正在写日志」的正面证据：它有在动，慢不等于坏 ⇒ 一次都不重跑，
   * 而且把计数交给调用方归零（见 {@link nextStall}）。 */
  if (running) {
    return false;
  }
  return stall >= STALL_POLLS && reruns < MAX_RERUNS;
}

/**
 * 这一眼之后，「连续不动」的计数该是多少（**纯函数**）。
 *
 * @param {{stall: number, signature: string, previous: string, running: boolean}} io 这一眼的读数
 * @returns {number} 新的计数（签名变了 / 这一笔在跑 ⇒ 0）
 */
export function nextStall({ stall, signature, previous, running }) {
  if (running || signature === "" || signature !== previous) {
    return 0;
  }
  return stall + 1;
}

/**
 * 重跑那一跳要发的东西：与派发侧同一份请求形状，只是**不送结论**。
 *
 * 送 `GA_VERDICT=rerun` 会让读到它的人以为「这是判决」—— 而它是「再跑一次」的记号。
 * 平台侧把它当一条普通 status 写下去，回读侧会判「这一笔还没跑完」继续等，正是要的。
 *
 * @param {{pr: string, sha: string}} ctx PR 号与**预合并 sha**
 * @returns {{pr: string, sha: string, verdict: string}} 送不送得到，形状与派发侧一致
 */
export function rerunContextOf({ pr, sha }) {
  return { pr: String(pr).trim(), sha: String(sha).trim(), verdict: "rerun" };
}

/**
 * 「这一眼要不要请 GA 侧再送一次」——**累计 + 准入 + 该不该**一次判完（ISSUE #6506）。
 *
 * 三件事此前散在轮询链里（计数、上一轮之后隔了几眼、次数上限），而它们的**先后**才是
 * 判据的一半：先按签名累计，再判「距上一次重送是否隔满一轮」，最后才问该不该重送。
 * 拆成三处调时，第二处很容易写成「重送之后归零」—— 那样「这一笔确实不动」这条读数
 * 会被一起抹掉，而 `sn` 在重送之后要过一阵才换，于是下一眼立刻又能数满一轮。
 *
 * @param {{previous: string, stall: number, reruns: number, sinceRerun: number,
 *   running: boolean, signature: string}} io 上一眼的读数与这一眼的签名
 * @returns {{stall: number, sinceRerun: number, rerun: boolean}} 新的累计、新的间隔计数、
 *   这一眼要不要重送（`rerun` 为真时调用方要把 `sinceRerun` 归零并 `reruns + 1`）
 */
export function rerunDecision({ previous, stall, reruns, sinceRerun, running, signature }) {
  const counted = nextStall({ previous, running, signature, stall });
  const waited = sinceRerun + 1;
  return {
    rerun: waited >= STALL_POLLS && shouldRerun({ reruns, running, stall: counted }),
    sinceRerun: waited,
    stall: counted,
  };
}

/**
 * 把「不动了」这件事念成人读的一行（只念，不判）。
 *
 * @param {{sn: string, stall: number, reruns: number, rerunSn: string}} io 这一轮的动作读数
 * @returns {string} 一行读数正文（不含 `[ga-readout]` 前缀）
 */
export function rerunLine({ sn, stall, reruns, rerunSn }) {
  const head = `回调 build ${sn || "(未标)"} 连续 ${stall} 眼没动（状态与更新时间都没变）`;
  if (rerunSn !== "") {
    return `${head} ⇒ 已重送一次（回调 build ${rerunSn}，第 ${reruns}/${MAX_RERUNS} 次）`;
  }
  return `${head} ⇒ 重送没成功，照旧等（这一枚只改读数，不改判决：拿不到结论仍是 2）`;
}

/**
 * 这一眼**该不该重送**、以及送完之后那几枚读数怎么变 —— 轮询链只有这一个调用点
 * （ISSUE #6506）。
 *
 * 四件事按顺序判，**先后本身就是判据的一半**：
 *   ① 按签名累计「连续几眼没动」（`nextStall`）；
 *   ② 距上一次重送是否隔满一轮（`STALL_POLLS` 眼）——重送的 build 要跑几十秒才会被那条
 *      status 项指到，这期间 `sn` 没变、签名自然也不变；不设这道闸时第二次重送会在同一
 *      秒里发出去（实测每秒都命中的一轮把它刷成了每 18 眼一次）；
 *   ③ 该不该重送（`shouldRerun`：`Running` 在场 / 到上限都不送）；
 *   ④ 送 —— 送不成也照旧（`send` 回空串），**一次也不改判决**。
 *
 * 抽成一份的理由与 `rerunDecision` 同一个：三件事散在轮询链里时，最容易写成
 * 「重送之后归零」—— 那样「这一笔确实不动」这条读数会被一起抹掉，而 `sn` 还没换。
 *
 * @param {{sn: string, state: string, pr: string, sha: string, silence: boolean,
 *   counted: {stall: number, signature: string, reruns: number, sinceRerun: number},
 *   clockOf: (sn: string) => {running: boolean, stateCn: string, updateTime: string},
 *   send: (ctx: {pr: string, sha: string, verdict: string}) => Promise<string | null>,
 *   log: (line: string) => void}} io 这一眼的读数（`counted` 是上一眼的累计）
 * @returns {Promise<{stall: number, signature: string, reruns: number, sinceRerun: number}>}
 *   新的累计读数（调用方原样接回，不许自己再算一遍）
 */
export async function handleStall(io) {
  const previous = io.counted;
  const clock = io.sn === "" ? { running: false, stateCn: "", updateTime: "" } : io.clockOf(io.sn);
  const signature = io.sn === "" ? "" : stallSignatureOf({ sn: io.sn, state: io.state, ...clock });
  const decision = rerunDecision({
    previous: previous.signature,
    reruns: previous.reruns,
    running: clock.running,
    signature,
    sinceRerun: previous.sinceRerun,
    /* 签名与上一眼**不同** ⇒ 这一眼是新一轮（这一笔还在动 / 刚换了笔），别拿旧累计去比
     * 阈值 —— `nextStall()` 本来就会归零，这里先把阈值那一侧对齐（§12.12）。 */
    stall: previous.signature === signature ? previous.stall : 0,
  });
  /** @type {{stall: number, signature: string, reruns: number, sinceRerun: number}} */
  const next = {
    reruns: previous.reruns,
    signature,
    sinceRerun: decision.sinceRerun,
    stall: decision.stall,
  };
  /* `--json` 那一档不重送也不念（与「机器读数只有一行」同一条口径）：`silence` 时
   * 各项照样计数，只是不伸手。 */
  if (io.silence || !decision.rerun) {
    return next;
  }
  next.reruns = previous.reruns + 1;
  next.sinceRerun = 0;
  const rerunSn = await io.send(rerunContextOf({ pr: io.pr, sha: io.sha }));
  io.log(
    `[ga-readout] ${rerunLine({
      rerunSn: rerunSn ?? "",
      reruns: next.reruns,
      sn: io.sn,
      stall: decision.stall,
    })}${next.reruns >= MAX_RERUNS ? "（已到上限，之后不再重送）" : ""}`,
  );
  return next;
}
