#!/usr/bin/env node
/**
 * ci-build-classify-support.mjs —— build 分类与阶段读数的纯函数实现。
 *
 * 从 `ci-build-classify.mjs` 按职责拆出：主文件保留稳定导出入口与两处门禁契约要求的
 * 同名定义（classifyBuildOutcome/progressReadout），本文件承载三档分类、取消归因、
 * 阶段匹配与停滞读数实现。零副作用、零 IO。
 */

const FAILED_STATES = new Set(["error", "failed", "failure"]);

/** 「被取消」族：这一格没跑完，原因在人或同一把锁上的另一跑，不在产物。 */
const CANCELLED_STATES = new Set(["cancel", "cancelled", "canceled"]);

/** 「还在跑」族（**构建级** `data.status` 的那几个词，与逐格的 `start` 不是同一维）。 */
const RUNNING_STATES = new Set(["running", "pending", "queued", "waiting", "created"]);

/**
 * 认「这一格属于这条流水线的工作」的两条形状：本仓配置的 `stage-N`，以及 `prepare`。
 *
 * ⚠️ **`prepare` 必须在里面**（规范 §13.5.27）。它此前被当成「平台自带的噪声」与
 * `BeforeEnd` / `DebugDetection` / `End` 一起丢掉，而丢掉它的代价是**整整一类读数变成
 * 另一种结论**：prepare 期就被终止的那一跑（`cnb-9qi-1k5qojle1` 那一形）里，
 * `stage-0` 是 `skipped`、唯一有读数的是 `prepare`（`status: error`，原话是抢锁），
 * 于是 `failed` / `cancelled` 两个集合都是空的 ⇒ 分类一路落到构建级 `error` ⇒
 * 判成「真失败」。取消被念成了红，而它一个字都没验证过。
 *
 * 它不是「多念几行噪声」：prepare 是本仓流水线里跑得最多的那一格（全量 clone 在它里面），
 * 也是「一格都没跑到」时**唯一**的证人。`end` / `beforeEnd` / `debugDetection` 仍不认
 * —— 它们不承载本仓任何判据。
 */
export const CONFIGURED_STAGE_ID = /^(?:stage-\d+|prepare)$/;

/**
 * `endStages` 那一族的 id 形状（规范 §13.5.27）。
 *
 * 平台给这一档的 id 是 `stage-endStages-<n>`，**不匹配**上面那条 `stage-\d+` —— 于是它整族
 * 从「本仓配置的格」里掉了出去。掉出去本身不是错（`.cnb.yml:1426–1427` 引的官方 grammar
 * 原文：「endStages 是否成功**不影响流水线状态**」，判决面本来就不该含它）；错的是这一族
 * 从 2026-10 起开始**承载本仓判据**（`PR 失败立案` / `令牌权限读数` / **`GitHub 镜像同步`** /
 * 桌包档的 `桌包失败立案`），而诊断与取日志两个入口比的都是那一支 `configured` ⇒
 * 镜像那一格红了，`--diagnose` 一个字不念、`--stage-log` 按名按 id 都退 2（实测见当场实测）。
 *
 * 所以这里单开一支**可见性面**（`endStages` / `diagnosable` / `endFailed`），不动 `configured`：
 * 出勤与在飞的读数（`check-daily-attendance.mjs` 念的 `configured.length`、轮询那行的
 * 「在飞 N 格」）口径一字不变 —— 把 endStages 一刀塞进 `configured` 会让那些数顺带多算几格。
 *
 * 2026-11-02 之后这一族的成员变了：`GitHub 镜像同步` 前移进主列（规范 §13.5.27），2026-11-05
 * 起又摘掉 `--readout` 翻成承重格 —— 它因此仍不在 `endStages`（前移那一步没变），只是
 * 身份从读数档变成了判决格；留在这一档的是立案格与令牌读数 —— 它们的本职是「红也要跑」，
 * 前移反而破坏它。上面那段现场读数是它还在 `endStages` 时取的，作为**为什么要有这一支**
 * 的理由仍然成立。
 */
export const ENDSTAGE_ID = /^stage-endStages-\d+$/;

