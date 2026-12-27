/* sequential-await: 轮询本就是串行等待，并行没有意义 */
/**
 * `ship-ga-logs-on-demand-read.mjs` —— 按需日志链路的两条只读取数口：
 * PR run 标题（`readOnDemandRunTitle`）与 `pull_request` build 的归属 sha
 * （`readPullMergeBuildSha`）。
 *
 * 从 `ship-ga-logs-on-demand.mjs` 拆出：主模块已临近文件长度硬闸，这两条读数
 * 只依赖 `ship-exec` / `ship-build` / `ship-core` / `ship-ga-logs-cnb`，与调度、
 * 轮询无关，独立成件后主模块回到闸下。
 */
import { cnbJson } from "./ship-exec.mjs";

/* 「列表里那一行是不是本 PR」的取数：平台在这条命令上有两种信封，`asArray` 都认
 * （与 `--diagnose` 那条归属链是同一份 —— 不在这里再读一遍 `data` / `data.data`）。 */
import { asArray } from "./ship-build.mjs";
import { normalizeSha } from "./ship-ga-logs-cnb.mjs";
import { readPullVerdict } from "./ship-core.mjs";

/**
 * 「这一跑已经不会自己再动了」的状态词表（去重判据的一半）。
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
 * 读平台 PR 的标题与单号—— 只服务 run 标题那一格，不参与任何判定。
 *
 * 现场：按需派发（`workflow_dispatch`）没有 PR 号，`pr-gate.yml` 的 `run-name` 于是
 * 渲染成 `PR #manual · <sha>`，GA 的 run 列表上几十条同形条目只剩 sha —— 既认不出
 * 在修什么，也读不出「这是按需档」与「自动档漏了 PR 号」的区别。
 *
 * `label` 取 `PR #<号> · 按需日志`（显式标出这是按需搬运，不是自动档 PR gate）；
 * `title` 是平台 `data.title`。两者都走 `readPullVerdict` 的同一份解析（字段口径
 * 不另立）。取不到时都回空串，那一档 run 标题退回只念 sha —— **不编标题**。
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
  return {
    label: /^\d+$/u.test(n) ? `PR #${n} · 按需日志` : "按需日志",
    title: flat,
  };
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
 * 从一条 build 行里取它属于哪张 PR（平台回话的真实形状）。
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
  const url = String(build["eventUrl"] ?? "").trim();
  return /\/pulls\/(?<n>\d+)\/?(?:[?#].*)?$/u.exec(url)?.groups?.["n"] ?? "";
}

/**
 * 平台那条 `pull_request` build 绑在哪一笔提交上。
 *
 * 这是**唯一**的取数口：`pulls get-pull` 在本机读到的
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
    /* 现场：这里原本写的是 `list-builds`，而 `cnb build` 下没有这条命令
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
   * 先前那一处踩过同一个坑）—— 不再在本模块抄第二份形状判据。
   * 现场：这一跳除了命令名写错，`data` 套了一层之后 `Array.isArray` 也不成立，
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
    .filter((build) => {
      /* 跳过仍在跑的构建：它的 relay 尚不存在，拿它的 sha 去认领会「恒对不上」，
       * 进而让 `--gh-logs pr:` 误发一次按需 `workflow_dispatch`（GA 列表上显示为
       * `Manually run`，与 PR 自动档混在一起）。缺 status 的旧回话按终态处理，保持兼容。 */
      const status = String(build.status ?? "")
        .trim()
        .toLowerCase();
      return status === "" || ON_DEMAND_TERMINAL_STATUS.has(status);
    })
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
   * 的兜底（历史理由），实测它不是兜底而是**主路径**：旧代码只认平台不返回
   * 的那几个字段，精确匹配恒不命中 ⇒ 每次走兜底，并发开 PR 时最新那条属于别人
   * （现场：给 6790 认到 6791 的 head）。错认比不认更贵：派发去等一枚永不出现的 marker，
   * 等满墙钟预算后只念「没有结论」。宁可 null 让调用方念「这一笔不会归属」。 */
  return null;
}
