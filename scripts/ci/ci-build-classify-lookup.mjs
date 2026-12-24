#!/usr/bin/env node
/**
 * ci-build-classify-lookup.mjs —— 阶段查找/停滞/在飞读数（从 build classify 支撑层拆出）。
 */
import {
  classifyBuildOutcomeCore,
  CONFIGURED_STAGE_ID,
  ENDSTAGE_ID,
} from "./ci-build-classify-support.mjs";

const STAGE_IN_FLIGHT_STATES = new Set(["start", "running", "processing"]);

/**
 * 「这一格此刻还没有终态」—— 给要念「正文是截到此刻的」那一格的调用方用。
 *
 * @param {string | null | undefined} status 平台给的格状态
 * @returns {boolean}
 */
export function stageInFlight(status) {
  return STAGE_IN_FLIGHT_STATES.has(typeof status === "string" ? status.toLowerCase() : "");
}

/**
 * 「人说的那一格」在这份读数里对应哪几格。
 *
 * 只认两种**逐字**命中：格 id 相同，或格名去空白后相同（不分大小写）。刻意不做
 * 「模糊匹配就替你挑一个」：本仓一条流水线有三十几格，其中若干格名互为子串
 * （`生产构建` ⇄ `每日生产构建`、`受影响用例` ⇄ `全量单元测试` 那类），挑错一格
 * **不会报错**，只会念出另一格的日志 —— 而另一格也有日志，看起来就像证据。
 * 这正是 现场那条手工命令的坑（`stageId` 拼错就读到别的格）。
 *
 * 命中多格时如实给出多格（由人改用 id 点名），不挑一个。
 *
 * 比的是**可见性面** `diagnosable`（= 判决面的工作格 ∪ `endStages`，该次现场），不是
 * 只比 `configured`：镜像那一格（`GitHub 镜像同步` = `stage-endStages-2`）今天红了而
 * 按名/按 id 都点不到，根因就是它掉在这条口径外面。判决面（`state`、出勤的
 * `configured.length`）仍走 `configured`，两边不许混。
 *
 * @param {ReturnType<typeof classifyBuildOutcomeCore>} outcome
 * @param {string} ref 人给的格名或格 id
 * @returns {{hits: Array<{pipeline: ReturnType<typeof classifyBuildOutcomeCore>["pipelines"][number], stage: ReturnType<typeof classifyBuildOutcomeCore>["configured"][number]}>, near: ReturnType<typeof classifyBuildOutcomeCore>["configured"][number][], examined: number}}
 * `hits` 逐字命中的那些；`hits` 为空时 `near` 是子串相近的候选（**只作提示，不构成结论**）；
 * `examined` 是比过几格 —— 念出来才能把「这一跑没这一格」与「没取到这一跑的格表」分开
 */
export function findStageMatches(outcome, ref) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const want = String(ref ?? "")
    .trim()
    .toLowerCase();
  /** @type {Array<{pipeline: ReturnType<typeof classifyBuildOutcomeCore>["pipelines"][number], stage: ReturnType<typeof classifyBuildOutcomeCore>["configured"][number]}>} */
  const hits = [];
  /** @type {ReturnType<typeof classifyBuildOutcomeCore>["configured"][number][]} */
  const near = [];
  for (const pipeline of outcome.pipelines) {
    for (const stage of pipeline.diagnosable) {
      const name = stage.name.trim().toLowerCase();
      if (stage.id.toLowerCase() === want || (name !== "" && name === want)) {
        hits.push({ pipeline, stage });
        continue;
      }
      if (want === "") {
        continue;
      }
      /* 候选只用于「念回去让人改正点名」：格名包含所给词、或所给词包含格名，都算相近。 */
      if (
        (name !== "" && (name.includes(want) || want.includes(name))) ||
        stage.id.toLowerCase().includes(want)
      ) {
        near.push(stage);
      }
    }
  }
  return { hits, near, examined: outcome.diagnosable.length };
}

/**
 * 这一眼里**在飞的格数**与最久的那一格 —— 轮询用它把「一格都没起来」与「一格跑了很久」分开。
 *
 * 只数**本仓配置的那几格**（`classifyStages` 那条 id 形状口径），平台自带的
 * `Prepare` / `End` 不算 —— 它们在跑不代表本仓的判据在推进。
 *
 * @param {any} json `cnb build get-build-status -v` 的解析结果（null / 畸形都当「读到 0 格」）
 * @returns {{count: number, names: string[]}}
 */
export function inFlightStages(json) {
  const configured = classifyBuildOutcomeCore(json).configured;
  const flying = configured.filter((s) => STAGE_IN_FLIGHT_STATES.has(s.status));
  return { count: flying.length, names: flying.map((s) => s.name || s.id) };
}