/**
 * 一格的读数。
 *
 * @typedef {Object} StageRef
 * @property {string} id 平台给的格 id（`stage-1` 那种）
 * @property {string} name 格名（中文那一句）
 * @property {string} status 格状态（小写）
 * @property {number} index 它在平台给的那份列表里的序号（执行顺序）
 * @property {string} error 平台给这一格的原话（没有就是空串）
 */

/**
 * 逐格分类给出的「判决面」四张池子与「可见性面」三项（规范 §13.5.27）。
 *
 * `failed` / `cancelled` / `skipped` / `configured` 是**判决面**：整跑结论由它们算，而
 * `configured` 同时服务出勤与在飞的读数（`check-daily-attendance.mjs` 念的
 * `configured.length`、轮询那行的「在飞 N 格」）—— 这一支的口径不许顺带变。
 *
 * `endStages` / `endFailed` / `diagnosable` 是**可见性面**：`diagnosable` 给「按格名/格 id
 * 取日志」与「补平台原话」用，`endFailed` 给诊断把红在 endStage 的那一格念出来用。
 * 三者都**不进流水线级判决**（平台自己也不把 endStages 计入流水线状态，见上面 `ENDSTAGE_ID`
 * 那段）—— 治的是「看不见」，不是把立案格/镜像格的红升成门禁的红。
 *
 * @typedef {Object} StagePools
 * @property {StageRef[]} failed 判决面：自己跑挂的那些格
 * @property {StageRef[]} cancelled 判决面：被取消/被终止的那些格
 * @property {StageRef[]} skipped 判决面：整跑没跑到的那些格
 * @property {StageRef[]} configured 判决面：本仓配置的工作格（`stage-N` 与 `prepare`）
 * @property {StageRef[]} endStages 可见性面：`stage-endStages-N` 那一族，按平台序号排
 * @property {StageRef[]} endFailed 可见性面：其中「原话不是被终止、状态是错」的那几格
 * @property {StageRef[]} diagnosable 可见性面：判决面那一支 ∪ `endStages`，按平台序号排
 */

/**
 * 逐格分类。
 *
 * ⚠️ 判决面只收**这一条流水线的工作格**（`stage-N` 与 `prepare`）。若一份读数里一个都匹配不上
 * （平台改了 id 形状），就退回「全收」—— 宁可多念几行平台自带的格，也不许因为
 * 认不出形状而把证据一起丢掉。
 *
 * @param {any} stages 平台给的 stage 数组
 * @returns {StagePools}
 */
export function classifyStages(stages) {
  /** @type {StagePools} */
  const out = /** @type {StagePools} */ ({
    failed: [],
    cancelled: [],
    skipped: [],
    configured: [],
    endStages: [],
    endFailed: [],
    diagnosable: [],
  });
  if (!Array.isArray(stages)) {
    return out;
  }
  /** @type {StageRef[]} */
  const all = [];
  stages.forEach((s, index) => {
    if (!s || typeof s !== "object") {
      return;
    }
    const status = typeof s.status === "string" ? s.status.toLowerCase() : "";
    all.push({
      id: String(s.id ?? ""),
      name: String(s.name ?? ""),
      status,
      index,
      /* 平台给的那句原话（`get-build-status` 里就有这一栏）。它是「被顶掉」与
       * 「真失败」在**读数层**唯一确定的分界线（规范 §13.5.27）：被终止的格写的是
       * `Pipeline was stoped … got lock: …` / `The pipeline has been manually terminated …`，
       * 而真失败的格写的是判据自己的退出码（`任务执行失败，返回码：1`）。 */
      error: typeof s.error === "string" ? s.error.trim() : "",
    });
  });
  const configured = all.filter((s) => CONFIGURED_STAGE_ID.test(s.id));
  const pool = configured.length > 0 ? configured : all;
  for (const ref of pool) {
    out.configured.push(ref);
    /* ⚠️ 「状态是 error」不等于「这一格自己跑挂了」（规范 §13.5.27）：被另一条流水线抢走锁时，
     * `prepare` 那一格平台记的正是 `error`，而它一个字都没验证过。归属由 `cancelledCause()`
     * 按原话判（唯一实现），这里只照它的结论分池 —— 判错方向的后果是把「取消」念成
     * 「去查产物」，而那条路上没有产物可查。 */
    const cause = cancelledCause(ref);
    /* 「error 但原话是被终止」的那一格也进 `cancelled`：它在读数上属于取消这一边，
     * 差别只在平台那个状态词 —— 念的时候要让人看得见原话（`status=error`），
     * 不然就变成「本仓悄悄改写了平台的结论」。 */
    if (cause.kind === "cancelled") {
      out.cancelled.push(ref);
    } else if (cause.kind === "failed") {
      out.failed.push(ref);
    } else if (ref.status === "skipped") {
      out.skipped.push(ref);
    }
  }
  /* ── 可见性面（规范 §13.5.27）────────────────────────────────────────────────
   * `endStages` 那一族不进上面任何一张判决池：平台自己就不把 endStages 计入流水线状态
   * （`.cnb.yml:1426–1427` 引的官方 grammar 原文），而本仓把立案格 / 令牌读数 / 镜像格放在
   * 这一档，为的正是「它坏了既不许把门禁的红洗成绿，也不许把自己的红叠进门禁的账」。
   * 但它们**确实承载本仓判据**，所以「按格名取日志」与「补平台原话」这两件事必须认得它们 ——
   * 归属由下面这两支给出，一句判决都不改。 */
  out.endStages = all.filter((s) => ENDSTAGE_ID.test(s.id));
  for (const ref of out.endStages) {
    /* 与判决面同一把尺：原话是「被终止」形状的错不算「自己跑挂」。 */
    if (cancelledCause(ref).kind === "failed") {
      out.endFailed.push(ref);
    }
  }
  /* 上面退回「全收」那一支里，endStages 本来就在 `pool` 内 —— 不能再并一次，否则同一格会在
   * 「按格名反查」里造出**命中多格**的假象（那一条自己退 2、让人改用 id 点名）。 */
  out.diagnosable =
    configured.length > 0
      ? all.filter((s) => CONFIGURED_STAGE_ID.test(s.id) || ENDSTAGE_ID.test(s.id))
      : all;
  return out;
}

