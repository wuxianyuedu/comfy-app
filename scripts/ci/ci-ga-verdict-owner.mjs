#!/usr/bin/env node
/**
 * `ci-ga-verdict-owner.mjs` —— 本族「这一笔回调是谁的」那几层**判据**（ISSUE #6472）。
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
import { executorAbsent } from "./ci-ga-verdict-executor.mjs";
/* 「第二条通路」拆在 `identity-record` 那一份（ISSUE #6550）：`check-infra-file-size.cjs`
 * 的 R5 是 900 行硬闸、没有基线可登记，而这一段本来就是另一次平台请求、另一套应答形状，
 * 不该和「日志正文怎么认」挤在同一份里。 */
import { identityFromBuildRecord } from "./ci-ga-verdict-identity-record.mjs";
import { field, isRecord, prOfBuild, shaFromTitle } from "./ci-ga-verdict-ids.mjs";

/* `prOfBuild` 的家在叶子模块 `ci-ga-verdict-ids.mjs`（ISSUE #6550：`identity-record`
 * 那一份也要用它，而它 import 本模块 ⇒ 放这里就是一条真的 import 环）。本模块原样
 * 再导出，既有读者面一个字都不用改。 */
export { prOfBuild } from "./ci-ga-verdict-ids.mjs";

/** 自报行**出现过**的判据（不含值校验：`sha=` 那一位非法也算出现过 —— 那是「认不下的
 * 成因在判据这一侧」的现场，ISSUE #6494）。与 `selfReportedOf()` 的取值正则分开住，
 * 因为两者回答的不是同一个问题。 */
const CALLBACK_SELF_MARK = /\[ga-verdict\] callback (?:self )?sha=/;

/** 平台在 `status` / `state` 两列里说的「这一笔正在写日志」（`Running` / `运行中`）。 */
const RUNNING_RE = /^(?:running|运行中)$/i;

/** 回调流水线里那一格的名字（`.cnb.yml` 的 `GA 结论判定`）。 */
export const CALLBACK_STAGE_NAME = "GA 结论判定";

/**
 * 平台答回来的**格名**说明这一格就是判定格（ISSUE #6500）。
 *
 * 回调流水线里带 `[ga-verdict] callback …` 字样的格不止一格：`prepare` 那一格会把整段
 * sh **原样回显**（源码行是 `sha=$sha`），判定格才是执行出来的那一行。`probe()` 目前只
 * 取 `json.data.content`，把平台同一份应答里的 `name` / `id` 丢掉了 —— 于是「这一格
 * 叫什么」在读数上只剩调用方按名字查到的那件事，而 PR #6499 现场两者**本来就是同一格**
 * （`id=stage-0`、`name=GA 结论判定`）。
 */
const CALLBACK_STAGE_NAME_MARK = /GA\s*结论判定/;

/**
 * 「回调自报身份」这条证据**这条路上走到了哪一步**（ISSUE #6476）。
 *
 * 五枚都在 {@link identityReadingOfCallbackLog} 的输出面上，与 `ABSENT_MARK` /
 * `DENIED_MARK`（ISSUE #6461 / #6452）同一个用法：**读数，不是判据** —— 认不出仍是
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
const REFUSED_PATTERN = /\b403\b|permission|forbidden|unauthor|not allowed/i;

/**
 * 「这一格日志读不成」里，**是不是被读权挡回来的**（ISSUE #6476）。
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
function refusedReading(exec, slug, sn) {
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
 * ⚠️ 那条流水线**不止一格自定义 stage**（ISSUE #6488 现场 · PR #6484 ·
 * `cnb-bd8-1k9gb8ci7`：`stages[]` 是 `Prepare` / `GA 结论判定` / `BeforeEnd` /
 * `PR 失败立案` / …，而 `stage-0` 是 `Prepare` —— 它把 `.cnb.yml` 的整段 sh **回显**
 * 一遍）。所以「回落到 `stage-0`」只保证「读得到某一格的日志」，不保证「读到判定格」；
 * 这一格读得到日志这件事，不能当成格 id 蒙对了（那是 ISSUE #6479 的前半段）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 构建号
 * @param {{skipLookup?: boolean}} [options] `skipLookup` ⇒ 不查结构、直接用 `stage-0`
 *   （只给「已经问过一次、这次是同一个形状」的第二读用，见调用点）
 * @returns {string} 格 id
 */
export function callbackStageId(exec, slug, sn, { skipLookup = false } = {}) {
  /* `skipLookup`（ISSUE #6477 复核第三跑 / #6488）：`get-build-status` 要构建历史读权
   * （PR 档恒 403，`#3491`），而就地再问一次是**同一个形状**、答案不会变 —— 所以第二读
   * 用它省掉一次注定被拒的请求。第一读**一律先问结构**（ISSUE #6488：不再「先蒙
   * `stage-0`」，那一蒙在读错格时会把答案蒙没）。 */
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
 * 拆出来是因为「认哪一格」与「怎么认」是两件事（ISSUE #6479）：调用方拿它做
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
   *     （ISSUE #6479）；
   *   · 自带**字面量** `\n` 的一行（ISSUE #6480 现场：`echo` 内建不解释 `\n`，旧写法落地的
   *     正是这一形，线上那份自报身份从来认不出）。 */
  const hit =
    /\[ga-verdict\] callback (?:self )?sha=(?<sha>[0-9a-f]{40})\b[^\n]*?\bpr=(?<pr>\d+)\b/.exec(
      text,
    );
  const groups = hit?.groups;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (groups?.pr === undefined || groups.sha === undefined) {
    return { pr: "", sha: "" };
  }
  return { pr: groups.pr, sha: groups.sha.toLowerCase() };
}

