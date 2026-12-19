#!/usr/bin/env node
/**
 * `ship-ga-logs-on-demand.mjs` —— 本地把「按需发起 → 等 CNB 站内回读」收进
 * 一条 `pnpm ship --gh-logs pr:<号>`（§12.20：同一串手工命令第二次就收成入口）。
 *
 * ## 补的是哪一格
 *
 * #3667 的按需档把判绿日志搬进 CNB 分两跳：先手工
 * `cnb build start-build --event api_trigger_ga_logs --env GA_LOG_PR_NUMBER=<号>`，
 * 等 GA 那边跑完 relay 之后，再 `pnpm ship --gh-logs pr:<号>` 站内读回。前一跳每次
 * 都要人敲一遍，而且「敲完不知道什么时候能读」——本模块把两跳并成一条命令：
 * `--gh-logs` 在 **CNB 侧还没有 relay 评论**时自己发起触发、自己等回读，然后交给
 * 既有的 `renderRelayLogs` 呈现。判红 / 已有日志 / `run:` 形态一律走原路径，不碰。
 *
 * ## 不另立判定（红线 ③）
 *
 * · 「触发发出去了没有」只认 `start-build` 回读到的 `sn`（既有执行者
 *   `buildSnFromOutput`）——退出码 0 既不等于发出去（#2378），也不等于日志到了；
 * · 「日志到了没有」只认 `readRelayLogs` 从 CNB 评论/附件读回的正文（既有执行者）；
 * · 本模块一次也不判绿不判红、不改三态；等不到只给「没有结论」，由调用方退回
 *   GitHub 快速回退链路。
 *
 * ## 边界
 *
 * · `--dry-run` 只念计划，`start-build` 一条都不发；
 * · 效应完整转述：stdout / stderr 都念出来，不丢 stderr（§12.20）；
 * · 只服务 `pr:` 形态（CNB 附件按 PR 号归属），`run:` 形态不伸手；
 * · 轮询有墙钟预算，超预算是「没拿到」不是「日志为空」。
 *
 * ## 命中判据带「这一跑的身份」（ISSUE #6091）
 *
 * 过去只比 `assetPath` 与基线不同 ⇒ 换**任何**一条别的 relay 都会命中，于是触发发出
 * 不到 20s 就「已落地」，命中的其实是别人 PR 上的 `scope=all` 附件。现在命中要同时
 * 成立三件：① 档位是 `all`；② marker 的 `sha` 归一得出（空 `sha=` 一律不认 —— 那条
 * relay 说不出自己属于哪一跑）；③ 有目标 sha 时与它逐字/前缀一致。拿不到身份的三条
 * 路（没给目标 sha / 派发没带回 sha / 目标不是十六进制）都**不猜**：如实念「派发后
 * 没有新 relay 落地」，把「这一跑到底跑没跑」留给调用方去核。
 *
 * ## 目标 sha 从哪来（ISSUE #6138）
 *
 * #6091 把「带 `GA_LOG_MERGE_SHA`」做成了**可选项**：调用方给就带，不给就不带。而唯一的
 * 生产调用方（`--gh-logs pr:<n>`）手里只有本地 `git rev-parse HEAD`（源分支头），它
 * **不是** PR 的预合并 sha —— GA 侧 marker 里那个 `sha=` 写的是后者。于是按需派发恒不带
 * 这一枚，搬回来的 relay 恒是 `sha=` 空串，读者侧（#6091 起「空 sha 一律不认」）永远等
 * 不到，等满预算后失败。本模块补的就是那一跳的取数：{@link resolveOnDemandTargetSha}
 * 认那条 `pull_request` build 绑的**预合并 sha**（{@link readPullMergeBuildSha}，
 * 与 `--status` 认归属用的是同一条），取不到就**照旧发起但念一行**「这条日志不会归属
 * 任何一笔」—— 悄悄退化成「等满预算」才是本单要消掉的那一形。
 *
 * ⚠️ 这个取数口换过一次（ISSUE #6660）：原先第一跳读 `pulls get-pull` 的
 * `data.head.sha`，实测那是**源分支头**（同树不同 sha），于是派发写进去的身份与
 * 认领侧要的恒不等。今天只剩 `pull_request` build 这一跳。
 *
 * ## 认领也按那一枚（ISSUE #6189）
 *
 * 派发带对了目标 sha 还不够：轮询那一跳若只认「最新一条 relay」，同一张 PR 上先落地
 * 的**别的** `scope=all`（别的 PR、别的 sha）会被读成「这一跑搬完了」。于是
 * {@link awaitOnDemandRelay} 拿同一个目标 sha 去挑 marker —— 与派发同源，两条路
 * 指的都是平台那一个字段。看见空 `sha=` 的 relay 一律不认（#6091 的判据不放松）。
 *
 * 第二跳取数（`pull_request` build 的 sha）补的是 #6189 现场：`get-pull` 在本机读回
 * 的那一枚不一定是预合并 sha，而预合并 build 一定绑在预合并 sha 上。
 */
import { buildSnFromOutput, cnbJson } from "./ship-exec.mjs";
/* 「列表里那一行是不是本 PR」的取数：平台在这条命令上有两种信封，`asArray` 都认
 * （与 `--diagnose` 那条归属链是同一份 —— 不在这里再读一遍 `data` / `data.data`）。 */
import { asArray } from "./ship-build.mjs";
import { normalizeSha, readRelayLogs } from "./ship-ga-logs-cnb.mjs";
import { readPullVerdict } from "./ship-core.mjs";
/* 档位判定只有一份（ISSUE #3667 / 硬规则 24）：`relayScopeOf` 住在呈现层，
 * 这里 import，不在本地再判一遍字面量。 */