/**
 * 「这一格是被终止的」那几种原话形状（规范 §13.5.27）。
 *
 * 三条都来自实测（`get-build-stage -v` 的 `data.error` / `get-build-status` 的
 * `stages[].error`，2026-10-26 各取一份）：
 *
 * · `Pipeline was stoped，Pipeline: cnb-jpf-1k5qok15v-001 got lock: …-push. The current pipeline is terminated`
 * · `The pipeline has been manually terminated or terminated by another pipeline.`
 * · 抢锁那个 id 与**本跑自己**不同 ⇒ 谁抢的也顺带读得出来（见 `cancelledCauses()`）
 *
 * 刻意写得很窄：`stoped` 是平台的拼写（少一个 `p`），照抄原样而不是「猜它应该是 stopped」——
 * 认不出形状时这一格**不说话**，交给格状态去判，绝不因为原话认不出就把它读成终止。
 */

const TERMINATED_MARKERS = [
  /got lock:\s*(?:\S+)/i,
  /pipeline was stop+ed/i,
  /current pipeline is terminated/i,
  /has been manually terminated/i,
  /terminated by another pipeline/i,
];

/**
 * 一格「为什么不是绿」—— 把平台的**原话**读成人话（规范 §13.5.27）。
 *
 * 这一格答的是业主那一句「是取消还是真红需要能区分」。区分依据只有两条，都在平台的原始
 * 读数里（本仓不编）：
 *
 * ① **格状态**：`cancel` 一族就是被终止（第 2 条已落）；
 * ② **原话**：状态是 `error` 时，被终止的格写的是「抢锁 / 被另一条流水线终止」，
 * 而真失败的格写的是**判据自己的退出码**（`任务执行失败，返回码：1`）。
 *
 * ② 是这次补的关键：`prepare` 期被顶掉的那一跑，`prepare` 的平台状态是 `error`
 * （不是 `cancel` —— 它是被外部终止的，平台只把它记成 error），光看状态永远分不出来。
 *
 * ⚠️ **原话住在 `get-build-stage -v` 的 `data.error` 里，不在 `get-build-status` 的
 * `stages[]` 上**。所以「谁抢了锁」这件事**必须多问一次平台**，
 * 由调用方用 `enrichStageErrors()` 把原话填进 `stages[]` 再分类 —— 分类本身仍是纯函数。
 *
 * 返回 `kind` 是判断，`holder` 是「谁抢了锁」（认不出就 null）—— 后者是给人看的那半句，
 * 不参与判断。
 *
 * @param {{status?: string, error?: string, id?: string, name?: string} | null | undefined} stage
 * @returns {{kind: "failed" | "cancelled" | "clean", reason: string | null,
 * holder: string | null, sn: string | null} }
 * `kind` 只说这一格属于哪一边；`reason` 是平台原话（拿不到就 null，**不代写**）
 */