/**
 * 这一格读到的正文**是不是那段 sh 的源码行**（ISSUE #6488）。
 *
 * 回调流水线里「`GA 结论判定`」不是**唯一**带 `[ga-verdict]` 的格：`prepare` 那一格把
 * `.cnb.yml` 执行前的整段 sh **原样回显**一遍，而源码里就写着那句
 * `echo "[ga-verdict] callback self sha=$sha pr=$pr"`。那一行**不是**执行出来的自报行 ——
 * 它是脚本形态（`sha=$sha`，`$` 与变量名，而不是 `sha=<40位十六进制>`），所以
 * {@link selfReportedOf} 认不出它（正是要它认不出）。
 *
 * 但「认不出」只有两种读法，下一步完全不同（ISSUE #6479 / #6488）：
 *
 *   · 这一格**没有**那一族字样 ⇒ 多半是读错了格 ⇒ 该去问流水线结构，把格 id 认准；
 *   · 这一格**有那一族字样**（`[ga-verdict] callback …`，就是 {@link selfReportedOf}
 *     要认的那一行）⇒ 自报行在这儿、只是没执行出来 ⇒ 换格和换通路都救不了，别再问一遍。
 *
 * 现场（PR #6484 · `cnb-p79-1k9gb2o1o` · 回调 `cnb-bd8-1k9gb8ci7`）：`stage-0` 回的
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
 * sh 的源码行（`role=${GA_ROLE:-}` 那一族）时认不出 —— 正是要它认不出（ISSUE #6479）。
 *
 * 认不出时**把读到的日志段一并交出去**（ISSUE #6487）：现场（PR #6484 ·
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
 *   见 ISSUE #6488）+ 这一格**出现过自报行**没有（`hit`：与「认没认下」是两个问题，
 *   见 ISSUE #6494）+ 平台答回来的格名与它算不算判定格（`stageName` / `isVerdictStage`，
 *   ISSUE #6500：第二次读要不要换全靠它 —— 见 {@link identityReadingOfCallbackLog}）
 */