import { relayScopeOf } from "./ship-gh-logs-sha.mjs";

/** 触发口的事件名，与 `.cnb.yml` 的顶层流水线键同源（用例逐字对账）。 */
export const ON_DEMAND_EVENT = "api_trigger_ga_logs";

/** 轮询间隔：GA pr-gate 是分钟级，20s 足够密又不刷屏。 */
export const ON_DEMAND_POLL_INTERVAL_MS = 20_000;

/** 轮询墙钟预算：留出 GA 排队 + 三十几格判据的余量，超了就诚实说没结论。 */
export const ON_DEMAND_POLL_MAX_MS = 15 * 60_000;

/** 去重那一读要翻几行构建列表（ISSUE #6520）：这一口同一 PR 上不会堆很多条，
 *  20 行足够覆盖「刚发的几条 + 几条旧的」；翻不满也不影响判据（有界扫）。 */
export const ON_DEMAND_LIST_PAGE_SIZE = 20;

/**
 * 「这一跑已经不会自己再动了」的状态词表（去重判据的一半，ISSUE #6520）。
 *
 * 这里只回答「要不要另起一条」，所以词表要**偏保守**：宁可把「快跑完了」也算作
 * 「还在跑」（那一趟等它的 relay 就是），也不要把一条真在跑的当成已落地。
 * 词表来源是平台 `get-build-logs` 的 `status` 原值（`success` / `error` /
 * `cancel` 是实测见过的三个终态）。
 */
export const ON_DEMAND_TERMINAL_STATUS = new Set([
  "success",
  "succeed",
  "error",
  "failed",
  "failure",
  "cancel",
  "cancelled",
  "canceled",
  "skipped",
  "terminated",
]);

/**
 * 读平台 PR 的标题与单号（ISSUE #6497）—— 只服务 run 标题那一格，不参与任何判定。
 *
 * 现场：按需派发（`workflow_dispatch`）没有 PR 号，`pr-gate.yml` 的 `run-name` 于是
 * 渲染成 `PR #manual · <sha>`，GA 的 run 列表上几十条同形条目只剩 sha —— 既认不出
 * 在修什么，也读不出「这是按需档」与「自动档漏了 PR 号」的区别。
 *
 * `label` 取 `PR #<号>`（与自动档的远端格式同一句）；`title` 是平台 `data.title`。
 * 两者都走 `readPullVerdict` 的同一份解析（字段口径不另立）。取不到时都回空串，
 * 那一档 run 标题退回只念 sha —— **不编标题**。
 *
 * @param {{run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null}, slug: string, pr: number}} io 注入面
 * @returns {{label: string, title: string}} 直接可送进 `workflow_dispatch` inputs 的两段
 */