export function cancelledCause(stage) {
  const status = typeof stage?.status === "string" ? stage.status.toLowerCase() : "";
  const error = typeof stage?.error === "string" ? stage.error.trim() : "";
  /** 平台原话里有没有「被终止」这个形状，以及被谁（`got lock: <流水线 id>`）。 */
  let holder = null;
  let byLock = false;
  /* 「谁抢的锁」只认 `got lock:` 后面那一格 —— 不能拿「任意一条 marker 有捕获组」去判，
     否则锁 key（`…-push`）会被当成流水线 id 念出来。 */
  const lockHit = error.match(/got lock:\s*(?<holder>[^\s，,。]+)/i);
  const lockHolder = lockHit?.groups?.["holder"];
  if (lockHolder) {
    holder = lockHolder.replace(/\.$/, "");
    /* 锁 key 里没有 `cnb-` 前缀，而抢锁的是**某一条流水线**：`got lock` 的原话里
       永远带着那条流水线的 id 或构建号（实测两种都出现过），优先认 `cnb-` 打头的那个。 */
    const snHit = error.match(/\b(?<sn>cnb-[\w-]+?-\d{3,})\b/);
    const sn = snHit?.groups?.["sn"];
    if (sn) {
      holder = pipelineSn(sn);
    }
    byLock = true;
  }
  if (!byLock) {
    byLock = TERMINATED_MARKERS.some((re) => re.test(error));
  }
  if (status === "" && error === "") {
    return { kind: "clean", reason: null, holder: null, sn: null };
  }
  /* ① 状态就说取消了 —— 原话只是补充。 */
  if (CANCELLED_STATES.has(status)) {
    return {
      kind: "cancelled",
      reason: error || null,
      holder,
      sn: holder?.startsWith("cnb-") ? holder : null,
    };
  }
  /* ② 状态是 error，但原话是「被另一条流水线拿走了锁 / 被终止」⇒ 仍然是取消。
     这一支是  的现场：`prepare` 那种格平台只记 error。 */
  if (byLock) {
    return {
      kind: "cancelled",
      reason: error || null,
      holder,
      sn: holder?.startsWith("cnb-") ? holder : null,
    };
  }
  if (FAILED_STATES.has(status)) {
    return { kind: "failed", reason: error || null, holder: null, sn: null };
  }
  return { kind: "clean", reason: error || null, holder: null, sn: null };
}

/**
 * 流水线 id → 构建号（`cnb-jpf-1k5qok15v-001` → `cnb-jpf-1k5qok15v`）。
 *
 * 只为把「谁抢了锁」念成一条能点进去的构建号。形状对不上就原样回（**不猜**）。
 *
 * @param {string} pipelineId 抢锁那一跑的流水线 id
 * @returns {string}
 */
export function pipelineSn(pipelineId) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const id = String(pipelineId ?? "").trim();
  /* 流水线 id 的形状是 `<构建号>-<序号>`，而构建号自己是 `cnb-<短码>-<轮次>` ⇒
     先解到 `cnb-` 打头的那一段，再去掉尾部序号。`-\d+` 这条尾巴是唯一的收尾信号。 */
  const m = id.match(/^(?<sn>cnb-.*?)-\d+$/);
  const sn = m?.groups?.["sn"];
  return sn ? sn : id;
}