export function identityFromStage(res) {
  const content = res ? field(field(res.json, "data"), "content") : null;
  /* 平台答回来的格名（ISSUE #6500）：读不到正文的那一档也要念得出来，所以它在
   * 「没有 content」那条早退分支上**先**取好，与正文无关。 */
  const stageName = String(field(field(res?.json, "data"), "name") ?? "").trim();
  const isVerdictStage = CALLBACK_STAGE_NAME_MARK.test(stageName);
  if (!Array.isArray(content)) {
    return { pr: "", sha: "", text: "", hasScript: false, hit: false, stageName, isVerdictStage };
  }
  const text = content.map((line) => String(line ?? "").replaceAll(stripOf(), "")).join("\n");
  /* `hit` 是「这一格的正文里**出现过**自报行」这一件事的**原始**读数（ISSUE #6494）：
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
 * 那一格**这一次读到了什么**：格名 / 有没有正文 / 几行 / 自报行命中没命中（ISSUE #6494 / #6500）。
 *
 * 现场（PR #6487 · `cnb-294-1k9gdda6d`）这一格的两行读数是分开念的：
 *
 *   [ga-readout] 自报身份：build cnb-294-… ⇒ 没认出来（那几格日志里没有 `callback …` 这一行）· 第二格 · 没读到 content
 *
 * 两句话**同时成立就是自相矛盾** —— 自报行在不在，只有「读到没读到正文」与「那一行
 * 命中没命中」摆在一起才读得出来。所以合成一枚：
 *
 *   · `ok=false` ⇒ `没读到 content`（此时**不**说「里面没有那一行」）；
 *   · `ok=true`  ⇒ `<n> 行 · 自报行 命中`／`· 自报行 未见`（`lines` 与 `hit` 一起念）。
 *
 * 格名那一半只在平台真的答了它时才念（ISSUE #6500）：`stage-0（GA 结论判定）` ——
 * 「`stage-0` 就叫判定格」与「它只是回落的那一格」在读数上必须分得开，那是「还没跑到」
 * 与「读错了格」两种成因的见面礼。
 *
 * ⚠️ **住在这一份，因为它读的就是 {@link identityReadingOfCallbackLog} 的 `out.probe`
 * 交出来的那一份对象**（ISSUE #6499 现场）：两处形状漂开时（判据读 `{stageId, ok, lines,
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
 * 格名那半截读数（ISSUE #6500）：`"GA 结论判定"` → `` `（GA 结论判定）` ``。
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
 * 那一格**答的是不是判定格本身**（ISSUE #6500）。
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
 * 从回调 build **自己的日志**里认它自报的身份（ISSUE #6452）。
 *
 * 这是本格唯一一条**不要构建历史读权**的归属证据。三环归属（`--sn` 定向查 /
 * `--event` 翻页 / `--sha` 定向枚举）都走 `get-build-logs`，要 `repo-cnb-history:r`,
 * 而 PR 档那枚令牌没有这一枚权限（#3491 / #2551：这条路在 PR 事件上也没有开关可改）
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
 *   读数出口（ISSUE #6479 / #6488）：把「**平台答回来的是哪一格**、读没读到、几行」交回
 *   调用方 —— 它是**读数**，不参与任何判定；不给就一个字都不写。
 * @returns {{identity: {pr: string, sha: string}, mark: string, text: string}} 自报身份 +
 *   这一路走到哪一步（`mark` 见 {@link IDENTITY_READ} 一族）+ 那一格**已剥色**的日志正文
 *   （ISSUE #6487：认不出时用它分「那儿真没有那一行」与「有、只是判据没认下」；
 *   同样是读数，不参与判定）
 */
/**
 * 从回调 build **自己的日志**里认它自报的身份（ISSUE #6452）。
 *
 * 这是本格唯一一条**不要构建历史读权**的归属证据。三环归属（`--sn` 定向查 /
 * `--event` 翻页 / `--sha` 定向枚举）都走 `get-build-logs`，要 `repo-cnb-history:r`,
 * 而 PR 档那枚令牌没有这一枚权限（#3491 / #2551：这条路在 PR 事件上也没有开关可改）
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
 *   读数出口（ISSUE #6479 / #6488）：把「**平台答回来的是哪一格**、读没读到、几行」交回
 *   调用方 —— 它是**读数**，不参与任何判定；不给就一个字都不写。
 * @returns {{identity: {pr: string, sha: string}, mark: string, text: string}} 自报身份 +
 *   这一路走到哪一步（`mark` 见 {@link IDENTITY_READ} 一族）+ 那一格**已剥色**的日志正文
 *   （ISSUE #6487：认不出时用它分「那儿真没有那一行」与「有、只是判据没认下」；
 *   同样是读数，不参与判定）
 */
export function identityReadingOfCallbackLog(exec, slug, sn, out = {}) {
  /** @type {{pr: string, sha: string}} */
  const empty = { pr: "", sha: "" };
  /**
   * 这一路没认出来。
   *
   * `text` 是**那一格读到的日志正文**（ISSUE #6487）：认不出时它是唯一能分开
   * 「那儿真没有 `callback sha=… pr=…` 那一行」与「有、只是判据没认下」的读数。
   *
   * @param {string} mark 缺席形态
   * @param {string} [text] 已剥色的日志正文（读不到时为空串）
   * @returns {{identity: {pr: string, sha: string}, mark: string, text: string}}
   */
  const miss = (mark, text = "") => ({ identity: empty, mark, text });
  if (!sn || !slug) {
    return miss(IDENTITY_NO_INPUT);
  }
  try {
    /* `get-build-stage` 要 `pipelineId` 与**格 id**：回调流水线只有一格（sn 自带流水线
     * id：`<pipelineId>-001`），格 id 从 `get-build-status` 的 `stages[]` 按名字认，
     * 认不出时退回现场实测的 `stage-0`。
     *
     * ⚠️ 这条 `get-build-status` 走的是**构建历史读权**（`repo-cnb-history:r`）—— 它在
     * PR 档上恒 403（#3491）。所以先试 `stage-0`：认得出就直接读日志（那一步只要
     * `repo-cnb-trigger:r`，PR 档就有）；认不出才去问 `get-build-status`。
     * 现场（`cnb-akk-1k9g1e74u`）：回调流水线确实就是一格 `stage-0`，而旧写法无条件先
     * 问一次 `get-build-status`（403）才回落 —— 同一个已知形状上白付一次被拒请求。 */
    /** @param {string} stageId 格 id @returns {ReturnType<typeof cnbJson>} 那一格的读数 */
    const stage = (stageId) =>
      cnbJson(exec, [
        "build",
        "get-build-stage",
        "--repo",
        slug,
        "--sn",
        sn,
        "--pipelineId",
        `${sn}-001`,
        "--stageId",
        stageId,
        "-v",
      ]);
    /* ⚠️ 「`stage-0` 读得到日志」**不等于**「格 id 蒙对了」（ISSUE #6479 的两形现场）：
     *   · `cnb-unc-1k9g1utg9`：`stage-0` 回来的 `content` **非空**，但只有这段 sh 的前半截
     *     （`role=${GA_ROLE:-}` 那一族的**源码行**），没有执行出来的自报行；
     *   · `cnb-7j4-1k9g3p6ee`：`stage-0` 回来的应答**有 `data`、没有 `content`**（骨架）。
     * 旧判据（`content` 是不是数组）把两形都读成「这一格读错了 / 读到了 ⇒ 不必再问」，
     * 于是按名字查到的那一格从来没被认真读过，自报身份永远认不出。
     *
     * 判据换成「**认出了自报身份**才叫蒙对」：认不出就再问一次流水线结构（那一枚要
     * 构建历史读权，403 时 `callbackStageId()` 自己回落到 `stage-0`，这一路退化成
     * 「同一个格读第二遍」—— 多一次读、不改任何判决）。 */
    /**
     * 读一格日志，并把它认成自报身份。
     *
     * @param {string} stageId 格 id
     * @returns {{stageId: string, lines: number, ok: boolean, shape: string,
     *   read: {pr: string, sha: string, text: string, hasScript: boolean, hit: boolean,
     *     stageName: string, isVerdictStage: boolean},
     *   res: ReturnType<typeof cnbJson>}}
     *   那一格的读数与认法结果（`read.text` 是**实际读到的正文**，ISSUE #6487；`res` 是原始
     *   应答，判「读权 403 vs 平台回了个别的」要用）
     */
    const probe = (stageId) => {
      const res = stage(stageId);
      const content = res ? field(field(res.json, "data"), "content") : null;
      return {
        /* 这一格的读数（ISSUE #6479 / #6488）：`stageId` 是**实际读的是哪一格**、`ok` 是
         * 「平台答了且带 content」、`lines` 是行数、`read` 是认没认出自报身份、`read.hasScript`
         * 是这一格有没有那段 sh 的调用字样。分开念才把「读错了格」「读不到」「读到了但没有
         * 那一行」三者分开 —— 现场为「几者同形」多烧了三跑。
         * `res` 一并带出去：那两格的应答正是判「读权 403 vs 平台回了个别的」的原始回执
         * （ISSUE #6476），别为了拿它再问平台一遍。 */
        res,
        stageId,
        ok: Array.isArray(content),
        lines: Array.isArray(content) ? content.length : 0,
        /* 应答形状的**原始读数**（ISSUE #6506 现场复核）：`(no-content)` 有两种成因 ——
         * 平台只回骨架（`data` 在、`content` 不在），与「`data` 压根没有」（读错了格 /
         * 应答形状变了）。旧读数把两者念成同一句，而下一步完全不同。这里把应答里
         * **实际有哪些键**交出去（只念键名、不念内容），读者不必再去猜。 */
        /* 两段：应答顶层键 + `data` 内部的键（`data` 不在时标 `(no-data)`）。后者是
         * 「平台答了、只是这一格没有正文」与「`data` 的形状根本是另一套」的分水岭
         * （ISSUE #6506 现场复核：顶层键齐全、`data` 也在，而 `content` 仍不是数组）。 */
        shape:
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
          res === null || res === undefined
            ? "(no-json)"
            : `${Object.keys(res.json ?? {}).join(",")} | data=${dataKeysOf(res.json)}`,
        read: identityFromStage(res),
      };
    };
    /* ⚠️ 先拿**按名字查到的那一格**读，不再「先蒙 `stage-0`」（ISSUE #6488）：`stage-0`
     * 未必是判定格 —— 现场（PR #6484 · `cnb-p79-1k9gb2o1o` · 回调 `cnb-bd8-1k9gb8ci7`）
     * 那一笔的 `stage-0` 真名是 `prepare`，回的是 `.cnb.yml` 的**整段 sh 回显**；
     * 判定格另有其名。旧写法「先试 `stage-0`、认不出再问结构」在这一形下要么读到
     * 别的格（把「没跑到判定格」念成病因），要么白付一次读。 */
    const first = probe(callbackStageId(exec, slug, sn));
    /* 「要不要再问一次流水线结构」的判据是**这一格算不算蒙对**（ISSUE #6479 / #6488）：
     * 认出了自报身份 ⇒ 蒙对了，不必再问；认不出 ⇒ 再问一次（`callbackStageId()` 那条
     * `get-build-status` 要构建历史读权，403 时自己回落 `stage-0`，这一路就退化成
     * 「同一个格读第二遍」—— 多一次读、不改任何判决）。
     *
     * 而「认不出」里有一形**不必再问**：这一格里出现过那段 sh 的调用字样
     * （`read.hasScript`）⇒ 自报行就在这一格、只是没执行成可认的那一行，换格救不了
     * （ISSUE #6488 现场：那一格回的那几十行里就带着 `[ga-verdict] callback self sha=$sha …`
     * 那段**源码**）。 */
    const misinterpreted = first.read.pr === "" || first.read.sha === "";
    /* 「这一笔还没跑到判定格」同样是**不必再问**的一形（ISSUE #6500）：回调 build 一启动，
     * 判定格 `stage-0` 就在排行榜上挂着（`duration=0`、没有内容），而那一格**就是**判定格
     * —— 平台答回来的 `name` 写着 `GA 结论判定`。此时它当然一个自报行都没有，`hasScript`
     * 也是假；再问一次结构只会读回同一格（PR 档 `get-build-status` 恒 403），白付一次读。 */
    const pendingVerdict = first.read.isVerdictStage === true && !first.ok;
    /* `pendingVerdict` 只是「骨架不必再问」里带格名的那一支；没答格名的骨架同样不必问
     * （已过清理期的骨架重问一次还是同一格、同一份骨架）。**一次读 ≠ 两份读数**：这一条
     * 只省掉那次白付的请求，`first` / `again` 两份里挑哪一份仍走下面那条判据。 */
    const second = misinterpreted && !first.read.hasScript && !pendingVerdict;
    const again = second ? probe(callbackStageId(exec, slug, sn, { skipLookup: true })) : first;
    /* 选哪一份读数，只认**认出身份**这一件事（ISSUE #6492）：第一次认出就留第一次，
     * 两次都认不出就留第一次 —— `mark` 才不会从 `(no-content)` 漂成 `(broken)`
     * （ISSUE #6479 的第二形现场）。
     *
     * ⚠️ **「行数多」不是更好的证据**（ISSUE #6499 现场 · 回调 `cnb-4ht-1k9hdl48b`）：
     * 上一版这里是 `again.read.pr !== "" && again.read.sha !== "" ? again
     * : (again.ok && (!first.ok || again.lines > first.lines) ? again : first)`，
     * 于是**两份都认不出**时按行数取多的一份。而 `callbackStageId()` 在
     * `get-build-status` 被 403 挡回来时（PR 档没有 `repo-cnb-history:r`）回落
     * `stage-0`，第二读与第一读**读的是同一格** —— 同一份日志比行数，结果在
     * 「读过、没读到正文」与「读过、有正文但没那一行」之间来回抖，而那一格**恰好就是
     * 判定格**（平台答回来的 `name` 是 `GA 结论判定`、89 行、第 84 行就是
     * `[ga-verdict] callback self sha=…`）。认不出是**读数**上的事，不该被行数改写。 */
    const picked =
      again.read.pr !== "" && again.read.sha !== ""
        ? again
        : again !== first && !first.ok && again.ok
          ? again
          : first;
    /* 读数出口（ISSUE #6479）：只念、不判 —— 调用方拿它把「哪一格、读没读到、几行」
     * 写进日志，归属判决仍走返回值那一条链。 */
    /* 契约只有三枚（`stageId` / `ok` / `lines`）：调用方念的是**平台答回来的格 id**，
     * 「第几格」那一枚没有读者（ISSUE #6488 已把它换掉）。 */
    /* `hit` 是「这一格里**有没有**自报行」的读数（ISSUE #6494）：`(no-line)` 那一档
     * 话术此前只能念「里面没有那一行」—— 而它其实有两种成因（真没有 / 有、只是判据
     * 没认下），分不开是因为读数里没带上「命中没命中」。这里是**原始**命中：按
     * `[ga-verdict] callback` 那一段的出现与否判，不经过 `selfReportedOf()`（那一份
     * 才是「认下没认下」的判据，两者打架时读者要看得见）。 */
    out.probe?.({
      /* 「这一格是不是骨架」也是**原始**读数（ISSUE #6510）：收工口靠它决定「落终态之后要不要
       * 再读一眼」。答了 `data`、没有 `content` 就是骨架 —— 两种成因（已过清理期 / 判定格
       * 还没写到）都算，下一动作由这一读之后再分。 */
      ok: picked.ok,
      hit: picked.read.hit,
      lines: picked.lines,
      shape: picked.shape,
      stageId: picked.stageId,
      stageName: picked.read.stageName,
    });
    if (picked.read.pr !== "" && picked.read.sha !== "") {
      /* `identity` 只装两枚身份读数（契约与 `identityOfCallbackLog` 的老出口逐字对齐）：
       * 正文另开一格 `text`，别混进那个对象 —— 否则每个既有调用方都凭空多一个字段。 */
      return {
        identity: { pr: picked.read.pr, sha: picked.read.sha },
        mark: IDENTITY_READ,
        text: picked.read.text,
      };
    }
    /* 走到了这一步但没认出来 —— 三种成因的下一步完全不同（ISSUE #6476），所以按**这一格
     * 的原始回执**分开念，而不是笼统给一句「没认出来」：
     *   · 平台根本没答（`cnbJson` 回 `null` 而不抛）⇒ 再问一次原始回执，把「读权 403」
     *     从「读不成」里分出来；
     *   · 答了但是没有 `content`（**只回了骨架**）⇒ 换一条**不读日志正文**的通道，
     *     见下面的 `byId`（ISSUE #6550）；
     *   · 答了、有正文、只是没有那一行 ⇒ 换通路（回填 `GA_CALLBACK_SHA`）。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (picked.res === null || picked.res === undefined) {
      return miss(refusedReading(exec, slug, sn) ? IDENTITY_DENIED : IDENTITY_BROKEN);
    }
    if (!picked.ok) {
      /* ⚠️ ISSUE #6550：这一形（**应答有、正文没有**）此前直接落 `(no-content)`，而它是
       * 「证据挂在日志正文上」这件事的全部代价 —— CI 里与开发机同一枚令牌、同一版 CLI，
       * CI 拿到骨架、本机拿到 89 行（PR #6521 · `cnb-8gu-1k9idtpaq`），于是每次抖动都被
       * 折成「没判过」并拦合。所以骨架之后**再问一次**：这次走那份记录上的原值
       * （`get-build-logs --sn`，同一片权限域、不读正文）—— 它答得出「这笔绑的 sha」，
       * 那正是身份的一半；PR 号再从标题 / 事件链接里认（{@link prOfBuild}）。
       * 两条都空才落 `(no-content)`：**补证据链，不放宽判据**（退码仍是 2）。 */
      const fromRecord = identityFromBuildRecord(exec, slug, sn);
      if (fromRecord.identity.sha !== "") {
        return { identity: fromRecord.identity, mark: IDENTITY_READ, text: "" };
      }
      return miss(IDENTITY_NO_CONTENT, picked.read.text);
    }
    /* 有正文却没认出那一行 ⇒ 把正文一起带出去（ISSUE #6487）：现场（PR #6484 ·
     * `cnb-9j5-1k9ga3dpm`）那一格读到的 89 行里自报行形状完全正确，而话术念的是
     * 「里面没有这一行」—— 读者被指去查一个没有病因的方向。 */
    return miss(IDENTITY_NO_LINE, picked.read.text);
  } catch (error) {
    /* 读日志这一环坏掉不构成结论：退回原来的三层判据 —— 但要**说清是哪种坏**
     * （ISSUE #6476）：执行者自己没起来与平台答了个读不成，下一步不同。 */
    return miss(executorAbsent(error) ? IDENTITY_NO_INPUT : IDENTITY_BROKEN);
  }
}