export function readOnDemandRunTitle(io) {
  const got = cnbJson(io.run, [
    "pulls",
    "get-pull",
    "--repo",
    io.slug,
    "--number",
    String(io.pr),
    "-v",
  ]);
  if (!got) {
    return { label: "", title: "" };
  }
  const { number, title } = readPullVerdict(got.json);
  const n = number === null ? String(io.pr).trim() : String(number);
  /* 标题归一成单行：run 标题是展示面，换行 / 制表符落进去只会把同一句读成好几行
   * （与 `ci-mirror-payload.mjs` 的 `normalizeRunTitle` 同一口径，那边有长度预算，
   * 这边只压空白 —— 截断交给 GA 侧那同一把）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const flat = String(title ?? "")
    .replaceAll(/\p{Cc}+/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  return { label: /^\d+$/u.test(n) ? `PR #${n}` : "", title: flat };
}

/**
 * 是能按键取值的对象吗（不做类型断言 —— 与 `ship-gh-logs-sha.mjs` 里那份同形）。
 *
 * @param {unknown} value 任意值
 * @returns {value is Record<string, unknown>} true ⇒ 可按键取值
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 从一条 build 行里取它属于哪张 PR（ISSUE #6790 的现场）。
 *
 * ⚠️ 真实回话里**没有** `number` / `pr` / `pull_request` 任何一枚 —— 实测
 * `get-build-logs --event pull_request` 的一条有 25 个键（`sn / createTime / groupName /
 * slug / sourceSlug / repoId / userName / status / duration / event / eventUrl / targetRef /
 * sourceRef / sha / commitTitle / title / pipelineTotalCount / …`），就是不带 PR 号字段。
 * 能稳定指认归属的是 **`eventUrl`**（形如 `https://cnb.cool/<组>/<仓>/-/pulls/6790`）。
 * 三种拼写仍然先收（历史形状），但**不能只认它们**：只认它们就等于恒不命中，调用方随后
 * 退到「列表里最新一条」—— 那是把**别的 PR** 的预合并 sha 认领成本单的（真实一次：给
 * PR 6790 认领到 6791 的 head，于是去等一枚永远不会出现的 marker，等满 911s）。
 *
 * @param {unknown} build 列表里的一条（收窄在函数内做，调用点不写断言）
 * @returns {string} PR 号原文；取不到时空串
 */
function prNumberFromBuildRow(build) {
  if (!isRecord(build)) {
    return "";
  }
  for (const key of ["number", "pr", "pull_request"]) {
    const value = String(build[key] ?? "").trim();
    if (value !== "") {
      return value;
    }
  }
  const url = String(build.eventUrl ?? "").trim();
  return /\/pulls\/(?<n>\d+)\/?(?:[?#].*)?$/u.exec(url)?.groups?.n ?? "";
}

/**
 * 平台那条 `pull_request` build 绑在哪一笔提交上（ISSUE #6189）。
 *
 * 这是**唯一**的取数口（ISSUE #6660 起）：`pulls get-pull` 在本机读到的
 * `data.head.sha` 是**源分支头**、不是 PR 的**预合并 sha**，拿它当身份会让派发写进
 * marker 的那一枚与认领侧恒不相等。而预合并 build 一定绑在预合并 sha 上 ——
 * `--status` 认 `pull_request` build 用的就是这一条。于是它成了跨 PR 最稳的一个取数口：
 * **同一个字段、同一份执行者**，不另立判定。
 *
 * 只认 `pull_request` 事件那一笔的 `sha`（平台回话里的 `data.sha`）；认不出回 null。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null},
 *   slug: string, pr: number,
 * }} io 注入面
 * @returns {string | null} 归一后的 sha；没有这一笔 / 认不出时 null
 */
export function readPullMergeBuildSha(io) {
  const got = cnbJson(io.run, [
    "build",
    /* #6499 现场：这里原本写的是 `list-builds`，而 `cnb build` 下没有这条命令
     * （现名 `get-build-logs`，`cnb build --help` 的 12 条里也没有 `list-builds`）⇒
     * 这一跳恒回「未知命令」、`readPullMergeBuildSha()` 恒 `null`，兜底整条不存在，
     * 而读数只念「认领改按…」那一句，没人看得出它是被错命令名废掉的。 */
    "get-build-logs",
    "--repo",
    io.slug,
    "--event",
    "pull_request",
    "--page-size",
    "20",
    "-v",
  ]);
  /* 信封有两种（裸数组 / `{data:[…]}`），收口在 `asArray()`（`ship-build.mjs`，
   * ISSUE #2335 那一处踩过同一个坑）—— 不再在本模块抄第二份形状判据。
   * #6499 现场：这一跳除了命令名写错，`data` 套了一层之后 `Array.isArray` 也不成立，
   * 于是即使命令名改对了它照样恒 `null`。 */
  const list = got ? asArray(got.json) : null;
  if (list === null) {
    return null;
  }
  const want = String(io.pr);
  /* 给列表里每一条归一好的 sha，两跳共用同一份口径（`normalizeSha` 是唯一判据）。 */
  /** @type {Array<{prOf: string, sha: string | null}>} */
  const rows = list
    .filter((build) => build && typeof build === "object")
    .map((build) => ({
      prOf: prNumberFromBuildRow(build),
      sha: normalizeSha(build.sha),
    }));
  for (const row of rows) {
    /* 带 PR 号的那几条先比：`pull_request` 回话里的编号字段不同场景拼写不同，
     * 三种拼写都收。 */
    if (row.prOf !== want || row.sha === null) {
      continue;
    }
    return row.sha;
  }
  /* 没有一条属于这张 PR ⇒ **回 null**，不取「列表里最新一条」。这里过去有一条「取最新」
   * 的兜底（ISSUE #6189 的旧理由），实测它不是兜底而是**主路径**：旧代码只认平台不返回
   * 的那几个字段，精确匹配恒不命中 ⇒ 每次走兜底，并发开 PR 时最新那条属于别人
   * （现场：给 6790 认到 6791 的 head）。错认比不认更贵：派发去等一枚永不出现的 marker，
   * 等满墙钟预算后只念「没有结论」。宁可 null 让调用方念「这一笔不会归属」。 */
  return null;
}

/**
 * 「这一跑要归到哪一笔」——按需派发要带的目标 sha（ISSUE #6138 / #6189）。
 *
 * 为什么不能直接用本地 HEAD：GA 侧 relay 的 marker 写的是 `CNB_PULL_REQUEST_MERGE_SHA`
 * = `pr-gate.yml` `workflow_dispatch` 的 `inputs.merge_sha` = **PR 的预合并 sha**
 * （CNB 平台合成的 merge 提交），它与源分支头「同树不同 sha」。本地 `git rev-parse HEAD`
 * 给的是后者，拿去当目标 sha 会造出一条恒不命中的日志（#6138 现场就是这么空转的）。
 *
 * 取数只认**一跳**：平台那条 `pull_request` build 的 `sha`（{@link readPullMergeBuildSha}）
 * —— 预合并 build 恒绑在预合并 sha 上。
 *
 * ⚠️ `pulls get-pull` 的 `data.head.sha` **不再是取数口**（ISSUE #6660 的实测）：
 * 那一路读出来的是**源分支头**，与预合并 sha「同树不同 sha」。它过去排在第一跳，
 * 于是按需派发把源分支头写进 marker 的 `sha=`、认领侧又拿另一枚去比 —— 两条链各自
 * 都"有值"，合起来却造出一条永远命中不了的日志（PR #6595 现场：等满 914s）。
 *
 * 取不到就回 `null` 并念一行：**照旧发起**，但把「这条日志不会归属任何一笔」
 * 说在派发之前 —— 不说的话，读者侧会把它读成「还没搬回来」，等满 15 分钟再给一句
 * 「没有结论」。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null},
 *   slug: string, pr: number, log: (l: string) => void,
 * }} io 注入面（执行者与坐标）
 * @returns {string | null} 归一后的目标 sha；取不到时 null
 */
export function resolveOnDemandTargetSha(io) {
  const want = readPullMergeBuildSha(io);
  if (want !== null) {
    return want;
  }
  io.log(
    `[ship] PR #${String(io.pr)} 的**预合并 sha 带不出来**（那条 \`pull_request\` build 没给 sha）；` +
      "照旧发起按需搬运，但这条日志不会归属任何一笔（要归因就改用 `--gh-logs sha:<sha>`）。",
  );
  return null;
}

/**
 * 按需这一次要等的目标 sha（ISSUE #6138）。三条路，按可信度排：
 *
 *   ① 调用方显式点名的 `sha:<sha>` —— 用户说了算；
 *   ② 那条 `pull_request` build 绑的预合并 sha（{@link resolveOnDemandTargetSha}）；
 *   ③ 都没有 —— 回 null，由调用方念「认不出身份」，不拿别的 sha 顶上。
 *
 * 本地 HEAD（`io.headSha`）**刻意不进这条链**：它是源分支头，与 marker 里那个预合并
 * sha 「同树不同 sha」，拿它当目标 sha 只会造出一条恒不命中的日志 —— 那正是 #6138。
 * `data.head.sha` 与它同源（实测就是源分支头），于是**同样不进**（ISSUE #6660）。
 *
 * @param {{explicitSha?: string | null, run: (cmd:string,args:string[])=>{stdout:string,stderr:string,status:number,error:string|null}, slug: string, pr: number, log: (l:string)=>void}} io 注入面
 * @returns {string | null} 目标 sha；认不出时 null
 */
export function pickOnDemandTargetSha(io) {
  const explicit = normalizeSha(io.explicitSha ?? null);
  if (explicit !== null) {
    return explicit;
  }
  return resolveOnDemandTargetSha({ log: io.log, pr: io.pr, run: io.run, slug: io.slug });
}

/**
 * 拼触发命令的 argv（纯函数）。dry-run 的计划与真跑的执行共用这一份，
 * 不另抄第二串命令（§12.20「计划 ⇄ 执行」）。
 *
 * 不传 `--branch`：事件配置落在 `.cnb.yml` 的默认分支段，合并后由 master 提供。
 *
 * ISSUE #6091：多带一枚 `GA_LOG_MERGE_SHA`（给了目标 sha 才有）—— GA 侧 relay 把它
 * 写进 marker 的 `sha=`，本地才判得出「派发出去的那一条到底落地了没有」。过去不带，
 * 于是按需搬回来的 relay 恒是 `sha=`（空串），命中判据退化成「附件路径变了就算落地」。
 *
 * ISSUE #6497：再多带 `GA_LOG_PR_LABEL` / `GA_LOG_PR_TITLE` 两枚（取到才有）—— GA 侧
 * `run-name` 用它们拼 run 标题，run 列表上才念得出「在修什么」。它们**只影响展示**：
 * 取不到就没有这两枚，标题退回只念 sha，判据与服务端一字不动。
 *
 * @param {string} slug CNB 仓库路径
 * @param {number} pr PR 号
 * @param {string | null} [targetSha] 目标提交（`--gh-logs` 想读哪一笔；没有就不带）
 * @param {{label?: string, title?: string}} [runTitle] run 标题那两段（{@link readOnDemandRunTitle}）
 * @param {string | null} [headSha] 镜像仓要 checkout 的那一笔（ISSUE #6189：`GA_LOG_HEAD_SHA`）
 * @returns {string[]} `cnb` 的参数
 */
export function onDemandTriggerArgs(slug, pr, targetSha = null, runTitle = {}, headSha = null) {
  /** @type {string[]} */
  const env = [`GA_LOG_PR_NUMBER=${String(pr)}`];
  const want = normalizeSha(targetSha);
  if (want !== null) {
    env.push(`GA_LOG_MERGE_SHA=${want}`);
  }
  /* 空串**不带**：`start-build --env` 传一枚空值等于让 GA 那一侧读到空串，
   * 与「没有这一枚」在 run 标题上长得一样，但会让人以为派发侧填过它。 */
  const label = String(runTitle.label ?? "").trim();
  const title = String(runTitle.title ?? "").trim();
  if (label !== "") {
    env.push(`GA_LOG_PR_LABEL=${label}`);
  }
  if (title !== "") {
    env.push(`GA_LOG_PR_TITLE=${title}`);
  }
  /* ISSUE #6358：镜像仓 checkout 哪一笔也必须送进来。`ci-ga-logs-on-demand.mjs` 的
   * `resolveOnDemandContext` 读的是 `GA_LOG_HEAD_SHA || CNB_COMMIT || merge_sha`，而这一跳
   * 过去一枚都不传 ⇒ 平台池那一边只能落到 `CNB_COMMIT`（**默认分支 HEAD**），搬回来的
   * 日志与要核的那笔提交无关。这里给的是目标提交：镜像仓里检得出来，且与 marker 的
   * `sha=` 同源，不会造出「检的是 A、标的是 B」。 */
  const head = normalizeSha(headSha);
  if (head !== null) {
    env.push(`GA_LOG_HEAD_SHA=${head}`);
  }
  return [
    "build",
    "start-build",
    "--repo",
    slug,
    "--event",
    ON_DEMAND_EVENT,
    /* 每枚 env 各带自己的 `--env`（CLI 帮助写明「可多次传入」）。
     *
     * ⚠️ 过去这里只写**一枚** `--env`、其余值全是裸位置参数 ⇒ 平台只认到第一枚
     * （`GA_LOG_PR_NUMBER`），`GA_LOG_MERGE_SHA` / `GA_LOG_PR_LABEL` / `GA_LOG_PR_TITLE` /
     * `GA_LOG_HEAD_SHA` 全被当位置参数丢掉。后果一串：
     *   · marker 的 `sha=` 退回 `head_sha`（master HEAD）⇒ 本地按 sha 认领**永不命中**，
     *     `--gh-logs pr:` 每次等满墙钟预算（#6790 现场）；
     *   · 结论送回的前提缺一半 ⇒ 按需档的 `commit-statuses` 一条都写不出去，
     *     CNB 侧回读格只能折「没判过」（fail-closed 红）；
     *   · run 标题只剩 sha。
     * 而既有用例只断言「值在 argv 里」，裸值形状照样全绿 —— 所以这一形在台上活到今天。 */
    ...env.flatMap((pair) => ["--env", pair]),
    "--sync",
    "false",
  ];
}

/**
 * 「这一轮是不是已经有人在搬了」——按需派发的去重判据（ISSUE #6520）。
 *
 * ## 它补的是哪一格
 *
 * #6497 那一轮只修了**展示面**（run 标题带上 `PR #<号>` 与标题）：标题读得懂了，
 * 而「一轮连发四条同 sha 的 `#manual` run」这件事本身还在 —— 重试、双击、上游重入、
 * 两个下游同时来要日志，各自起一条 run，彼此之间没有任何可见的关联。
 *
 * ## 为什么不在 workflow 里加 `concurrency`
 *
 * `concurrency` 是**硬砍**：它会把「另一条真该跑的」一起砍掉（单子正文原话）。去重
 * 决策必须在**派发那一跳**做，因为只有那里知道「我这一趟要的是哪一笔、哪个 scope」。
 *
 * ## 判据只认两件原值
 *
 * ① 列表里有一跑**还没落终态**（`status` 不在终态词表里）；
 * ② 那一跑就是**这一轮**（`eventUrl` 逐字含本 PR 号与本次 id）。
 *
 * 两件都成立才复用；任何一件读不到就**照旧派发**并念一行 —— 「没读到」不等于
 * 「没有在跑的」，静默不派发会让读者等一条永远不会来的搬运。
 *
 * ## 复用什么、不复用什么
 *
 * 复用 = **不再起一条新的**，并把这几次派发的入参（同样的 `event` / `env`）念出来，
 * 让读者自己去 `.cnb.yml` 那一口按同一组入参重新派发一次。**不**解析平台侧的
 * `env` 历史：那是另一套读法，本仓没有坐实过它的形状，拿它去「确认这一跑就是我要的」
 * 等于用一份没验证过的读数下结论。所以判据刻意只认「同一 PR + 同一 id + 没落终态」，
 * `scope` 那一维由 id 承担（按需档只有一个 `scope`：`ON_DEMAND_SCOPE`）。
 *
 * ⚠️ 这是**读数与派发决策**，不改三态：复用与真发都是 `CODE.OK`（「这一跳做完了」），
 * 差别只在念的那一行 —— 静默复用与静默重复一样坏。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null},
 *   slug: string, pr: number, targetSha: string | null, log: (l: string) => void,
 * }} io 注入面
 * @returns {{reuse: boolean, sn: string | null, status: string}} `reuse` 为真时 `sn` 是
 *   那一跑的构建号（可能为 null：它确实在跑，只是平台没给 sn）
 */
export function findInFlightOnDemand(io) {
  const got = cnbJson(io.run, [
    "build",
    "get-build-logs",
    "--repo",
    io.slug,
    "--event",
    ON_DEMAND_EVENT,
    "--page-size",
    String(ON_DEMAND_LIST_PAGE_SIZE),
    "-v",
  ]);
  const list = got ? (asArray(got.json) ?? asArray(got.json?.data)) : null;
  if (!list) {
    io.log(
      "[ship] 按需派发去重：读不到构建列表 ⇒ 这一趟不判「已经在跑」，照旧派发（读不到 ≠ 没有在跑的）",
    );
    return { reuse: false, sn: null, status: "" };
  }
  const want = normalizeSha(io.targetSha);
  const hit = list
    .filter((b) => b && typeof b.sn === "string")
    .find((b) => {
      const status = String(b.status ?? "").toLowerCase();
      if (ON_DEMAND_TERMINAL_STATUS.has(status) || status === "") {
        return false;
      }
      return matchesOnDemandRun(String(b.eventUrl ?? ""), io.pr, want);
    });
  if (!hit) {
    return { reuse: false, sn: null, status: "" };
  }
  return { reuse: true, sn: String(hit.sn), status: String(hit.status ?? "") };
}

/**
 * 「列表中这一行是不是**本 PR 本 sha** 的那一跑」（纯函数，用例逐形钉）。
 *
 * `eventUrl` 是平台给的那条构建的入口地址，形如
 * `…/-/pulls/<号>?…` 或 `…/-/issues/<号>…`。这里**逐字认号**而不是按前缀猜：
 * PR 号与 issue 号共用一套编号，一个 `pull/6513` 的地址里也含 `6513` —— 认的是
 * 「这一段路径里有一个独立的号」，所以前后必须是分隔符（`/`、`?`、`&`、`=` 或串尾）。
 *
 * sha 那一维可选：给了 `targetSha` 就要求「地址里没写 sha 或写的正是它」——
 *
 *   · 地址里带着**别的** sha ⇒ 明确的「不是这一笔」（换了个提交去要日志，本来就该另起）；
 *   · 地址里**没有** sha ⇒ 不因此否掉。按需档的 `merge_sha` 是这一轮才加的，平台上
 *     早先那批 entry 根本不会带它；否掉的话，正在跑的那一条永远认不出来 —— 而这一读
 *     存在的全部意义就是「别为已经在跑的事再起一条」。
 *
 * @param {string} eventUrl 平台给的入口地址
 * @param {number} pr PR 号
 * @param {string | null} targetSha 归一后的目标 sha（null = 不比）
 * @returns {boolean} 是不是本 PR 本 sha 的那一跑
 */
export function matchesOnDemandRun(eventUrl, pr, targetSha) {
  if (eventUrl === "") {
    return false;
  }
  const wanted = String(pr);
  /* 号的前后必须落在分隔符上（`/`、`?`、`&`、`=`）或**地址结束**处。地址末尾常常带
   * 锚点或查询串的开头（`…/pulls/3684#…`），所以 `#` 也算「号到这里为止」——
   * 漏了它这条判据会把每一条不带查询串的 entry 都判成「不是本 PR」，去重恒不命中。 */
  const bounded = new RegExp(`(?:^|[/?&=])${wanted}(?=$|[/?#&=])`, "u");
  if (!bounded.test(eventUrl)) {
    return false;
  }
  if (targetSha === null) {
    return true;
  }
  /* 「地址里没有 sha」与「地址里带着别的 sha」必须分开：只有后者是明确的「不是这一笔」。 */
  const hasSha = /[0-9a-f]{7,64}/iu.test(eventUrl);
  if (!hasSha) {
    return true;
  }
  return eventUrl.toLowerCase().includes(targetSha.toLowerCase());
}

/**
 * 「复用已在跑的那一跑」该念什么（纯函数，`--dry-run` 与真跑共用；§12.20）。
 *
 * 复用这一档必须**说出凭什么复用**：号、状态、以及「要重新派发就照这组入参敲」。
 * 不念的话读者分不清「没起」与「起过了」—— 那正是 #6520 要消掉的两种静默。
 *
 * @param {{sn: string | null, status: string, pr: number, targetSha: string | null}} io 判据读数
 * @returns {string[]} 逐行读数
 */
export function reuseReadoutLines({ sn, status, pr, targetSha }) {
  const id = sn === null ? "(平台没给 sn)" : sn;
  const state = status === "" ? "(空)" : status;
  return [
    `[ship] 按需派发去重：PR #${String(pr)} 上已有一条**没落终态**的按需搬运在跑` +
      `（build ${id} · status=${state}，目标 sha ${targetSha === null ? "n/a" : targetSha.slice(0, 8)}）` +
      "⇒ 这一趟不另起一条，等它落地的 relay 就是这一次要的结果",
    "[ship]   要重新派发就先去那一跑看它卡在哪，或换 `--gh-logs sha:<其他提交>` 点名另一笔；" +
      "本跳一次写动作都没发",
  ];
}

/**
 * 发一次按需触发。**写动作**，只在显式 `--gh-logs` 那条路上够得着。
 *
 * 目标 sha 缺省时自己取一次（ISSUE #6138：`--gh-logs pr:<n>` 那条路上没人能把它递进来）——
 * 取数只认那条 `pull_request` build 绑的预合并 sha，见 {@link pickOnDemandTargetSha}。dry-run 也
 * 只读不写，所以那一档照样取，计划里念出来的就是真会发出去的那一枚。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null},
 *   slug: string, pr: number, dryRun: boolean, log: (l: string) => void,
 *   targetSha?: string | null,
 *   explicitSha?: string | null,
 * }} io `targetSha` 与 `explicitSha` 同义（历史拼写与 `pickOnDemandTargetSha` 的入参名），
 *   先认后者；都没有才按 PR 号去平台取
 * @returns {{ok:boolean, sn:string|null, raw:string, reused:boolean, targetSha:string|null}}
 *   ok 只表示「读到 sn」「复用了已在跑的那一跑」或「dry-run 走完计划」；
 *   `reused` 为真 ⇒ 这一趟**一次写动作都没发**（去重命中，ISSUE #6520），`sn` 是那一跑的号；
 *   `targetSha` 是这一趟真的带出去的那一枚（null = 认不出，日志不会归属任何一笔）
 */
export function triggerOnDemandLogs(io) {
  const targetSha = pickOnDemandTargetSha({
    explicitSha: io.explicitSha ?? io.targetSha ?? null,
    log: io.log,
    pr: io.pr,
    run: io.run,
    slug: io.slug,
  });
  /* run 标题那两段（ISSUE #6497）：dry-run 也照读 —— 它是只读动作，计划里念出来的
   * 就是真会带出去的那两枚，而不是「计划里有、实跑时没有」。 */
  const runTitle = readOnDemandRunTitle({ pr: io.pr, run: io.run, slug: io.slug });
  const args = onDemandTriggerArgs(io.slug, io.pr, targetSha, runTitle, targetSha);
  /* 派发前先问一句「这一轮是不是已经有人在搬了」（ISSUE #6520）：同 sha 上连着起
   * 四条 `#manual` run 不是平台的问题，是这一跳从来没问过。判据与读数见
   * {@link findInFlightOnDemand} —— 复用与真发都是「这一跳做完了」，差别只在念的那一行。 */
  const inFlight = findInFlightOnDemand({
    log: io.log,
    pr: io.pr,
    run: io.run,
    slug: io.slug,
    targetSha,
  });
  if (inFlight.reuse) {
    for (const line of reuseReadoutLines({
      pr: io.pr,
      sn: inFlight.sn,
      status: inFlight.status,
      targetSha,
    })) {
      io.log(line);
    }
    /* 复用这一档**不发写动作**，但也不是「dry-run 走完计划」：它走完了判据。
     * `targetSha` 照交 —— 随后认领 relay 用的还是它。 */
    return { ok: true, raw: "", reused: true, sn: inFlight.sn, targetSha };
  }
  if (io.dryRun) {
    io.log(`[ship] --dry-run 计划：cnb ${args.join(" ")}（一条写动作都不发）`);
    return { ok: true, raw: "", reused: false, sn: null, targetSha };
  }
  const r = io.run("cnb", args);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const raw = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  /* 效应完整转述：平台把 403 / scope 不足写在 stderr，只接 stdout 会念不出理由。 */
  if (r.stdout.trim()) {
    io.log(r.stdout.trimEnd());
  }
  if (r.stderr.trim()) {
    io.log(r.stderr.trimEnd());
  }
  const sn = buildSnFromOutput(raw);
  if (sn === null) {
    io.log("[ship] 按需触发没读到 sn ⇒ 这一跳没有结论（不是「发出去了」）；平台原文见上面两行。");
    return { ok: false, raw, reused: false, sn: null, targetSha };
  }
  io.log(`[ship] 按需触发已派发：build ${sn} · https://cnb.cool/${io.slug}/-/build/logs/${sn}`);
  io.log(
    targetSha === null
      ? "[ship] 这一趟没带目标提交（认不出 PR 的预合并 sha）⇒ 搬回来的那条日志**不会归属任何一笔**，读者侧不会把它认成「已落地」。"
      : `[ship] 这一趟带的目标提交：${targetSha.slice(0, 8)}（marker 的 \`sha=\` 就是它，读者侧按它认领）`,
  );
  return { ok: true, raw, reused: false, sn, targetSha };
}

/**
 * 「这条 relay 是不是**这一跑**按需搬运的产物」（ISSUE #6091）。
 *
 * 三条同时成立才算命中，缺一条都不认 —— 这是本单的正题：过去只比 `assetPath`
 * 与基线不同，于是换**任何**一条别的 relay 都会命中（现场：触发后 20s 就「已落地」，
 * 命中的是别人 PR 上那条 `scope=all`，而它的 `sha=` 是空串）。
 *
 *   ① 档位是 `all`（判红档的旧评论不冒充按需结果）；
 *   ② marker 的 `sha` 归一得出 —— 空 `sha=` 的 relay 说不出自己属于哪一跑，一律不认
 *      （「身份认不出」在这里不是「恒命中」，是「恒不命中」）；
 *   ③ 有目标 sha 时与它一致（短 sha 比前缀，口径同 `pickRelayForSha`）。
 *
 * 没给目标 sha 时不放松成「随便一条新 relay」：改用 `baselineAssetPath` 之外再加一条
 * 「身份认得出」—— 认得出至少能说明它不是别人那条空 sha 的 relay，但**仍然**只是
 * 「有东西落地了」，所以调用方要如实念「不知道是不是这一跑」。
 *
 * @param {{run:string, sha:string, assetPath:string, scope?:string} | null | undefined} meta marker 身份读数
 * @param {{targetSha: string | null, baselineAssetPath: string | null}} ctx 判据面
 * @returns {boolean} 是不是这一跑按需搬运写回来的那条
 */
export function isOnDemandHit(meta, ctx) {
  if (!meta) {
    return false;
  }
  if (relayScopeOf(meta) !== "all") {
    return false;
  }
  if (meta.assetPath === ctx.baselineAssetPath) {
    return false;
  }
  const got = normalizeSha(meta.sha);
  if (got === null) {
    return false;
  }
  const want = normalizeSha(ctx.targetSha);
  if (want === null) {
    return true;
  }
  const n = Math.min(got.length, want.length);
  return got.slice(0, n) === want.slice(0, n);
}

/**
 * 等一条**属于这一跑**的 `scope=all` relay 评论落到 CNB，再把正文读回。
 *
 * 结论来自 `readRelayLogs`（既有执行者）：本函数一次也不自己判「搬好了」，只问它
 * 有没有回正文、marker 是不是这一跑新写出来的（`isOnDemandHit`）。旧评论（没有 scope）
 * 按 `failed` 读，不会被误认成按需档。
 *
 * 角色只有 `--gh-logs pr:<n>` 那一条路（不伺候判红自动回读），所以命中判据比 #3667
 * 当时更严：见 `isOnDemandHit` 的三条。认不出身份时**不猜**，按「没落地」继续等。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null},
 *   slug: string, pr: number, baselineAssetPath?: string | null, targetSha?: string | null,
 *   sleep: (ms: number) => void | Promise<void>, now?: () => number,
 *   intervalMs?: number, maxMs?: number, log: (l: string) => void,
 * }} io
 * @returns {Promise<{ok:boolean, relay:{meta:{run:string,sha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string},text:string}|null, tries:number}>}
 */
export async function awaitOnDemandRelay(io) {
  const now = io.now ?? Date.now;
  const intervalMs = io.intervalMs ?? ON_DEMAND_POLL_INTERVAL_MS;
  const maxMs = io.maxMs ?? ON_DEMAND_POLL_MAX_MS;
  const started = now();
  const targetSha = io.targetSha ?? null;
  const baselineAssetPath = io.baselineAssetPath ?? null;
  let tries = 0;
  let sawStrayWithoutSha = false;
  for (;;) {
    tries += 1;
    /* 有目标 sha ⇒ 按它挑 marker（#6189）：只认「最新一条」时，同一张 PR 上先落地的
     * 别的 `scope=all` 会被读成「这一跑搬完了」。没给目标 sha 时仍走 #3437 原路。
     * 按 sha 挑不到时再读一次「最新一条」—— **只为了把「看见一条空 `sha=` 的 relay」
     * 这件事念出来**（它正是 #6091 现场那条挂错对象的附件），命中判定仍只认
     * `isOnDemandHit`，空 sha 一律不算落地。 */
    const relay =
      readRelayLogs({
        number: io.pr,
        run: io.run,
        sha: targetSha,
        slug: io.slug,
      }) ??
      (targetSha === null ? null : readRelayLogs({ number: io.pr, run: io.run, slug: io.slug }));
    const scope = relayScopeOf(relay?.meta);
    if (relay !== null && isOnDemandHit(relay.meta, { baselineAssetPath, targetSha })) {
      io.log(
        `[ship] 站内回读命中：按需全量日志已落地（第 ${String(tries)} 眼 · run ${relay.meta.run} · sha ${shortOrNa(relay.meta.sha)}）`,
      );
      return { ok: true, relay, tries };
    }
    /* 念一次「看见了一条 relay，但身份认不出」——它正是本单现场那条挂错对象的附件，
     * 不念出来，下一个人还会以为「看见了就是落地了」。只念第一眼，不刷屏。 */
    if (relay !== null && scope === "all" && normalizeSha(relay.meta.sha) === null) {
      if (!sawStrayWithoutSha) {
        sawStrayWithoutSha = true;
        io.log(
          `[ship] 看见一条 scope=all relay（run ${relay.meta.run}）但它的 sha 是空串 ⇒ ` +
            "不认成这一跑的产物（说不出属于哪一笔的日志不能拿来归因当前失败）",
        );
      }
    }
    const elapsed = now() - started;
    if (elapsed >= maxMs) {
      io.log(
        `[ship] 等按需搬运回读超预算（${String(Math.round(elapsed / 1000))}s / ` +
          `${String(Math.round(maxMs / 1000))}s，共 ${String(tries)} 眼）⇒ 没有结论，不是「日志为空」。`,
      );
      io.log(
        targetSha === null
          ? "[ship] 派发后没有新 relay 落地（本次没有 sha 判据，认不出身份的 relay 一律不算命中）。"
          : `[ship] 派发后没有新 relay 落地（等的是 sha ${shortOrNa(targetSha)} 那一条）。`,
      );
      return { ok: false, relay: null, tries };
    }
    io.log(
      `[ship] 等 GA 按需搬运回 CNB…（第 ${String(tries)} 眼 · 已 ${String(Math.round(elapsed / 1000))}s）`,
    );
    // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
    await io.sleep(Math.min(intervalMs, maxMs - elapsed));
  }
}

/**
 * 短 sha 读数（8 位）；空串念 `n/a` —— 与 `ship-gh-logs.mjs` 的 `shortRelaySha` 同形。
 * 不复用那个：它住在呈现层，本模块不为一枚格式化去反向依赖（同 §12.18「就地写、
 * 别急着抽象」那一档 —— 只有 1 个消费点且看不出第二个）。
 *
 * @param {unknown} sha 任意 sha 读数
 * @returns {string} 8 位短 sha 或 `n/a`
 */
function shortOrNa(sha) {
  const s = String(sha ?? "");
  return s === "" ? "n/a" : s.slice(0, 8);
}

/**
 * 一条 `--gh-logs pr:<n>` 里「拿到按需日志」的编排：触发 → 等回读。
 *
 * 基线由调用方给（`runGhLogs` 已经确认 CNB 侧连 marker 都没有 ⇒ 传 `null`），
 * 这里不重复读一次评论列表 —— 同一趟里三次 `list-comments` 没有任何新信息。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null},
 *   slug: string, pr: number, dryRun: boolean, baselineAssetPath?: string | null,
 *   targetSha?: string | null,
 *   sleep: (ms: number) => void | Promise<void>, now?: () => number,
 *   intervalMs?: number, maxMs?: number, log: (l: string) => void,
 * }} io
 * @returns {Promise<{relay:{meta:{run:string,sha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string},text:string}|null, source:string}>}
 *   relay 交给 `runGhLogs` 用既有 `renderRelayLogs` 呈现；null = 没结论（调用方退回 GitHub 链路）
 */
export async function ensureOnDemandLogs(io) {
  const trig = triggerOnDemandLogs({
    dryRun: io.dryRun,
    log: io.log,
    pr: io.pr,
    run: io.run,
    slug: io.slug,
    targetSha: io.targetSha ?? null,
  });
  if (io.dryRun) {
    io.log(
      `[ship] --dry-run 计划：随后轮询 CNB PR #${String(io.pr)} 的 scope=all relay 评论并站内读回（一条写动作都不发）。`,
    );
    return { relay: null, source: "dry-run" };
  }
  if (!trig.ok) {
    return { relay: null, source: "trigger-failed" };
  }
  /* 等的是**派发时真带出去的那一枚**（ISSUE #6138）：这里若还用调用方传进来的
   * `io.targetSha`，那条「没人在这一层解析」的旧路会让「派发不带 sha / 轮询却在等某个
   * sha」同时成立 —— 一条永远等不到的等待。 */
  const awaited = await awaitOnDemandRelay({
    baselineAssetPath: io.baselineAssetPath ?? null,
    targetSha: trig.targetSha,
    intervalMs: io.intervalMs,
    log: io.log,
    maxMs: io.maxMs,
    now: io.now,
    pr: io.pr,
    run: io.run,
    sleep: io.sleep,
    slug: io.slug,
  });
  return awaited.ok
    ? { relay: awaited.relay, source: "on-demand" }
    : { relay: null, source: "timeout" };
}