/**
 * 「没跑成的格名」—— 真失败族 + 可见性面里状态是错的那几格（规范 §13.5.27）。
 *
 * `--rerun-ci` 的前置读数用它把「上一跑红在哪」念出来：人靠格名认「这是节点形
 * （Prepare / GitHub 镜像同步那一类 egress 断网、runner 掉线）还是内容形
 * （lint / 用例）」，这正是「再推一笔会不会白烧」的判断依据。取的是
 * `get-build-status -v` 里**已有**的字段，一次平台调用都不加。
 * 被取消的格不在里面 —— 那一跑没有结论，读数走「被取消」那一支，不冒充红。
 *
 * @param {any} json `cnb build get-build-status -v` 的解析结果
 * @returns {string[]} 格名列表（去重、保序；没有就空数组）
 */
export function failedStageNames(json) {
  const outcome = classifyBuildOutcomeCore(json);
  /** @type {string[]} */
  const names = [];
  for (const ref of [...outcome.failed, ...outcome.endFailed]) {
    const name = ref.name || ref.id;
    if (name && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/**
 * 毫秒 → 「2h24m」这种读法（只用于把工具的兜底超时念成人话）。
 *
 * @param {number | null} ms 毫秒（null / 非正数 ⇒ 空串，调用方据此少念一句）
 * @returns {string}
 */
function humanDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) {
    return "";
  }
  /* 向上取整：5092ms 读成「1m」比「0m」贴近事实（圆整会把「刚开跑」念成「没动」）。 */
  const totalMinutes = Math.ceil(value / 60_000);
  const d = Math.floor(totalMinutes / (60 * 24));
  const h = Math.floor((totalMinutes % (60 * 24)) / 60);
  const m = totalMinutes % 60;
  return `${d > 0 ? `${d}d` : ""}${h > 0 ? `${h}h` : ""}${m > 0 || (d === 0 && h === 0) ? `${m}m` : ""}`;
}

/**
 * 「可能是数字」→ 数字或 null。平台的读数里这一栏有时缺、有时是字符串。
 *
 * @param {unknown} v
 * @returns {number | null}
 */
function numericOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 「GA 回调结论回读」格的名字（`.cnb.yml` 里那格的本名）。
 *
 * 这一条流水线的形态：CNB 侧只有 Prepare + GA 回调结论回读 + 收尾几格，
 * **门禁本体在 GA** —— 轮询 / 诊断的读数要靠它分辨「11 秒的绿是谁给的」
 * （规范 §13.5.27）。
 */
export const GA_READOUT_STAGE_NAME = "GA 回调结论回读";

/**
 * 这一跑里「GA 回调结论回读」那一格的读数（规范 §13.5.27）。
 *
 * 有这一格 = 这一跑的门禁本体在 GA、CNB 侧只是回读 —— 它与「一条只有六格的
 * 小流水线」在签名上同形，轮询只报构建级 success 时读者分不清绿是谁给的。
 * 纯函数：从 `get-build-status -v` 的读数里按格名找，找到带出 status 与
 * duration（毫秒；平台的 duration 字段是毫秒，该次现场 同一口径）。
 *
 * @param {any} json `cnb build get-build-status -v` 的解析结果
 * @returns {{name: string, status: string, durationMs: number | null} | null}
 * 没有这一格时 null（那就是普通的 CNB 侧流水线，不需要特别读数）。
 */
export function gaReadoutStage(json) {
  const data = json && typeof json === "object" ? json.data : null;
  const table =
    data?.pipelinesStatus && typeof data.pipelinesStatus === "object" ? data.pipelinesStatus : {};
  for (const key of Object.keys(table)) {
    const p = table[key];
    const stages = p && Array.isArray(p.stages) ? p.stages : [];
    for (const s of stages) {
      if (s && typeof s.name === "string" && s.name.includes(GA_READOUT_STAGE_NAME)) {
        return {
          name: s.name,
          status: typeof s.status === "string" ? s.status : "",
          durationMs: numericOrNull(s.duration),
        };
      }
    }
  }
  return null;
}

/**
 * 停摆的格：`status` 是在飞那一族（`start` 为典型），而平台给它的 `endTime` **不大于**
 * `startTime`（走完的格是 `结束 > 开始`，被掐断的格也是；只有「还没回来」的那一形是相等）。
 *
 * ⚠️ 这是**读数**，不是判决（规范 §13.5.27）：2026-11-01 那一跑（`cnb-gc2-1k69nm1n6` /
 * `cnb-lpp-1k69nmnu9`）两条 build 在同一秒失去心跳，`get-build-stage -v` 上三个字段
 * 自相矛盾（`duration: 5092`、`endTime == startTime`、`status: start`），而平台不出终态、
 * 唯一的兜底是客户端 8640s 超时 ⇒ 任何轮询型消费者都在那里无声地等 2h24m。把它念出来
 * 只改「说什么」，不改任何结论：退码仍由 `state` 决定，本函数一个字都不参与分类。
 *
 * @param {any} json `cnb build get-build-status -v` 的解析结果
 * @returns {Array<{id: string, name: string, pipeline: string, pipelineId: string,
 * startTime: number | null, durationMs: number | null, since: number}>} 每一项的读法如下：
 * `since` 是「这一格从开始到现在过了多久」（毫秒；`startTime` 一定是数字，见上面的判法）
 */
export function stalledStages(json) {
  const data = json && typeof json === "object" ? json.data : null;
  const table =
    data?.pipelinesStatus && typeof data.pipelinesStatus === "object" ? data.pipelinesStatus : {};
  const out = [];
  const nowMs = Date.now();
  for (const key of Object.keys(table)) {
    const p = table[key];
    const stages = p && Array.isArray(p.stages) ? p.stages : [];
    for (const { id, name, status, startTime, endTime, duration } of stages.map(
      (/** @type {any} */ raw) => ({
        id: String(raw?.id ?? ""),
        name: String(raw?.name ?? ""),
        duration: numericOrNull(raw?.duration),
        endTime: numericOrNull(raw?.endTime),
        startTime: numericOrNull(raw?.startTime),
        status: typeof raw?.status === "string" ? raw.status.toLowerCase() : "",
      }),
    )) {
      if (!CONFIGURED_STAGE_ID.test(id) && !ENDSTAGE_ID.test(id)) {
        continue;
      }
      if (!STAGE_IN_FLIGHT_STATES.has(status)) {
        continue;
      }
      /* 「`endTime` 不大于 `startTime`」是这一判的**全部**：走完的格是结束 > 开始，
         被掐断的格也是；只有「runner 没回来」的那一形是相等（或结束早于开始那种畸形）。 */
      if (startTime === null || endTime === null || endTime > startTime) {
        continue;
      }
      out.push({
        durationMs: duration,
        id,
        name: name || id,
        pipeline: String(p.name ?? ""),
        pipelineId: String(p.id ?? key),
        since: Math.max(0, nowMs - startTime),
        startTime,
      });
    }
  }
  return out;
}

/**
 * 停摆读数的**话术**（规范 §13.5.27）：一格 `start` + `endTime<=startTime` 且过了阈值该说什么。
 *
 * 阈值那一档与 `ship-diagnose.mjs` 的 `DIAGNOSE_STALL_MINUTES` 同一个数：它答的是
 * 「隔了 10 分钟还没动」，与这里「这一格从开始到现在过了 10 分钟还没回来」是同一件事。
 * 纯函数（时间由 `stalledStages` 在调用那一刻算进 `since`）：用例不用等真实时间，
 * 入参五项也都不必再解释 —— 名字本身就是它们的说明书。
 *
 * @param {{minutes: number, signature: string, slug: string | null, sn: string,
 * stalled: ReturnType<typeof stalledStages>}} input
 * @returns {string[]} 要念的行（空数组 = 没有停摆，一个字都不说）
 */
export function stallReadout({ minutes, signature, slug, sn, stalled }) {
  if (!Array.isArray(stalled) || stalled.length === 0) {
    return [];
  }
  const sinceMs = Math.max(...stalled.map((s) => s.since));
  if (sinceMs < minutes * 60_000) {
    return [];
  }
  const names = stalled.map((s) => s.name).slice(0, 3);
  const more = stalled.length > names.length ? ` 等 ${stalled.length} 格` : "";
  const head = /** @type {ReturnType<typeof stalledStages>[number]} */ (stalled[0]);
  const durationRead =
    head.durationMs === null ? "" : `、平台记的 duration ${humanDuration(head.durationMs)}`;
  return [
    `[ship] ⚠ 疑似 runner 失联：${names.join("、")}${more} 停在 \`start\`，` +
      `但它的 \`endTime\` 不大于 \`startTime\`${durationRead}` +
      `（已过 ${humanDuration(sinceMs)}）`,
    `[ship] 这不是「一格在长跑」：平台对这三件的口径自相矛盾 ⇒ 心跳停了、结果可能没回来。` +
      `当前读数 ${signature}`,
    `[ship] 已知结局：等下去唯一的兜底是平台的 8640s（2h24m）客户端超时，` +
      `那一跑会以 \`ECONNABORTED\` 收场（实测 该次现场）。`,
    slug
      ? `[ship] 下一动作：\`pnpm ship --diagnose\` 只读复核；要重跑就 \`pnpm ship --rerun-ci\`（推空提交派生新流水线）。` +
        `日志：https://cnb.cool/${slug}/-/build/logs/${sn}`
      : `[ship] 下一动作：\`pnpm ship --rerun-ci\`（平台侧没有 PR 重跑入口）。`,
    `[ship] 这一行是**读数**，不改变退码 —— 结论仍看平台有没有出终态。`,
  ];
}

/**
 * 「还在跑」那一支的进度读数（规范 §13.5.27）：签名 + 在飞格，一次遍历同时给出。
 *
 * 为什么要有这一件：诊断与轮询此前是**两个读者面**——轮询那行带 `…/pending/0-1+30/37`，
 * 而 `--diagnose` 只念「还在跑，等它跑完再读一次」；看诊断的人只能去翻原始 JSON，
 * 而那层嵌套（`data.pipelinesStatus.<sn>-001.stages[]`）读错一次就会把「在推进」念成
 * 「一格都没起」。签名本身仍只有 `ship-build.mjs` 一个算法，这里不另数一遍计数。
 *
 * @param {unknown} json `get-build-status` 的原值
 * @param {string} [sn] 构建号（进签名的第一段）
 * @returns {{signature: string, flyingCount: number, flyingNames: string[]}}
 */
