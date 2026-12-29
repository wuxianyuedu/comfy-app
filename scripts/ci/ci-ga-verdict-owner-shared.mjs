#!/usr/bin/env node
/**
 * ci-ga-verdict-owner-shared.mjs —— GA verdict owner 共用常量/判定（从 ci-ga-verdict-owner.mjs 拆出）。
 */
/**
 * `ci-ga-verdict-owner.mjs` —— 本族「这一笔回调是谁的」那几层**判据**。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-probe.mjs` / `ci-ga-verdict-executor.mjs` 拆出来时同一个理由：
 * `ci-ga-verdict-status.mjs` 里装的是「从应答里折出本跑那一笔」这条链，而归属判据
 * （谁能算自报身份、哪一笔算别人的）是**声明层** —— 每多一种「平台不给证据」的形态，
 * 这里就多一段判据，而状态链那一段一个字都不用动。混在一份里时，后者会先把前者推到
 * `check-infra-file-size.cjs` 的 900 行硬闸上（R5，无基线可登记）。
 *
 * ## 边界
 *
 * 本层**不发请求判红绿、不写日志**：输入是已经读到手的记录（或执行者与构建号），
 * 输出是「这笔自报的是谁」。判决全在调用方（`ci-ga-verdict-status.mjs` 的
 * `readCallbackStatus` 与 `ci-ga-verdict-readout.mjs` 的轮询）。
 *
 * @module scripts/ci/ci-ga-verdict-owner — 「这一笔回调是谁的」那几层判据
 */
import { cnbJson } from "../ship/ship-exec.mjs";
import { field, isRecord } from "./ci-ga-verdict-ids.mjs";

/* `prOfBuild` 的家在叶子模块 `ci-ga-verdict-ids.mjs`。本模块原样
 * 再导出，既有读者面一个字都不用改。 */
export { prOfBuild } from "./ci-ga-verdict-ids.mjs";

/** 自报行**出现过**的判据（不含值校验：`sha=` 那一位非法也算出现过 —— 那是「认不下的
 * 成因在判据这一侧」的现场，该次现场）。与 `selfReportedOf()` 的取值正则分开住，
 * 因为两者回答的不是同一个问题。 */
export const CALLBACK_SELF_MARK = /\[ga-verdict\] callback (?:self )?sha=/;

/** 平台在 `status` / `state` 两列里说的「这一笔正在写日志」（`Running` / `运行中`）。 */
export const RUNNING_RE = /^(?:running|运行中)$/i;

/** 回调流水线里那一格的名字（`.cnb.yml` 的 `GA 结论判定`）。 */
export const CALLBACK_STAGE_NAME = "GA 结论判定";

/**
 * 平台答回来的**格名**说明这一格就是判定格。
 *
 * 回调流水线里带 `[ga-verdict] callback …` 字样的格不止一格：`prepare` 那一格会把整段
 * sh **原样回显**（源码行是 `sha=$sha`），判定格才是执行出来的那一行。`probe()` 目前只
 * 取 `json.data.content`，把平台同一份应答里的 `name` / `id` 丢掉了 —— 于是「这一格
 * 叫什么」在读数上只剩调用方按名字查到的那件事，而 PR  现场两者**本来就是同一格**
 * （`id=stage-0`、`name=GA 结论判定`）。
 */
const CALLBACK_STAGE_NAME_MARK = /GA\s*结论判定/;

/**
 * 「回调自报身份」这条证据**这条路上走到了哪一步**。
 *
 * 五枚都在 {@link identityReadingOfCallbackLog} 的输出面上，与 `ABSENT_MARK` /
 * `DENIED_MARK`同一个用法：**读数，不是判据** —— 认不出仍是
 * `{pr: "", sha: ""}`，退码一个字不改。分得开是因为下一步完全不同：
 *
 *   · {@link IDENTITY_DENIED} —— 这枚证据被读权挡回来了 ⇒ 换证据（派发侧送 sha）；
 *   · {@link IDENTITY_NO_CONTENT} / {@link IDENTITY_NO_LINE} —— 读到了、里面没有那一行
 *     ⇒ 换通路（回填 `GA_CALLBACK_SHA`），别再指望日志；
 *   · {@link IDENTITY_BROKEN} —— 读不成（执行者出错 / 平台非 403 地回了个空的）⇒
 *     看一眼那一笔与执行者，别按「读权没有」处置；
 */