/**
 * 整条构建的分类。
 *
 * @param {any} json `cnb build get-build-status -v` 的解析结果
 * @returns {{
 * state: "green" | "failed" | "cancelled" | "running" | "unknown",
 * raw: string | null,
 * pipelines: Array<{
 * id: string, name: string, status: string,
 * failed: StageRef[], cancelled: StageRef[], skipped: StageRef[], configured: StageRef[],
 * endStages: StageRef[], endFailed: StageRef[], diagnosable: StageRef[],
 * }>,
 * failed: StageRef[],
 * cancelled: StageRef[],
 * skipped: StageRef[],
 * configured: StageRef[],
 * endStages: StageRef[],
 * endFailed: StageRef[],
 * diagnosable: StageRef[],
 * reasons: Array<{stage: string, reason: string, holder: string | null, sn: string | null,
 * kind: "stage-cancel" | "stage-terminated" | "pipeline-cancel" | "build-cancel"}>,
 * }}
 * `reasons` 是「为什么它没有结论」的原话清单（规范 §13.5.27）：一条一条对应
 * 「哪一格 / 哪条流水线 / 构建级」被终止，`holder` 与 `sn` 是抢走锁的那一跑（认不出就
 * null）。它只读平台原话，本仓一个字都不代写。
 *
 * ⚠️ `state` **只看判决面**（`failed` / `reasons`，都出自 `configured` 那一支），
 * `endStages` / `endFailed` / `diagnosable` 是可见性面（规范 §13.5.27）：它们让
 * 「红在 `GitHub 镜像同步` / `PR 失败立案` 这一族」被念出来、被按名取到日志，
 * 但**不许**把流水线级读数从绿改成红 —— 平台自己也不把 endStages 计入流水线状态，
 * 而本仓把它们放在这一档就是为了「它坏了既不许洗绿、也不许洗红」。
 * 多出来的三张池子也不进 `configured.length` 那句出勤读数。
 */
export function classifyBuildOutcomeCore(json) {
  const data = json && typeof json === "object" ? json.data : null;
  const raw = data && typeof data.status === "string" ? data.status : null;
  /** @type {ReturnType<typeof classifyStages>["configured"]} */
  const failed = [];
  /** @type {ReturnType<typeof classifyStages>["configured"]} */
  const cancelled = [];
  /** @type {ReturnType<typeof classifyStages>["configured"]} */
  const skipped = [];
  /** @type {ReturnType<typeof classifyStages>["configured"]} */
  const configured = [];
  /** @type {ReturnType<typeof classifyStages>["endStages"]} */
  const endStages = [];
  /** @type {ReturnType<typeof classifyStages>["endFailed"]} */
  const endFailed = [];
  /** @type {ReturnType<typeof classifyStages>["diagnosable"]} */
  const diagnosable = [];
  const pipelines = [];
  const table =
    data?.pipelinesStatus && typeof data.pipelinesStatus === "object" ? data.pipelinesStatus : {};
  for (const key of Object.keys(table)) {
    const p = table[key];
    if (!p || typeof p !== "object") {
      continue;
    }
    const c = classifyStages(p.stages);
    const pipeline = {
      id: String(p.id ?? key),
      name: String(p.name ?? ""),
      status: typeof p.status === "string" ? p.status.toLowerCase() : "",
      failed: c.failed,
      cancelled: c.cancelled,
      skipped: c.skipped,
      configured: c.configured,
      endStages: c.endStages,
      endFailed: c.endFailed,
      diagnosable: c.diagnosable,
    };
    pipelines.push(pipeline);
    failed.push(...c.failed);
    cancelled.push(...c.cancelled);
    skipped.push(...c.skipped);
    configured.push(...c.configured);
    endStages.push(...c.endStages);
    endFailed.push(...c.endFailed);
    diagnosable.push(...c.diagnosable);
  }

  const low = raw === null ? "" : raw.toLowerCase();
  /**
   * ② 这一跑「被终止」的三层证据（规范 §13.5.27）。此前只有「有格是 cancel」这一条，
   * 于是 prepare 期被顶掉的那一形（`stage-0` skipped、`prepare` error、流水线 cancel）
   * 一条都够不着，最后落到构建级 `error` 被判成真失败。
   *
   * 顺序：格状态 `cancel` → 格原话是「抢锁 / 被终止」→ 流水线级 `cancel`。
   * 前两条都由 `cancelledCause()` 判（唯一实现），第三条只读平台自己的词。
   *
   * @type {ReturnType<typeof classifyBuildOutcomeCore>["reasons"]}
   */
  const reasons = [];
  for (const ref of configured) {
    const cause = cancelledCause(ref);
    if (cause.kind !== "cancelled") {
      continue;
    }
    reasons.push({
      stage: ref.name || ref.id,
      reason: cause.reason ?? "",
      holder: cause.holder,
      sn: cause.sn,
      kind: CANCELLED_STATES.has(ref.status) ? "stage-cancel" : "stage-terminated",
    });
  }
  for (const p of pipelines) {
    if (!CANCELLED_STATES.has(p.status)) {
      continue;
    }
    /* 流水线级 cancel 而逐格没给出取消格（那几格压根没跑成 cancel）：这不常见，
     * 但正是「一格都没跑到」的另一半证据，念出来而不是让构建级 `error` 顶替它。 */
    if (reasons.some((r) => r.kind !== "pipeline-cancel")) {
      continue;
    }
    reasons.push({
      stage: p.name || p.id,
      reason: "",
      holder: null,
      sn: null,
      kind: "pipeline-cancel",
    });
  }
  if (reasons.length === 0 && failed.length === 0 && CANCELLED_STATES.has(low)) {
    /* 构建级就说 cancel、而逐格一个读数都没有（老构建 / 形状变了）：仍要念出它，
     * 只是把「原话取不到」如实标成空串，不拿构建级那个词冒充平台原话。 */
    reasons.push({
      stage: "",
      reason: "",
      holder: null,
      sn: null,
      kind: "build-cancel",
    });
  }

  /** @type {"green"|"failed"|"cancelled"|"running"|"unknown"} */
  let state = "unknown";
  if (failed.length > 0) {
    /* ① 真红的那格最该被看见 —— 即便同一跑里还有别的格被取消。
     * ⚠️ `failed` 只收**状态**是 error/failed 的格；被终止的格（哪怕平台把它记成 error）
     * 已经在 `cancelledCause()` 里被挪进 `reasons`，所以这里不会把取消读成红。 */
    state = "failed";
  } else if (reasons.length > 0) {
    /* ② 这一跑没跑完（格 cancel / 原话说被终止 / 流水线 cancel）⇒ 产物没被验证过。 */
    state = "cancelled";
  } else if (low === "success") {
    state = "green";
  } else if (FAILED_STATES.has(low)) {
    state = "failed";
  } else if (RUNNING_STATES.has(low)) {
    state = "running";
  }
  return {
    state,
    raw,
    pipelines,
    failed,
    cancelled,
    skipped,
    configured,
    endStages,
    endFailed,
    diagnosable,
    reasons,
  };
}