/**
 * 一份 `get-build-stage` 应答里 `data` 的那几个键（只念键名、不念内容；`data` 不是对象时
 * 回 `(no-data)`）。ISSUE #6506 现场复核用：它把「平台答了、只是这一格没有正文」与
 * 「`data` 的形状根本是另一套」分开 —— 两者下一步完全不同。
 *
 * @param {unknown} json 应答体
 * @returns {string} `data` 的键名（逗号分隔）或 `(no-data)`
 */
function dataKeysOf(json) {
  const data = field(json, "data");
  return isRecord(data) ? Object.keys(data).join(",") : "(no-data)";
}

/**
 * 那一笔回调 build 自己的**状态与进度**（ISSUE #6506）。
 *
 * 治的是「回读格盯着一笔再也不会动的回调 build 走满 70m 预算」：现场（PR #6499 ·
 * 回调 `cnb-kfc-1k9i2k1qh`）`Pending` 12 次之后转 `State=Failed`，回读格每一眼念的
 * 都是「排队/启动中」—— 而那一笔再等也不会写新日志。
 *
 * ⚠️ **`updateTime` 不在应答里**（#6506 现场复核）：`get-build-status` 的
 * `pipelinesStatus[]` 只有 `id` / `name` / `status` / `duration` / `stages` / `labels` /
 * `ip`，没有任何时间戳字段。第一版按 `updateTime` 判「没在动」，本机与线上都恒读不到
 * ⇒ 签名恒空 ⇒ 判据一次都不会触发。现在的签名只用**平台真的答得出来**的那几枚：
 *   · `status`（流水线级）：`pending` → `running` → 终态；
 *   · 逐格 `id=status` 串：从「一格都没起」到「哪一格在跑 / 哪一格挂了」每一次都在变。
 * 两者一起，就是这一笔「走到哪一步了」的全部读数。
 *
 * `running` 是「这一笔正在写日志」的正面证据（流水线级或任一格是 `running` / `start`）；
 * 它只用来**别在它还在推进时重送** —— 慢不等于坏。
 *
 * @param {((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 回调 build 的构建号
 * @returns {{running: boolean, stageCn: string, stateCn: string, updateTime: string}}
 *   `running` ⇒ 这一笔正在跑；`stateCn` 是流水线级状态；`stageCn` 是逐格状态串
 *   （`prepare=success stage-0=error …`）；`updateTime` 该应答**没有**这个字段，
 *   留着只为兼容既有调用面的形状，恒空串。读不到时四枚全空 —— 调用方据此**不计数**
 *   （「没读到」不许被当成「没在动」，那会把它变成一条自己重跑自己的放大器）。
 */