export const IDENTITY_READ = "(read)";
export const IDENTITY_DENIED = "(denied)";
export const IDENTITY_NO_CONTENT = "(no-content)";
export const IDENTITY_NO_LINE = "(no-line)";
export const IDENTITY_NO_INPUT = "(no-input)";
export const IDENTITY_BROKEN = "(broken)";

/** 「读权被挡回来」的判据（与 `readCallbackOwners` 的 `isDenied` 同源，一处口径）。 */
export const REFUSED_PATTERN = /\b403\b|permission|forbidden|unauthor|not allowed/i;

/**
 * 「这一格日志读不成」里，**是不是被读权挡回来的**。
 *
 * 为什么要再问一次：`cnbJson` 取不到 / 解析不出时**回 `null` 而不抛**，于是 403 与
 * 「平台答了个别的」在它那一层已经长得一模一样。而这两档的下一步完全不同 ——
 * 403 是「换证据」（与归属链三环同一枚读权，`repo-cnb-history:r` 在 PR 事件上没有
 * 开关可改），其余是「看一眼那一笔与执行者」。所以这里按 `callbackBuildDenied`
 * 的口径重发一次同形请求、读**原始回执**的 `stdout + stderr`（只读、一次，
 * 且只在这一笔已经读不成时才问）。
 *
 * 读权判据与 `readCallbackOwners` 的 `isDenied` 同源（`403|permission|forbidden|
 * unauthor|not allowed`），一处口径、两个消费点（§12.18）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 回调 build 的构建号
 * @returns {boolean} true ⇒ 被读权挡回来了
 */