/**
 * 「被取消 / 真失败」那一格**下面**那些根本没跑的格。
 *
 * 「下面」按平台给的那份列表的序号判定（那份列表就是执行顺序）—— 只有排在出问题
 * 那格之后的 `skipped` 才是「被它带下去的」；排在它之前的 `skipped` 是**平台自带**
 * 那一档（如 `DebugDetection`），与本次无关。
 *
 * @param {ReturnType<typeof classifyBuildOutcomeCore>} outcome
 * @returns {StageRef[]}
 */
export function downstreamSkipped(outcome) {
  const blockers = [...outcome.failed, ...outcome.cancelled];
  if (blockers.length === 0) {
    /* 被终止的那一跑可能**一格都没跑到 cancel**（prepare 期就被顶掉：`stage-0` 是 skipped）——
     * 那时 `cancelled` 是空的，而「下面这些格根本没跑」这句话恰恰是最该说的（规范 §13.5.27）。
     * 起点取 `prepare` 的序号：它之后的所有 skipped 都是被它带下去的。 */
    if (outcome.state !== "cancelled") {
      return [];
    }
    const from = outcome.configured.find((s) => s.id === "prepare");
    if (!from) {
      return [];
    }
    return outcome.skipped.filter((s) => s.index > from.index);
  }
  const from = Math.min(...blockers.map((s) => s.index));
  return outcome.skipped.filter((s) => s.index > from);
}

/**
 * 「某一格**正在跑**」的词汇表（规范 §13.5.27）。
 *
 * 它与上面那份 `RUNNING_STATES` **不是同一维**，也不是抄来的第二份：那份作用在**构建级**
 * `data.status`（实测那一层在跑时回的是 `pending`），而平台给**逐格**的运行中状态用的词是
 * `start`（实测：整跑期间 `data.status` 恒 `pending`，格与格之间靠 `start` 标在飞）。
 * 判「这条流水线此刻有没有一格在动」只认这一份 —— 拿 `RUNNING_STATES` 去数格会把 `start`
 * 读成「没在跑」，而那正是 断错的那一形。
 */