export function callbackBuildClockOf(exec, slug, sn, { skipProbe = false } = {}) {
  /** @type {{running: boolean, stageCn: string, stateCn: string, updateTime: string}} */ const none =
    { running: false, stageCn: "", stateCn: "", updateTime: "" };
  if (skipProbe || typeof exec !== "function" || !slug || !sn) {
    return none;
  }
  try {
    const res = cnbJson(exec, ["build", "get-build-status", "--repo", slug, "--sn", sn, "-v"]);
    const data = field(res?.json, "data");
    const pipelines = field(data, "pipelinesStatus");
    /* 取第一条流水线的读数（回调 build 只有一条；多笔时取顶端那一笔，与
     * `callbackStageId()` 遍历 `pipelinesStatus` 的口径一致）。 */
    const top = isRecord(pipelines) ? Object.values(pipelines).at(0) : undefined;
    const stateCn = String(field(top, "status") ?? field(data, "status") ?? "").trim();
    const stages = field(top, "stages");
    const stageCn = Array.isArray(stages)
      ? stages
          .map((it) => `${String(field(it, "id") ?? "")}=${String(field(it, "status") ?? "")}`)
          .join(" ")
      : "";
    return {
      /* 一级在跑，或任一格在跑 / 刚起（`start`）都算 —— 这一笔还在写日志。 */
      running: RUNNING_RE.test(stateCn) || /(?:^|=)(?:running|start)$/im.test(stageCn),
      stageCn,
      stateCn,
      /* 该应答没有这个字段（见上），留着只为形状兼容。 */
      updateTime: "",
    };
  } catch {
    /* 读不到不构成结论：四枚空串 ⇒ 调用方不计数（与 `ownerDenied` 那条安全边际同源）。 */
    return none;
  }
}