export function refusedReading(exec, slug, sn) {
  let res;
  try {
    res = exec("cnb", [
      "build",
      "get-build-stage",
      "--repo",
      slug,
      "--sn",
      sn,
      "--pipelineId",
      `${sn}-001`,
      "--stageId",
      callbackStageId(exec, slug, sn),
      "-v",
    ]);
  } catch (error) {
    const box = /** @type {{stdout?: unknown, stderr?: unknown}} */ (error ?? {});
    return REFUSED_PATTERN.test(
      `${String(error ?? "")}\n${String(box.stdout ?? "")}\n${String(box.stderr ?? "")}`,
    );
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const { stdout, stderr } = /** @type {{stdout?: unknown, stderr?: unknown}} */ (res ?? {});
  return REFUSED_PATTERN.test(`${String(stdout ?? "")}\n${String(stderr ?? "")}`);
}

/**
 * 回调流水线里那一格的**格 id**（按名字认出来，认不出才回落 `stage-0`）。
 *
 * 从 `get-build-status` 的 `stages[]` 里按名字认；认不出（平台没答 / 名字变了）时
 * 退回现场实测的 `stage-0`。
 *
 * ⚠️ 那条流水线**不止一格自定义 stage**。所以「回落到 `stage-0`」只保证「读得到某一格的日志」，不保证「读到判定格」；
 * 这一格读得到日志这件事，不能当成格 id 蒙对了（那是 该次现场 的前半段）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 构建号
 * @param {{skipLookup?: boolean}} [options] `skipLookup` ⇒ 不查结构、直接用 `stage-0`
 *   （只给「已经问过一次、这次是同一个形状」的第二读用，见调用点）
 * @returns {string} 格 id
 */
export function callbackStageId(exec, slug, sn, { skipLookup = false } = {}) {
  /* `skipLookup`：`get-build-status` 要构建历史读权
   * （PR 档恒 403，``），而就地再问一次是**同一个形状**、答案不会变 —— 所以第二读
   * 用它省掉一次注定被拒的请求。第一读**一律先问结构**。 */
  if (skipLookup) {
    return "stage-0";
  }
  try {
    const res = cnbJson(exec, ["build", "get-build-status", "--repo", slug, "--sn", sn, "-v"]);
    const pipelines = field(field(res?.json, "data"), "pipelinesStatus");
    if (isRecord(pipelines)) {
      for (const one of Object.values(pipelines)) {
        const stages = field(one, "stages");
        if (!Array.isArray(stages)) {
          continue;
        }
        const named = stages.find((it) => String(field(it, "name") ?? "") === CALLBACK_STAGE_NAME);
        const id = String(field(named, "id") ?? "").trim();
        if (id !== "") {
          return id;
        }
      }
    }
  } catch {
    /* 认不出就用退路，不给这一格造新失败面。 */
  }
  return "stage-0";
}

/**
 * 日志里的 ANSI 上色序列（`\u001b[39m` 那一族）。
 *
 * 用 `String.fromCharCode` 拼那个 ESC：正则字面量里写裸的 ESC 会被 lint 判成「匹配控制
 * 字符」，而这里要处理的正是它。一份实现、两个调用点（§12.18）。
 *
 * @returns {RegExp} 匹配一条颜色序列
 */
function stripOf() {
  const esc = String.fromCharCode(27);
  return new RegExp(`${esc}\\[[0-9;]*m`, "g");
}

/**
 * 从**已剥色**的日志正文里认那句自报身份（`[ga-verdict] callback self sha=… pr=…`）。
 *
 * 拆出来是因为「认哪一格」与「怎么认」是两件事：调用方拿它做
 * 「这一格算不算蒙对了」的判据，而最终返回的那一份也走同一个认法。
 *
 * @param {string} text 已剥掉 ANSI 的日志正文
 * @returns {{pr: string, sha: string}} 自报的 PR 号与绑定 sha（认不出时两枚都是空串）
 */
function selfReportedOf(text) {
  /* 自报行要「`sha=<40位>` 与 `pr=` 在**同一行**、`sha=` 在前」—— 那一行就是 `.cnb.yml` 的
   * `echo "[ga-verdict] callback self sha=$sha pr=$pr"`（`self ` 那一节在过渡期可省，
   * 老形状不带它）。
   *
   * 两种「认不出」都是**要它认不出**：
   *   · 应答里只有那段 sh 的源码行（`role=${GA_ROLE:-}` 那一族），没有执行出来的自报行
   *     ；
   *   · 自带**字面量** `\n` 的一行。 */
  const hit =
    /\[ga-verdict\] callback (?:self )?sha=(?<sha>[0-9a-f]{40})\b[^\n]*?\bpr=(?<pr>\d+)\b/.exec(
      text,
    );
  const groups = hit?.groups;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (groups?.["pr"] === undefined || groups["sha"] === undefined) {
    return { pr: "", sha: "" };
  }
  return { pr: groups["pr"], sha: groups["sha"].toLowerCase() };
}

/**
 * 这一格读到的正文**是不是那段 sh 的源码行**。
 *
 * 回调流水线里「`GA 结论判定`」不是**唯一**带 `[ga-verdict]` 的格：`prepare` 那一格把
 * `.cnb.yml` 执行前的整段 sh **原样回显**一遍，而源码里就写着那句
 * `echo "[ga-verdict] callback self sha=$sha pr=$pr"`。那一行**不是**执行出来的自报行 ——
 * 它是脚本形态（`sha=$sha`，`$` 与变量名，而不是 `sha=<40位十六进制>`），所以
 * {@link selfReportedOf} 认不出它（正是要它认不出）。
 *
 * 但「认不出」只有两种读法，下一步完全不同：
 *
 *   · 这一格**没有**那一族字样 ⇒ 多半是读错了格 ⇒ 该去问流水线结构，把格 id 认准；
 *   · 这一格**有那一族字样**（`[ga-verdict] callback …`，就是 {@link selfReportedOf}
 *     要认的那一行）⇒ 自报行在这儿、只是没执行出来 ⇒ 换格和换通路都救不了，别再问一遍。
 *
 * 现场（PR  · `cnb-p79-1k9gb2o1o` · 回调 `cnb-bd8-1k9gb8ci7`）：`stage-0` 回的
 * 89 行里第 39 行是**源码**、第 87 行才是执行出来的自报行，而 `stage-0` 不是
 * `GA 结论判定`（`get-build-status` 显示那一格的真名是 `prepare`）—— 读了一格没有自报行的
 * 日志，再把「没认出来」念成「那一笔没跑到判定格」。
 *
 * @param {string} text 已剥掉 ANSI 的日志正文
 * @returns {boolean} true ⇒ 这一格里出现过那段 sh 的调用字样（源码或执行行）
 */
export function carriesCallbackScript(text) {
  return /\[ga-verdict\] callback (?:self )?/.test(text);
}

/**
 * 从一格日志的应答里认出回调自报的身份（`identityOfCallbackLog` 的那一半纯函数）。
 *
 * 拆出来是为了让「读了两格、认哪一格」那件事只判一次：调用方先试 `stage-0`、没认出来
 * 再问一次流水线结构，两处走的是**同一份**认法（一份实现、两个调用点，§12.18）。
 *
 * 认法在 {@link selfReportedOf} 里（`sha=` 与 `pr=` 要落在**同一行**）：应答里只有那段
 * sh 的源码行（`role=${GA_ROLE:-}` 那一族）时认不出 —— 正是要它认不出。
 *
 * 认不出时**把读到的日志段一并交出去**：现场（PR  ·
 * `cnb-9j5-1k9ga3dpm`）那一格拿到的是 89 行**执行出来的**日志 —— 自报行形状完全正确
 * （`[ga-verdict] callback self sha=55ec54f2… pr=6484`），而回读侧念的是「那几格日志里
 * 没有 `callback sha=… pr=…` 这一行」。于是「真没有那一行」与「认它的判据在这一形上
 * 不成立」在读数上同形，读者被指去查一个没有病因的方向。所以这里把「读到了什么」
 * 也交出来，话术才说得出这两者的差别（`identityMarkLines` 的 `(no-line)` 那一档）。
 *
 * @param {{json?: unknown} | null} res 那一格的读数（`get-build-stage` 的应答；
 *   认的是 `json.data.content` 这一条，所以只声明这一条就够 —— 用例不必造出
 *   完整的 `ExecResult`）
 * @returns {{pr: string, sha: string, text: string, hasScript: boolean, hit: boolean,
 *   stageName: string, isVerdictStage: boolean}}
 *   自报的身份（认不出时两枚都是空串）+ 这一格**已剥色**的日志正文（读不到 `content` 时
 *   为空串；只供读数，不参与判定）+ 这一格**出现过那段 sh 的调用字样**没有
 *   （{@link carriesCallbackScript}，是「读错了格」与「那一笔没跑到判定格」的见面礼，
 *   见 该次现场）+ 这一格**出现过自报行**没有（`hit`：与「认没认下」是两个问题，
 *   见 该次现场）+ 平台答回来的格名与它算不算判定格（`stageName` / `isVerdictStage`，
 *   该次现场：第二次读要不要换全靠它 —— 见 {@link identityReadingOfCallbackLog}）
 */
export function identityFromStage(res) {
  const content = res ? field(field(res.json, "data"), "content") : null;
  /* 平台答回来的格名：读不到正文的那一档也要念得出来，所以它在
   * 「没有 content」那条早退分支上**先**取好，与正文无关。 */
  const stageName = String(field(field(res?.json, "data"), "name") ?? "").trim();
  const isVerdictStage = CALLBACK_STAGE_NAME_MARK.test(stageName);
  if (!Array.isArray(content)) {
    return { pr: "", sha: "", text: "", hasScript: false, hit: false, stageName, isVerdictStage };
  }
  const text = content.map((line) => String(line ?? "").replaceAll(stripOf(), "")).join("\n");
  /* `hit` 是「这一格的正文里**出现过**自报行」这一件事的**原始**读数：
   * 与「认没认下」（`selfReportedOf` 那两个捕获组）分开 —— 现场两种成因（真没有 /
   * 有、只是判据没认下）下一步完全不同，而旧读数把它们念成同一句。 */
  return {
    ...selfReportedOf(text),
    text,
    hasScript: carriesCallbackScript(text),
    hit: CALLBACK_SELF_MARK.test(text),
    stageName,
    isVerdictStage,
  };
}

/**
 * 那一格**这一次读到了什么**：格名 / 有没有正文 / 几行 / 自报行命中没命中。
 *
 * 现场（PR  · `cnb-294-1k9gdda6d`）这一格的两行读数是分开念的：
 *
 *   [ga-readout] 自报身份：build cnb-294-… ⇒ 没认出来（那几格日志里没有 `callback …` 这一行）· 第二格 · 没读到 content
 *
 * 两句话**同时成立就是自相矛盾** —— 自报行在不在，只有「读到没读到正文」与「那一行
 * 命中没命中」摆在一起才读得出来。所以合成一枚：
 *
 *   · `ok=false` ⇒ `没读到 content`（此时**不**说「里面没有那一行」）；
 *   · `ok=true`  ⇒ `<n> 行 · 自报行 命中`／`· 自报行 未见`（`lines` 与 `hit` 一起念）。
 *
 * 格名那一半只在平台真的答了它时才念：`stage-0（GA 结论判定）` ——
 * 「`stage-0` 就叫判定格」与「它只是回落的那一格」在读数上必须分得开，那是「还没跑到」
 * 与「读错了格」两种成因的见面礼。
 *
 * ⚠️ **住在这一份，因为它读的就是 {@link identityReadingOfCallbackLog} 的 `out.probe`
 * 交出来的那一份对象**：两处形状漂开时（判据读 `{stageId, ok, lines,
 * hit}`、入口却把整个回调参数递进来），这条读数**恒空**而没有任何人看得见。判据与输入
 * 形状放在一起，再由端到端那条用例钉住形状本身。
 *
 * 只喂话术、不参与判决（认不出仍是 `2`，fail-closed 拦合）。
 *
 * @param {{stageId?: string, ok?: boolean, lines?: number, hit?: boolean,
 *   stageName?: string}} one 那一格的读数
 * @returns {string} 一行人读读数（格名缺席时也照念其余两半，不吞掉）
 */
export function shapeOf(one = {}) {
  const stage = `${String(one.stageId ?? "") || "(未标)"}${stageTitleOf(one.stageName)}`;
  if (one.ok !== true) {
    return `${stage} · 没读到 content`;
  }
  /* 有正文才谈「那一行在不在」：`hit` 缺省按「未见」念 —— 那是保守的一侧，
   * 与 `(no-line)` 这一档本身的含义一致（认不出就是没命中）。 */
  return `${stage} · ${Number(one.lines ?? 0)} 行 · 自报行 ${one.hit === true ? "命中" : "未见"}`;
}

/**
 * 格名那半截读数：`"GA 结论判定"` → `` `（GA 结论判定）` ``。
 *
 * 平台没答名字时回空串 —— 「答了个没名字的格」与「没问过」在读数上必须分得开，
 * 所以不写「(未标)」那一档（那是 `stageId` 的写法，两者不是同一件事）。
 *
 * @param {string} [name] 平台答回来的格名（`get-build-stage` 应答的 `data.name`）
 * @returns {string} 括号那一段，或空串
 */
function stageTitleOf(name) {
  const text = String(name ?? "").trim();
  return text === "" ? "" : `（${text}）`;
}

/**
 * 那一格**答的是不是判定格本身**。
 *
 * 回读格据此把「判定格还没写完、正文为骨架」与「读错了格」分开（{@link shapeOf} 念出
 * 格名只是读数，这一枚才是那个分支的条件）。认的是 {@link CALLBACK_STAGE_NAME_MARK}
 * 那一份 —— 与 {@link identityFromStage} 里 `isVerdictStage` 同一颗正则，一处定义。
 *
 * @param {{stageName?: string} | null | undefined} one `out.probe` 交出来的那一份
 * @returns {boolean} true ⇒ 平台答回来的格名就是判定格
 */
export function isVerdictStageOf(one) {
  return CALLBACK_STAGE_NAME_MARK.test(String(one?.stageName ?? ""));
}

/**
 * 从回调 build **自己的日志**里认它自报的身份。
 *
 * 这是本格唯一一条**不要构建历史读权**的归属证据。三环归属（`--sn` 定向查 /
 * `--event` 翻页 / `--sha` 定向枚举）都走 `get-build-logs`，要 `repo-cnb-history:r`,
 * 而 PR 档那枚令牌没有这一枚权限（ / ：这条路在 PR 事件上也没有开关可改）
 * ⇒ 三环全 403、归属表恒为空，本跑自己的终态被判成「认不出归属」。
 *
 * 但**回调 build 的日志本身**是另一枚权限（`repo-cnb-trigger:r`）—— 那正是派发那一跳
 * 用的权限，PR 档上一定在。而那段 sh（`.cnb.yml` 的 `GA 结论判定`）自己就把身份念了
 * 出来：`[ga-verdict] callback self sha=<预合并 sha> pr=<号>`。
 * 于是从 status 项的 `target_url` 取出 sn、按 sn 读回它那一格，就能把「这笔是谁的」
 * 问出来 —— 不多一次写、不需要新的读权。
 *
 * 平台**不让我们**写 `commit-status.description`（实测：写进去的是回调 build 自己的
 * 终态摘要 `success [4.7s]`，回读到的也是它；那条路走不通，别再试第二次）。
 *
 * 认不出（读不到 / 日志里没有那一行 / 值非法）⇒ 各字段空串，调用方照旧退回原来的三层
 * 判据 —— 证据缺席不作恶，一个退码都不改。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 回调 build 的构建号（从 status 项的 `target_url` 认出来）
 * @param {{probe?: (reading: {hit: boolean, lines: number, ok: boolean, stageId: string,
 *   stageName?: string, shape?: string}) => void}} [out]
 *   读数出口：把「**平台答回来的是哪一格**、读没读到、几行」交回
 *   调用方 —— 它是**读数**，不参与任何判定；不给就一个字都不写。
 * @returns {{identity: {pr: string, sha: string}, mark: string, text: string}} 自报身份 +
 *   这一路走到哪一步（`mark` 见 {@link IDENTITY_READ} 一族）+ 那一格**已剥色**的日志正文
 *
 */