/**
 * 自报身份那条路的**老出口**：认出来了给 `{pr, sha}`，认不出给两枚空串（ISSUE #6452）。
 *
 * 与 {@link identityReadingOfCallbackLog} 是同一份实现的两个调用点（§12.18）：那一份
 * 多交一枚「这条路走到哪一步」的读数（ISSUE #6476），这一份给不需要那枚读数的调用方。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 回调 build 的构建号
 * @returns {{pr: string, sha: string}} 自报的 PR 号与绑定 sha（认不出时为空串）
 */
export function identityOfCallbackLog(exec, slug, sn) {
  const { identity } = identityReadingOfCallbackLog(exec, slug, sn);
  return { pr: identity.pr, sha: identity.sha };
}

/**
 * 归属表的一项：那笔回调 build 自报 / 被平台记录下来的身份读数。
 *
 * `selfReported` 回答的是**这枚 sha 从哪来**（ISSUE #6473）：
 *   · `false` —— 归属链（`get-build-logs` 一族）读回来的，与本跑预合并 sha 同源，
 *     可以拿它做等号；
 *   · `true` —— 回调 build **自己的日志**里那句 `callback sha=… pr=…`（ISSUE #6452），
 *     那枚 sha 是合并态合成提交，与本跑预合并 sha 天然不同源 ⇒ 等号必然不等，
 *     所以它只在「自报了本跑的 PR 号」时用来认亲，不用来判「别人的」。
 *
 * @typedef {{sha: string, title: string, eventUrl: string, pr: string, selfReported: boolean}} Owner
 */

/**
 * 这条回调算不算**本跑自己的结论**（ISSUE #6240）。/**
 * 这条回调算不算**本跑自己的结论**（ISSUE #6240）。
 *
 * 此前只按 context 前缀 `cnb/api_trigger_ga_verdict` 挑，再「后写覆盖前写」取最新 ——
 * 而那条 context 集合是**按 sha 分会话**的：本 PR 的预合并 sha 集合里若躺着一笔更早
 * 的回调（#6237 现场：`sha=3a9b4242`、`conclusion=failure`），它就会在「本跑的回调还
 * 没到」那段窗口里被当成「本 PR 的判决」读成红。（`pull_request` build 被
 * `cancel-in-progress` 换代之后，本跑自己那笔回调会挂到一笔永远等不到 PR 事件的旧
 * sha 上，于是那个窗口可以很长。）
 *
 * 归属判据（ISSUE #6442 改口径）**不是「sha 相等」**：回调 build 自己绑的 sha 是
 * **合并态**那个合成提交（现场 `sha=6bdbab32`，`commitTitle` 是 "Merged <head> into
 * <base>"），而本跑的占位预合并 sha 是另一个值（`39f8699b`）—— 拿它们做等号，本跑
 * 那一笔**必然**被判成「别人的」，回读格于是永远读不出「这笔就是本跑的」。
 *
 * 现在的判据分三层，只认**回调 build 自报**的字段（都不含推测）：
 *
 *   1. 自报 PR 号（`title` 里的 `(#<PR号>)`、`eventUrl` 里的 PR 路径）：带号且**不是**
 *      本跑 ⇒ 别人的。带号且是本跑**不再直接入账**（ISSUE #6472：号只证明「它属于这张
 *      PR」，不证明「它是这一跑的」），交给下一层；
 *   2. 退回 sha：与本跑预合并 sha 或**本分支头 sha**（`headSha`）相同 ⇒ 入账；
 *      两者都读得到、都不是它 ⇒ 别人的。**回调自报的那枚 sha 不进这一层**
 *      （合并态合成提交与本跑 sha 天然不同源，拿来比等于把本跑恒判成别人的）；
 *   3. 什么都没读到 / 自报号是本 PR 而绑的 sha 比不出来 ⇒ 不作恶，照旧入账
 *      （证据缺席不替读者判）。
 *
 * 为什么不只是「比 PR 号」（#6240 第一版的顾虑仍成立）：`target_url` 指回调 build 的
 * 日志页、不指向 PR；能带 PR 号的是 `title` / `eventUrl`，而这两枚在「平台没给」
 * 时是空的 —— 所以它只是**主证据**，缺席时要退回 sha 那一层，而不是判成「别人的」。
 *
 * @param {{sha?: string, pr?: string, title?: string, eventUrl?: string, selfReported?: boolean}} owner 这条 status 对应的回调 build 归属读数
 *   （`selfReported: true` 表示 `sha` / `pr` 来自**回调自报**而不是归属链，见第二层那一段）
 * @param {{sha?: string, headSha?: string, pr?: string}} run 本跑读数：预合并 sha、本分支头 sha、本 PR 号
 * @returns {boolean} true ⇒ 与本跑无关，不入账
 */
export function belongsToOtherRun(owner, run) {
  /** @param {unknown} v 原值 @returns {string} 小写去空白后的 sha */
  const norm = (v) =>
    String(v ?? "")
      .trim()
      .toLowerCase();
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const pr = String(run?.pr ?? "").trim();
  /* 自报的 PR 号有三个来源，按可靠度排：`owner.pr`（已经折过一遍的那一位，含从回调
   * 日志里认出来的 `pr=`，ISSUE #6452）、`title` 尾巴的 `(#N)`、`eventUrl` 的 PR
   * 路径。三者任一认得出就算自报 —— 判据仍只有一个出处（`prOfBuild`），这里只是不把
   * 已经认出来的那一份再丢一次。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const claimed = String(owner?.pr ?? "").trim() || prOfBuild(owner);
  /* 第一层：回调 build 自报了 PR 号。它比 sha 可靠 —— sha 那一层天然不同源（见上）。
   *
   * **自报 PR 号只证明「它属于这张 PR」，不证明「它是这一跑的」**（ISSUE #6472 · 现场
   * PR #6466 · `cnb-6fk-1k9g1p35t`）：`pull_request` build 被 `cancel-in-progress` 换代
   * 之后，上一代 run 的回调挂在一笔永远等不到 PR 事件的旧 sha 上 —— 它自报的 PR 号
   * 就是本 PR，绑的 sha 却不是本跑的预合并 sha。于是「号对得上」不再等于「入账」：
   * 号**不是**本跑的 ⇒ 别人的；号是本跑的 ⇒ 还要过下一层（`sha` 不同源那一侧不比）。
   * 拿它们做等号的是第二层，这一层只回答「号是谁的」。 */
  if (pr !== "" && claimed !== "" && claimed !== pr) {
    return true;
  }
  /* 第二层：没自报 PR 号，才退回 sha 比对。`headSha` 是「本分支头」—— 合并态 sha
   * 对应 `Merged <head> into <base>` 里的 head，回调 build 绑的往往正是它。
   *
   * 但这一层只对**归属链读回来的** sha 成立：`readCallbackOwners()` 那三环是按构建号 /
   * 事件 / 本跑预合并 sha 查的，查出来的 sha 与 status 项是同一个来源，拿它比才有意义。
   * 而**回调自报的那个 sha**（`identityOfCallbackLog()` 从 build 日志里读的
   * `callback sha=…`）本来就是合并态合成提交 —— 它与本跑预合并 sha 天然不同源
   * （ISSUE #6442 的整段缘起），拿它做等号等于把**本跑自己那一笔恒定判成别人的**
   * （ISSUE #6473 现场：`绑 sha=(未标) · 本跑 sha=954cc50e`，于是本跑那笔 `state=error`
   * 的回调被挤进 `others`，日志念「认不出归属」而 `attributionLines` 同时念「(未标)」）。
   *
   * 所以自报 sha **不与本跑预合并 sha 做等号**。但它还有一端**同源**：`run.headSha`
   * （本分支头）—— 回调 build 绑的合并态 sha 正是 `Merged <head> into <base>` 里的那个
   * head 合成提交。于是这一层不比 `run.sha`，却**比 `run.headSha`**：两边都读得到、
   * 且对不上 ⇒ 它是本 PR 的**另一跑**（ISSUE #6485 现场：`pull_request` build 被
   * `cancel-in-progress` 换代，上一代 run 的回调挂在一笔旧 sha 上）。读不到 `headSha`
   * ⇒ 比不出来，照旧不作恶（入账）。`owner.selfReported` 就是那枚读数。
   *
   * ⚠️ 那条「对不上 ⇒ 别人的」只在**本跑的预合并 sha 也读到过**时成立（ISSUE #6485
   * 现场 · PR 上那一跑）：`pull_request` 事件里 `CNB_PULL_REQUEST_MERGE_SHA` 不进容器
   * （`.cnb.yml` 里那一行取到的就是空串），`run.sha` 与 `run.headSha` 于是都缺 ——
   * 而回调自报的 sha 是**合并态合成提交**，本来就不等于分支头。两端凑在一起，
   * `head !== ""` 那一半不成立，`theirs !== head` 却恒成立 ⇒ 本跑自己那笔回调被稳稳
   * 判成「别人的」，回读格念「是本 PR 的、但不是本跑的」并把结论锁在 `2`。
   * 所以先要求「本跑预合并 sha 读到过」：那才是「两笔不同的跑」能站住的前提，
   * 读不到就是**比不出来**（第三层的口径，不作恶）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const theirs = norm(owner?.sha);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  if (owner?.selfReported === true && theirs !== "") {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const head = norm(run?.headSha);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    return norm(run?.sha) !== "" && head !== "" && theirs !== head;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const mine = [norm(run?.sha), norm(run?.headSha)].filter((v) => v !== "");
  if (theirs === "" || mine.length === 0) {
    return false;
  }
  return !mine.includes(theirs);
}

/**
 * 归一化归属表的**一项**（ISSUE #6442）。
 *
 * 归属表此前是 `sn → sha` 一张 map，判据只看 sha 那一枚；而 sha 在本跑上**必然
 * 不同源**（回调 build 绑的是合并态合成提交），于是本跑那一笔永远被判成别人的。
 * 现在表里能放整条记录（`{sha, title, eventUrl}`），判据才拿得到「这笔自报了哪张
 * PR」这条正向证据。老的 `sn → "sha"` 形态逐字兼容（折成只有 sha 一项）。
 *
 * 这一份读数**来自归属链**（平台构建列表 / 定向查），所以 `sha` 与本跑同源、可以拿它
 * 做等号 —— `selfReported` 恒 `false`，与回调日志那一份（`selfReported: true`）
 * 区分开（ISSUE #6473）。
 *
 * @param {unknown} value 表里那一项：字符串（老形态）或记录
 * @returns {Owner} 归一化后的归属读数
 */
export function ownerOf(value) {
  if (typeof value === "string") {
    return { sha: value, title: "", eventUrl: "", pr: "", selfReported: false };
  }
  const title = String(field(value, "title") ?? "").trim();
  const owner = {
    /* 记录的 `sha` 字段缺席时回落标题里派发侧写进去的那枚（ISSUE #6550）—— 与
     * `identityFromBuildRecord` 同一条认法：同一份应答在环 1 与记录读法里只能有
     * 一个结论（#6563 收成一处口径）。 */
    sha: String(field(value, "sha") ?? "").trim() || shaFromTitle(title),
    title,
    eventUrl: String(field(value, "eventUrl") ?? "").trim(),
  };
  return { ...owner, pr: prOfBuild(owner), selfReported: false };
}
