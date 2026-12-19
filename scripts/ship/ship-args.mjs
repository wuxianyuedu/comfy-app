#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * ship-args.mjs —— `pnpm ship` 的**命令行形状**：旗标怎么读、号像不像号（规范 §13.6，ISSUE #2491）。
 *
 * 为什么单独一份：`ship-core.mjs` 在加 `--as-merged` 之前已经 877 行，加上这枚旗标的两种写法
 * 与它的口径说明就是 **907 行** —— 撞上 `check-infra-file-size.cjs` 那道 900 硬闸（无基线、
 * 无 `--update`，出口只有「拆」，见 #2189 同一条纪律）。拆的位置不是随便挑的一段：
 * **这一层跟着「命令行长什么样」动**（新加一枚旗标、多认一种写法、把不合法的输入当场点名），
 * 而留在 `ship-core.mjs` 的那些跟着**外部执行者的读数形状**动（平台 build / PR / git 输出 → 三态）。
 * 两者变化方向不同，混在一起时的老毛病是 #2189 现场量过的：加一段就顶一次闸。
 *
 * 三条口径随这段代码一起搬过来，一字未改：
 *   1. **未知旗标不静默忽略** —— 拼错的旗标会被读成「没要那个动作」，而这里最贵的误读是
 *      「以为会合、其实没合」或反之；所以只有 `unknown` 这个出口，由 `ship.mjs` 决定怎么报。
 *   2. **「像不像号」只在这一处判**（`parseIssueNumberToken`）—— 各写一份正则的漂移形态是
 *      「一种写法能关、另一种不能，而两边都不报错」；PR 号与 issue 号共用编号空间，所以
 *      `--close-issue` 与 `--as-merged` 共用同一个下限（2 位）。
 *   3. **同一枚旗标的两种写法（空格 / 等号）走同一支** —— 分两支的漂移形态是
 *      「空格写法能用、等号写法被当成未知旗标」。
 *
 * @module scripts/ship-args — `pnpm ship` 的旗标解析层（纯函数，不摸世界）
 */
import { SHIP_MODES } from "./ship-mode.mjs";
import { CODE, codeTag, PHASES } from "./ship-core.mjs";

/**
 * 平台构建号的形状（`cnb-<短码>-<轮次>`，实测 `cnb-68q-1k5sc5kgq`）。
 *
 * `--stage-log` 靠它分「第一段是构建号还是格名」：构建号总是以 `cnb-` 打头并带第二个
 * 连字符，而格名是中文/英文短语（`受影响用例`、`API 文档生成与自检`）或格 id（`stage-27`）。
 * 认不出形状就**整串当格名** ⇒ 走「按 HEAD 归属」那一路，最坏落点是「没找到 pull_request
 * 构建」那句明说的 2，而不是悄悄把构建号读成格名。
 */
const BUILD_SN_SHAPE = /^cnb-[a-z0-9]{2,}-[a-z0-9]{4,}$/i;

/**
 * `--mode` 的值收口：词表外 / 缺值 / 重复都进 `modeBad`，一次也不静默收下。
 *
 * 为什么不静默：拼错的模式会被读成「没要那个动作」（与未知旗标同一族最贵的误读 ——
 * 「以为会全托管跑完，其实什么都没授权」），所以哪怕值看起来眼熟也当场点名。
 * 词表是唯一出处（`ship-mode.mjs` 的 `SHIP_MODES`），这里不抄第二份。
 *
 * @param {{mode: string | null, modeBad: string[]}} out 累积中的解析结果
 * @param {string} tok 命令行上紧跟的值（可能为空串）
 * @returns {void}
 */
function setModeValue(out, tok) {
  if (tok === "") {
    out.modeBad.push(`(缺模式：可选 ${SHIP_MODES.join(" / ")})`);
    return;
  }
  if (!SHIP_MODES.includes(tok)) {
    out.modeBad.push(`词表外：${tok}（可选：${SHIP_MODES.join(" / ")}）`);
    return;
  }
  if (out.mode !== null) {
    out.modeBad.push(`重复的 --mode（前一个 ${out.mode}）`);
    return;
  }
  out.mode = tok;
}

/**
 * 一个命令行 token 是不是合法的 issue 号（`2179` 或 `#2179`）。不是就回 `null`。
 *
 * 「像不像号」只在这一处判：`--close-issue 2179` 与 `--close-issue=2179,2186` 两种写法共用它 ——
 * 各写一份正则的漂移形态是「一种写法能关、另一种不能，而两边都不报错」。
 * 两位是刻意下限：`--close-issue 1` 那种一眼就是打错的输入应当被点名，而不是被当成
 * 「存在一张一号单子」（个位数在本仓是早期真 issue，猜错的代价比多问一句高）。
 *
 * @param {string} token 命令行上的一个 token
 * @returns {number | null}
 */
export function parseIssueNumberToken(token) {
  /* `token` 来自命令行与 TAPD 链接尾段 —— **外部输入**，`string` 只是它的常规形态；
   * 兜底留给真给不出来的时候（与 `run-tests.mjs` 那边的 junit 产物同口径）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const bare = String(token ?? "").replace(/^#/, "");
  return /^\d{2,}$/.test(bare) ? Number(bare) : null;
}

/**
 * 解析命令行。未知旗标**不静默忽略** —— 拼错的旗标会被读成「没要那个动作」，
 * 而这里最贵的误读是「以为会合、其实没合」或反之。
 *
 * **`--close-issue` 的两种写法**（ISSUE #2199）：
 *   · 裸旗标 = 从本轮落地那一行的标题本体取号（#2070 那批的口径，一字未改）；
 *   · `--close-issue 2179` / `--close-issue #2179` / `--close-issue=2179,2186` = 人点名。
 *     紧跟的 token 只要不像号就停手并把它记进 `closeIssueBad` —— 既不许当未知旗标静默收下
 *     （那会被读成「没要那个动作」），也不许往后吃掉本该属于别的旗标的参数。
 *
 * **`--as-merged <PR号>`**（ISSUE #2491）：只给「只补关」那一路**供证明**，自己不做任何动作。
 * 它存在的原因是那一路原本只会反查「PR 标题里点名的 `(#号)`」，而**每日档自动立案的单子
 * 从不出现在任何 PR 标题里**（提单人是 `ci-daily`，标题是「构建 sn · 事件 · 时刻 · 红在哪一格」）——
 * 于是修法来自另一张人立的单时，那张自动单**结构上**拿不到落地证明，只能人工绕过关单。
 * 人点名这条 PR 之后，脚本仍去平台**回读那条 PR 的 `is_merged` 原值**才关 ⇒ 结论来自执行者，
 * 不来自人的断言（红线 ③：不另立判定）。号共用一套编号空间，所以复用 `parseIssueNumberToken`。
 *
 * **`--comment <号>` + `--body-file <文件>`**（ISSUE #2719）：往单子上写一条**不属于**任何状态
 * 动作的评论（回执、读数、定性说明）。正文只从文件读 —— argv 内联那一族在真机上被反引号
 * 挖过洞（`--message` 的事故同源，§13.6），所以这里不给 `-m` 那种写法。
 * `--body-file` 只服务这一条动作：`--new-issue` 的正文旗标仍叫 `--issue-body-file`（对象不同：
 * 那是单子本体，这是评论正文），两枚都不许单独出现。
 *
 * **`--pr-body-file <文件>`**：建 PR / 复用已有 PR 时**注入人写的正文**。它与
 * `--body-file`（评论）与 `--issue-body-file`（单子本体）是三个对象：这一枚写的是
 * **PR 的正文**。口径见 `ship-pull-body.mjs` 的 `buildPullBody`：给了就更新整篇
 * （人写的正文 + 自动事实段），不给就一个字节都不动 —— 不做的理由是「漂移」：
 * 「只更新自动段」会让同一份正文里的一半来自这一跑、另一半来自上一跑，读的人
 * 分不出哪句是现在的。正文只从文件读（argv 内联那一族被反引号挖过洞，§13.6）。
 *
 * **`--issue-title <文本>`**（ISSUE #6759）：`--edit-issue` 的标题口子。此前改标题只能手敲
 * `cnb issues update-issue --title`，而「只想改标题」还得先把正文从平台抓下来存成文件再交回去，
 * 门槛高到没人愿意走。口径与 `--priority` / `--issue-body-file` 统一成一句：
 * **写你给了的那几个字段，回读你写了的那几个** —— 给了就与正文在同一次 `update-issue` 里写下去，
 * `get-issue` 回读后逐字比对；没给就一个字节都不动（空标题是破坏，不是编辑，`""` 当场停）。
 * 标题走 argv（与 `--new-issue` 的位置参数同源：标题是短判断；正文是长文，必须从文件进）。
 *
 * **`--stage-log [<sn>] <格名|格 id>`**（ISSUE #2455）：只读取「某一格念了什么」，绿跑也能用。
 * 它后面跟的是**自由文本**（格名里有空格），所以把紧跟的非旗标 token 全收进来再拼 ——
 * 只取一个 token 的话，未加引号的 `API 文档生成与自检` 会被切成两截，反查必然落空，
 * 而落空给出的那句「这一跑没有这一格」会把人引去怀疑单子，不是怀疑命令行。
 * 首段像构建号形状（`BUILD_SN_SHAPE`）才当构建号收下，否则整串都是格名（走按 HEAD 归属）。
 *
 * **`--add <路径>`**（ISSUE #3826）：每次只收**一个**路径。多值写法（`--add a b c`）里
 * 跟在后面的路径此前会落进未知旗标分支，那句 `unknown flag(s)` 会让人先去怀疑文件名；
 * 现在它们进 `addMultiBad`，由 `flagConflicts` 给出指向真实原因的提示（逐个重复
 * `--add`，或先自行 `git add`）——「写法错」与「旗标拼错」不再共用同一句报错。
 *
 * **`--no-preflight-d0`**（ISSUE #3200）：关掉阶段 0 的 D0 预跑（默认开：提交之前把钩子
 * D0 组那批只读形态判据先跑一遍，所有红一次报齐，省「阶段 0 红一次、提交钩子再红一次」
 * 的往返）。它存在是因为预跑是**双付**（阶段 0 付一遍、提交钩子还会再付一遍）——
 * 不愿付的人显式关掉；提交那一刻的结论不受这枚旗标影响（钩子照判）。
 * 没有对应的肯定旗标：默认就是开的。
 *
 * **`--no-commit`**（ISSUE #3619 / #3676）：「这一笔我自己已经提交（甚至已推送）过 ⇒
 * 跳过提交段、不看工作树」—— **说出来的判定**，不由脚本去猜树上哪些脏文件是谁的
 * （并行检出的工作区里，别人的脏文件与我的在 porcelain 里长得一样，没有可靠判据）。
 * 典型场景：改动已全部在 HEAD、只差 push / 等 CI / 合并的那几跳（含 `--mode auto`
 * 的纯合并一跳）。
 *
 * 它有三种用法，差别只在**那几枚旗标还开不开口**（ISSUE #5489 —— 此前只认最窄的一种，
 * 于是「提交段跳过，但提交信息还想给 PR 标题兜个底」这件事没有形状，只能退回手敲
 * `git commit`）：三态由 `noCommitModes` 判，别在调用点再判第二遍。
 *   · 裸 `--no-commit`：HEAD 原样进推送段，提交段才有的旗标一律退 2（没有对象）；
 *   · `+ --add`：**核对面** —— 逐条问 `git status`「这些路径是不是已经全在 HEAD 里」，
 *     不在 HEAD 的当场点名退 2（那条路是「我说提交过了 / 而它其实没进」，把它当
 *     「跳过提交段」放过去，推上去的分支就会少这一笔，白跑一轮 CI）；
 *   · `+ --message` / `--message-file`：**PR 标题 / 正文的兜底**（标题仍取自分支相对
 *     基线的提交说明，它只在取不到时垫底，见 `pickTitle` 的 `explicit`），念一行
 *     「提交段已跳过 ⇒ 这枚不用于提交」；
 *   · `--allow-staged` 在跳过那一跳恒退 2（暂存面根本不看，没有可放行的对象）。
 *
 * **`--status [<PR号|分支名>]`**（ISSUE #3811）：只读状态查询口。目标可选：缺省 =
 * 当前分支（在主干上时回落「上一次跑的 PR」，来源念出来）；`#3804` / `3804` = PR 号；
 * 其余 = 分支名。重复给值进 `statusBad`，一次也不静默收下（与 `--gh-logs` 同档）。
 *
 * **`--result[=json]`**（ISSUE #3923）：只读本机落盘的「状态 + 事件」
 * （`.git/ship-result.json`）。后台跑 ship 时轮询它取「走到哪了 / 结论」，
 * **不 grep 运行日志**；`--result=json` 出原始 JSON。数据源与形状只有一份出处：
 * `ship-result.mjs` 文件头。
 *
 * **`--fetch-issue <号>`**（ISSUE #3965）：把一张 issue 的正文 / 评论 / 图片
 * 一次取到本机固定目录 `.workbuddy/issues/<号>/`（gitignored，重跑即更新）；
 * 图片走 `issues get-imgs` 官方通道，不再手拼 URL 撞 404。只读平台、与显式动作互斥。
 *
 * @param {string[]} argv 参数（不含 node 与脚本名）
 * @returns {{message:string|null,messageFile:string|null,title:string|null,branch:string|null,adds:string[],addMultiBad:string[],merge:boolean,noCommit:boolean,closeIssue:boolean,closeIssueNumbers:number[],closeIssueBad:string[],asMerged:number|null,asMergedBad:string[],cleanBranch:boolean,reap:boolean,allowStaged:boolean,dryRun:boolean,preflightD0:boolean,wait:boolean,whoami:boolean,claim:number|null,claimBad:string[],release:number|null,releaseBad:string[],claims:boolean,misclaim:boolean,branches:boolean,status:boolean,statusRef:string|null,statusBad:string[],result:boolean,resultJson:boolean,fetchIssue:number|null,fetchIssueBad:string[],screenshotReply:number|null,screenshotReplyBad:string[],screenshotFile:string|null,findIssues:string|null,findIssuesBad:string[],findState:string|null,findStateBad:string[],findLabel:string|null,newIssue:string|null,newIssueBad:string[],issueBodyFile:string|null,issueTitle:string|null,comment:number|null,commentBad:string[],editIssue:number|null,editIssueBad:string[],bodyFile:string|null,prBodyFile:string|null,priority:string|null,diagnose:boolean,diagnoseSn:string|null,stageLog:boolean,stageLogSn:string|null,stageLogRef:string|null,stageLogBad:string[],ghLogs:boolean,ghLogsRef:string|null,ghLogsBad:string[],ghPrs:boolean,ghPrsRef:string|null,ghPrsBad:string[],rerunCi:boolean,only:string|null,mode:string|null,modeBad:string[],unknown:string[]}} 解析结果
 */
export function parseArgs(argv) {
  /** @type {{message:string|null,messageFile:string|null,title:string|null,branch:string|null,adds:string[],addMultiBad:string[],merge:boolean,noCommit:boolean,closeIssue:boolean,closeIssueNumbers:number[],closeIssueBad:string[],asMerged:number|null,asMergedBad:string[],cleanBranch:boolean,reap:boolean,allowStaged:boolean,dryRun:boolean,preflightD0:boolean,wait:boolean,whoami:boolean,claim:number|null,claimBad:string[],release:number|null,releaseBad:string[],claims:boolean,misclaim:boolean,branches:boolean,status:boolean,statusRef:string|null,statusBad:string[],result:boolean,resultJson:boolean,fetchIssue:number|null,fetchIssueBad:string[],screenshotReply:number|null,screenshotReplyBad:string[],screenshotFile:string|null,findIssues:string|null,findIssuesBad:string[],findState:string|null,findStateBad:string[],findLabel:string|null,newIssue:string|null,newIssueBad:string[],issueBodyFile:string|null,issueTitle:string|null,comment:number|null,commentBad:string[],editIssue:number|null,editIssueBad:string[],bodyFile:string|null,prBodyFile:string|null,priority:string|null,diagnose:boolean,diagnoseSn:string|null,stageLog:boolean,stageLogSn:string|null,stageLogRef:string|null,stageLogBad:string[],ghLogs:boolean,ghLogsRef:string|null,ghLogsBad:string[],ghPrs:boolean,ghPrsRef:string|null,ghPrsBad:string[],rerunCi:boolean,only:string|null,mode:string|null,modeBad:string[],unknown:string[]}} 解析结果 */
  const out = {
    message: null,
    messageFile: null,
    title: null,
    branch: null,
    adds: [],
    addMultiBad: [],
    merge: false,
    noCommit: false,
    closeIssue: false,
    closeIssueNumbers: [],
    closeIssueBad: [],
    asMerged: null,
    asMergedBad: [],
    cleanBranch: false,
    reap: false,
    allowStaged: false,
    dryRun: false,
    preflightD0: true,
    wait: true,
    whoami: false,
    claim: null,
    claimBad: [],
    release: null,
    releaseBad: [],
    claims: false,
    misclaim: false,
    branches: false,
    status: false,
    statusRef: null,
    statusBad: [],
    result: false,
    resultJson: false,
    fetchIssue: null,
    fetchIssueBad: [],
    screenshotReply: null,
    screenshotReplyBad: [],
    screenshotFile: null,
    findIssues: null,
    findIssuesBad: [],
    findState: null,
    findStateBad: [],
    findLabel: null,
    newIssue: null,
    newIssueBad: [],
    issueBodyFile: null,
    issueTitle: null,
    comment: null,
    commentBad: [],
    editIssue: null,
    editIssueBad: [],
    bodyFile: null,
    prBodyFile: null,
    priority: null,
    diagnose: false,
    diagnoseSn: null,
    stageLog: false,
    stageLogSn: null,
    stageLogRef: null,
    stageLogBad: [],
    ghLogs: false,
    ghLogsRef: null,
    ghLogsBad: [],
    ghPrs: false,
    ghPrsRef: null,
    ghPrsBad: [],
    rerunCi: false,
    only: null,
    mode: null,
    modeBad: [],
    unknown: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--merge") {
      out.merge = true;
    } else if (a === "--whoami") {
      out.whoami = true;
    } else if (a === "--claims") {
      out.claims = true;
    } else if (a === "--misclaim") {
      out.misclaim = true;
    } else if (a === "--branches") {
      out.branches = true;
    } else if (a === "--status" || a.startsWith("--status=")) {
      /* 与 `--gh-logs` 同一档：只读、一次只做一件，值可选（缺省 = 当前分支，在主干上
       * 回落「上一次跑的 PR」，来源由执行层念出来）。目标收**一个** token —— 分支名
       * 与号都不带空格，不需要 `--stage-log` 那种自由文本；两种写法（空格 / 等号）
       * 共用这一支。重复给值进 statusBad，一次也不静默收下。 */
      out.status = true;
      let tok = "";
      if (a.startsWith("--status=")) {
        tok = a.slice("--status=".length);
      } else if (i + 1 < argv.length) {
        const next = String(argv[i + 1] ?? "");
        if (next.startsWith("-") === false) {
          tok = next;
          i += 1;
        }
      }
      if (tok.trim() === "") {
        /* 缺省目标（当前分支 / 上一次跑）是合法形态，不算缺值 —— 交执行层解析。 */
      } else if (out.statusRef === null) {
        out.statusRef = tok.trim();
      } else {
        out.statusBad.push(`重复的 --status（前一个 ${out.statusRef}）`);
      }
    } else if (a === "--result" || a.startsWith("--result=")) {
      /* 只读本机落盘的「状态 + 事件」（ISSUE #3923）。值只有 `json` 一种：
       * `--result=json` 出原始 JSON。其它值不静默收下 —— 进 unknown 由
       * flagConflicts 点名（拼错的旗标会被读成「没要那个动作」）。 */
      out.result = true;
      const tok = a.startsWith("--result=") ? a.slice("--result=".length) : "";
      if (tok === "json") {
        out.resultJson = true;
      } else if (tok !== "") {
        out.unknown.push(a);
      }
    } else if (a === "--fetch-issue" || a.startsWith("--fetch-issue=")) {
      /* 只读取一张 issue 的正文 / 评论 / 图片到本机固定目录（ISSUE #3965）。
       * 收的是 issue 号（2 位以上数字，与 --claim 同一条「像不像号」判据）；
       * 两种写法共用这一支，重复给值进 fetchIssueBad，一次也不静默收下。 */
      const tok =
        a === "--fetch-issue"
          ? i + 1 < argv.length && !String(argv[i + 1]).startsWith("-")
            ? String(argv[++i] ?? "")
            : ""
          : a.slice("--fetch-issue=".length);
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        out.fetchIssueBad.push(tok || "(缺号)");
      } else if (out.fetchIssue === null) {
        out.fetchIssue = n;
      } else {
        out.fetchIssueBad.push(`重复的 --fetch-issue（前一个 #${out.fetchIssue}）`);
      }
    }
    /* `--diagnose` 的构建号是**可选**的：不给就按 HEAD 的 sha 归属（红灯现场最常用的
     * 那一形）。所以下一个 token 只在不像旗标时才当构建号收下。 */
    else if (a === "--diagnose") {
      out.diagnose = true;
      const tok =
        i + 1 < argv.length && !String(argv[i + 1]).startsWith("-") ? String(argv[++i] ?? "") : "";
      if (tok !== "") {
        out.diagnoseSn = tok;
      }
    } else if (a === "--screenshot-reply" || a.startsWith("--screenshot-reply=")) {
      const tok = a.startsWith("--screenshot-reply=")
        ? a.slice("--screenshot-reply=".length)
        : String(argv[++i] ?? "");
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        out.screenshotReplyBad.push(tok || "(缺号)");
      } else if (out.screenshotReply === null) {
        out.screenshotReply = n;
      } else {
        out.screenshotReplyBad.push(`重复的 --screenshot-reply（前一张 #${out.screenshotReply}）`);
      }
    } else if (a === "--file") {
      out.screenshotFile = argv[++i] ?? "";
    } else if (a === "--find-issues" || a.startsWith("--find-issues=")) {
      /* 关键词是自由文本（可以带空格），与 `--stage-log` 同一收法；`--state` / `--label`
       * 是它的输入旗标，遇到就以旗标为界停止收词，不被吃掉。 */
      const toks = a.startsWith("--find-issues=") ? [a.slice("--find-issues=".length)] : [];
      while (i + 1 < argv.length && !String(argv[i + 1]).startsWith("-")) {
        toks.push(String(argv[++i] ?? ""));
      }
      const word = toks.join(" ").trim();
      if (word === "") {
        out.findIssuesBad.push("(缺关键词)");
      } else if (out.findIssues === null) {
        out.findIssues = word;
      } else {
        out.findIssuesBad.push(`重复的 --find-issues（前一个「${out.findIssues}」）`);
      }
    } else if (a === "--state" || a.startsWith("--state=")) {
      const tok = a.startsWith("--state=") ? a.slice("--state=".length) : String(argv[++i] ?? "");
      if (["open", "closed", "all"].includes(tok) === false) {
        out.findStateBad.push(`词表外：${tok || "(缺值)"}（可选 open / closed / all）`);
      } else {
        out.findState = tok;
      }
    } else if (a === "--label" || a.startsWith("--label=")) {
      const tok = a.startsWith("--label=") ? a.slice("--label=".length) : String(argv[++i] ?? "");
      out.findLabel = tok;
    } else if (a === "--new-issue") {
      const tok =
        i + 1 < argv.length && !String(argv[i + 1]).startsWith("-") ? String(argv[++i] ?? "") : "";
      if (tok.trim() === "") {
        out.newIssueBad.push("(缺标题)");
      } else {
        out.newIssue = tok;
      }
    } else if (a === "--issue-body-file") {
      out.issueBodyFile = argv[++i] ?? "";
    } else if (a === "--issue-title") {
      out.issueTitle = argv[++i] ?? "";
    } else if (a === "--priority") {
      out.priority = argv[++i] ?? "";
    } else if (a.startsWith("--diagnose=")) {
      out.diagnose = true;
      const tok = a.slice("--diagnose=".length);
      if (tok !== "") {
        out.diagnoseSn = tok;
      }
    } else if (a === "--stage-log" || a.startsWith("--stage-log=")) {
      /* 紧跟的是**自由文本**（格名里有空格：`API 文档生成与自检`），所以把非旗标的 token
       * 全收进来再拼 —— 只取一个的话，未加引号的格名会被切成两截，反查必然落空，而落空
       * 那句「这一跑没有这一格」会把人引去怀疑单子，不是怀疑命令行。
       * 首段像构建号形状才当构建号（见 `BUILD_SN_SHAPE`）；否则整串都是格名 ⇒ 走按 HEAD 归属。 */
      out.stageLog = true;
      const toks = a.startsWith("--stage-log=") ? [a.slice("--stage-log=".length)] : [];
      while (i + 1 < argv.length && !String(argv[i + 1]).startsWith("-")) {
        toks.push(String(argv[++i] ?? ""));
      }
      if (toks.length > 0 && BUILD_SN_SHAPE.test(toks[0] ?? "")) {
        out.stageLogSn = toks[0] ?? null;
        toks.shift();
      }
      const ref = toks.join(" ").trim();
      if (ref === "") {
        out.stageLogBad.push("(缺点名哪一格)");
      } else {
        out.stageLogRef = ref;
      }
    } else if (a === "--gh-logs" || a.startsWith("--gh-logs=")) {
      /* 与 `--diagnose` 同一档：只读、一次只做一件。目标只收**一个** token（run id
       * 或 PR 号），所以这里不像 `--stage-log` 那样吃自由文本；两种写法（空格 / 等号）
       * 共用这一支，避免「一种写法能用、另一种被当成未知旗标」。 */
      out.ghLogs = true;
      let tok = "";
      if (a.startsWith("--gh-logs=")) {
        tok = a.slice("--gh-logs=".length);
      } else if (i + 1 < argv.length) {
        const next = String(argv[i + 1] ?? "");
        if (next.startsWith("-") === false) {
          tok = next;
          i += 1;
        }
      }
      if (tok.trim() === "") {
        out.ghLogsBad.push("(缺 run id / PR 号 / sha)");
      } else if (out.ghLogsRef === null) {
        out.ghLogsRef = tok;
      } else {
        out.ghLogsBad.push(`重复的 --gh-logs（前一个 ${out.ghLogsRef}）`);
      }
    } else if (a === "--gh-prs" || a.startsWith("--gh-prs=")) {
      /* 与 `--gh-logs` 同一档：只读、一次只做一件。值可选：缺省 = 开着的 PR；
       * `open` / `closed` / `all` = 按状态列清单；数字 = 单条 PR 详情。 */
      out.ghPrs = true;
      let tok = "";
      if (a.startsWith("--gh-prs=")) {
        tok = a.slice("--gh-prs=".length);
      } else if (i + 1 < argv.length) {
        const next = String(argv[i + 1] ?? "");
        if (next.startsWith("-") === false) {
          tok = next;
          i += 1;
        }
      }
      if (tok.trim() === "") {
        out.ghPrsRef = "open";
      } else if (out.ghPrsRef === null) {
        out.ghPrsRef = tok;
      } else {
        out.ghPrsBad.push(`重复的 --gh-prs（前一个 ${out.ghPrsRef}）`);
      }
    } else if (a === "--rerun-ci") {
      out.rerunCi = true;
    } else if (a.startsWith("--new-issue=")) {
      const tok = a.slice("--new-issue=".length);
      if (tok.trim() === "") {
        out.newIssueBad.push("(缺标题)");
      } else {
        out.newIssue = tok;
      }
    } else if (a.startsWith("--issue-body-file=")) {
      out.issueBodyFile = a.slice("--issue-body-file=".length);
    } else if (a.startsWith("--issue-title=")) {
      out.issueTitle = a.slice("--issue-title=".length);
    } else if (a.startsWith("--priority=")) {
      out.priority = a.slice("--priority=".length);
    } else if (a === "--claim" || a === "--release") {
      const isClaim = a === "--claim";
      const tok =
        i + 1 < argv.length && !String(argv[i + 1]).startsWith("-") ? String(argv[++i] ?? "") : "";
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        if (isClaim) {
          out.claimBad.push(tok || "(缺号)");
        } else {
          out.releaseBad.push(tok || "(缺号)");
        }
      } else if (isClaim) {
        /* 第二次 `--claim` 不静默覆盖第一张：那会把「领两张」读成「领最后那张」，
         * 而屏幕上不会有任何提示。记进 bad，由执行层点名后停手。 */
        if (out.claim === null) {
          out.claim = n;
        } else {
          out.claimBad.push(`重复的 --claim（前一张 #${out.claim}）`);
        }
      } else if (out.release === null) {
        out.release = n;
      } else {
        out.releaseBad.push(`重复的 --release（前一张 #${out.release}）`);
      }
    } else if (a === "--comment") {
      /* 与 `--claim` 同一条「像不像号」判据；**不需要留痕短名** —— 写一条读数不是
       * 「谁在做什么」，未配 handle 时署名行会写「未配」，但评论照样落地。 */
      const tok =
        i + 1 < argv.length && !String(argv[i + 1]).startsWith("-") ? String(argv[++i] ?? "") : "";
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        out.commentBad.push(tok || "(缺号)");
      } else if (out.comment === null) {
        out.comment = n;
      } else {
        out.commentBad.push(`重复的 --comment（前一张 #${out.comment}）`);
      }
    } else if (a === "--edit-issue" || a.startsWith("--edit-issue=")) {
      /* 与 `--comment` 同一条「像不像号」判据（ISSUE #5165）：改单子正文要人点名是哪一张，
       * 脚本不猜。两种写法（空格 / 等号）走同一支，避免「一种能用、另一种被当未知旗标」。 */
      let tok = "";
      if (a.startsWith("--edit-issue=")) {
        tok = a.slice("--edit-issue=".length);
      } else if (i + 1 < argv.length && !String(argv[i + 1]).startsWith("-")) {
        tok = String(argv[++i] ?? "");
      }
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        out.editIssueBad.push(tok || "(缺号)");
      } else if (out.editIssue === null) {
        out.editIssue = n;
      } else {
        out.editIssueBad.push(`重复的 --edit-issue（前一张 #${out.editIssue}）`);
      }
    } else if (a === "--body-file") {
      out.bodyFile = argv[++i] ?? "";
    } else if (a === "--pr-body-file") {
      out.prBodyFile = argv[++i] ?? "";
    } else if (a === "--close-issue") {
      out.closeIssue = true;
      while (i + 1 < argv.length && !String(argv[i + 1]).startsWith("-")) {
        const tok = String(argv[++i] ?? "");
        const n = parseIssueNumberToken(tok);
        if (n === null) {
          out.closeIssueBad.push(tok);
          break;
        }
        out.closeIssueNumbers.push(n);
      }
    } else if (a === "--as-merged" || a.startsWith("--as-merged=")) {
      /* 两种写法共用这一处（与 `--claim=` 同形）：分成两支的漂移形态是「空格写法能用、
       * 等号写法被当成未知旗标」，而屏幕上只会留下一句「没要那个动作」。
       * 它只给「只补关」那一路供证明，自己不做动作 ⇒ 没有 `--close-issue` 时由执行层拒掉。 */
      const tok = a === "--as-merged" ? String(argv[++i] ?? "") : a.slice("--as-merged=".length);
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        out.asMergedBad.push(tok || "(缺号)");
      } else if (out.asMerged === null)
      /* 第二次不静默覆盖第一条：那会把「凭两条 PR 关」读成「凭最后那条」。 */
      {
        out.asMerged = n;
      } else {
        out.asMergedBad.push(`重复的 --as-merged（前一条 #${out.asMerged}）`);
      }
    } else if (a === "--clean-branch") {
      out.cleanBranch = true;
    } else if (a === "--reap") {
      out.reap = true;
    } else if (a === "--allow-staged") {
      /* `--add` 的暂存面默认封闭（ISSUE #3597）：点名之外、已在暂存区的文件会让这一笔
       * 退 2。这一枚是**人的显式放行**，只对「确实要一起走」打开，语义与 `--merge` 同档
       * ——不给就是不许，不给也绝不静默放行。 */
      out.allowStaged = true;
    } else if (a === "--no-commit") {
      /* 「这一笔我自己已经提交（甚至已推送）过 ⇒ 跳过提交段、不看工作树」—— 说出来的
       * 判定（ISSUE #3619 / #3676）：并行检出的工作树上挂着别的会话的常驻脏文件，
       * 「树上有没有我的东西」没有可靠判据，所以由人点名跳过，脚本不去猜。 */
      out.noCommit = true;
    } else if (a === "--dry-run") {
      out.dryRun = true;
    } else if (a === "--no-preflight-d0") {
      out.preflightD0 = false;
    } else if (a === "--no-wait") {
      out.wait = false;
    } else if (a === "--message" || a === "-m") {
      out.message = argv[++i] ?? "";
    } else if (a === "--message-file") {
      out.messageFile = argv[++i] ?? "";
    } else if (a === "--title") {
      out.title = argv[++i] ?? "";
    } else if (a === "--branch") {
      out.branch = argv[++i] ?? "";
    } else if (a === "--add") {
      out.adds.push(argv[++i] ?? "");
      /* `--add` 每次只收**一个**路径（ISSUE #3826）：多值写法（`--add a b c`）里，
       * b、c 此前会落进未知旗标分支，报错读起来像「这些文件路径是拼错的旗标」，
       * 而真实原因是写法。这里把它们收走、单独记账，由 `flagConflicts` 给出指向
       * 真实原因的那句话 —— 不让「写法错」与「旗标拼错」共用同一句报错。
       * 收集跟到下一枚旗标（`-` 开头）为止；逐个重复 `--add` 仍是唯一的多文件写法。 */
      while (i + 1 < argv.length && !String(argv[i + 1] ?? "").startsWith("-")) {
        out.addMultiBad.push(String(argv[++i] ?? ""));
      }
    } else if (a.startsWith("--message=")) {
      out.message = a.slice("--message=".length);
    } else if (a.startsWith("--message-file=")) {
      out.messageFile = a.slice("--message-file=".length);
    } else if (a.startsWith("--title=")) {
      out.title = a.slice("--title=".length);
    } else if (a.startsWith("--branch=")) {
      out.branch = a.slice("--branch=".length);
    } else if (a.startsWith("--add=")) {
      out.adds.push(a.slice("--add=".length));
      /* 等号写法与空格写法同一格（ISSUE #3826）：`--add=a b` 的 b 同样会被读成
       * 未知旗标，同样在这里收走、单独记账。 */
      while (i + 1 < argv.length && !String(argv[i + 1] ?? "").startsWith("-")) {
        out.addMultiBad.push(String(argv[++i] ?? ""));
      }
    } else if (a.startsWith("--only=")) {
      out.only = a.slice("--only=".length);
    } else if (a === "--mode") {
      /* 空格写法：下一个 token 是模式值。词表外 / 缺值 / 重复都进 modeBad（见
       * `setModeValue`），由执行层点名后停 —— 拼错的模式不许被读成「没要那个动作」。 */
      setModeValue(out, String(argv[++i] ?? ""));
    } else if (a.startsWith("--mode=")) {
      /* 等号写法：与空格写法共用同一支，避免「一种写法能用、另一种被当成未知旗标」。 */
      setModeValue(out, a.slice("--mode=".length));
    } else if (a.startsWith("--claim=") || a.startsWith("--release=")) {
      const isClaim = a.startsWith("--claim=");
      const tok = a.slice(a.indexOf("=") + 1);
      const n = parseIssueNumberToken(tok);
      if (n === null) {
        if (isClaim) {
          out.claimBad.push(tok || "(缺号)");
        } else {
          out.releaseBad.push(tok || "(缺号)");
        }
      } else if (isClaim) {
        /* 第二次 `--claim` 不静默覆盖第一张：那会把「领两张」读成「领最后那张」，
         * 而屏幕上不会有任何提示。记进 bad，由执行层点名后停手。 */
        if (out.claim === null) {
          out.claim = n;
        } else {
          out.claimBad.push(`重复的 --claim（前一张 #${out.claim}）`);
        }
      } else if (out.release === null) {
        out.release = n;
      } else {
        out.releaseBad.push(`重复的 --release（前一张 #${out.release}）`);
      }
    } else if (a.startsWith("--pr-body-file=")) {
      out.prBodyFile = a.slice("--pr-body-file=".length);
    } else if (a.startsWith("--comment=") || a.startsWith("--body-file=")) {
      if (a.startsWith("--body-file=")) {
        out.bodyFile = a.slice("--body-file=".length);
      } else {
        const tok = a.slice("--comment=".length);
        const n = parseIssueNumberToken(tok);
        if (n === null) {
          out.commentBad.push(tok || "(缺号)");
        } else if (out.comment === null) {
          out.comment = n;
        } else {
          out.commentBad.push(`重复的 --comment（前一张 #${out.comment}）`);
        }
      }
    } else if (a.startsWith("--close-issue=")) {
      out.closeIssue = true;
      for (const tok of (a.slice("--close-issue=".length) || "").split(/[,\s]+/)) {
        if (tok === "") {
          continue;
        }
        const n = parseIssueNumberToken(tok);
        if (n === null) {
          out.closeIssueBad.push(tok);
        } else {
          out.closeIssueNumbers.push(n);
        }
      }
    } else {
      out.unknown.push(a);
    }
  }
  return out;
}

/**
 * 「提交段跳过」那一跳的三种用法（ISSUE #5489）—— **唯一判定处**。
 *
 * 背景：`--no-commit` 说过的事实是「**这一笔的提交已经发生过**」，而 #5489 之前
 * 它被实现成「跳过提交段」这一个动作，于是提交段才有的旗标一律被判成矛盾。实测
 * 后果是这条路没有形状：已经自己 `git commit` 过、只想给 PR 标题兜一句、或只想让
 * 脚本核一遍「这些路径真的都在 HEAD 里」时，只能退回手敲 `git commit` 再跑
 * `--no-commit` —— 那正是 §12.20 说「同一串手工命令被敲到第二次就该有名字」的形态。
 *
 *   · `override`：给了 `--message` / `--message-file` ⇒ 提交信息**不用于提交**
 *     （没有提交段），只给 PR 标题 / 正文兜底；标题仍优先取自分支相对基线的提交说明
 *     （`pickTitle` 的 `explicit` 排在 branch-first 推导之后）。
 *   · `verify`：给了 `--add` ⇒ 逐条核对「点名的路径是不是已经全在 HEAD 里」，
 *     不在 HEAD 的当场点名退 2。**这个核对是 `--add` 在这一跳唯一的执行者** ——
 *     没有它，`--add` 就只是一句没人执行的声明，而「我说提交过了、它其实没进」
 *     的代价是推一条缺内容的分支、白跑一轮 CI。
 *   · `plain`：两样都没给 ⇒ 最窄的那一档，HEAD 原样进推送段。
 *
 * 三态互不排斥：`--add` 与 `--message-file` 可以同时给（核对 + 标题兜底）。
 *
 * @param {{adds?:string[], message?:string|null, messageFile?:string|null}} opt 解析结果（用到的那几个字段）
 * @returns {{override:boolean, verify:boolean, plain:boolean}} 三态
 */
export function noCommitModes(opt) {
  const adds = opt.adds ?? [];
  /* 空串也算「给了」：`--message ""` 是人在命令行上的一次显式动作，静默当成没给
   * 会让「我以为兜了标题」与「其实没兜」在屏幕上长得一样（与 `hasMessage` 的判法同源）。 */
  const override = (opt.message ?? null) !== null || (opt.messageFile ?? null) !== null;
  const verify = adds.length > 0;
  return { override, verify, plain: !override && !verify };
}

/**
 * 旗标组合的**合法性**判 —— main 进阶段前的最后一道命令行闸（纯函数，只拼读数行，
 * 不摸世界）。搬进这一份的理由：它判的全部是「命令行长什么样」（哪几枚旗标不能同时
 * 在场、哪枚的值不像号），与 `parseArgs` 是同一层；叠在 `ship.mjs` 里时那一层被顶过
 * 900 行硬闸（ISSUE #3619 现场实测 924 行）。
 *
 * 每一句都是**给人看的原话**：命中即返回（不叠加），调用方逐行打出后按
 * `CODE.NOT_RUN` 收口 —— 「没有结论」不是「没要那个动作」。
 *
 * @param {{unknown:string[], modeBad:string[], only:string|null, allowStaged:boolean,
 *   adds:string[], addMultiBad:string[], noCommit?:boolean, message:string|null, messageFile:string|null,
 *   closeIssueBad:string[], asMergedBad:string[], asMerged:number|null, closeIssue:boolean,
 *   findIssues:string|null, findState:string|null, findStateBad:string[], findLabel:string|null}} opt
 *   `parseArgs` 的解析结果（用到的那几个字段）
 * @returns {string[]} 要逐行打出的错误读数；空数组 = 旗标组合合法
 */
export function flagConflicts(opt) {
  /** @type {string[]} */
  const lines = [];
  if (opt.unknown.length > 0) {
    lines.push(`[ship] [ERROR] unknown flag(s): ${opt.unknown.join(" ")}`);
    lines.push("[ship] 拼错的旗标会被读成「没要那个动作」，所以这里直接停。见文件头「用法」。");
    return lines;
  }
  /* 模式词表外的值不静默收下（#3512）：拼错的模式会被读成「没授权那组动作」，
   * 而人以为全托管在跑 —— 与未知旗标同一族最贵的误读，所以哪怕眼熟也当场点名。 */
  if (opt.modeBad.length > 0) {
    lines.push(
      `[ship] [ERROR] --mode 不认识：${opt.modeBad.join("；")}（可选：${SHIP_MODES.join(" / ")}）`,
    );
    lines.push("[ship] 这一跳没有结论（exit 2），不是「没要那个动作」。");
    return lines;
  }
  if (opt.only && !PHASES.includes(opt.only)) {
    lines.push(`[ship] [ERROR] --only 不认的阶段：${opt.only}（可选：${PHASES.join(" / ")}）`);
    return lines;
  }
  /* `--add` 的多值写法（ISSUE #3826）：路径不是旗标，但 `--add` 后面跟的第二个路径
   * 此前会落进「unknown flag(s)」那句报错里，让人先去怀疑文件名拼错。这里单独点名
   * 真实原因：每次只收一个路径，多文件请逐个重复 `--add`（或先自行 git add）。 */
  if (opt.addMultiBad.length > 0) {
    lines.push(
      `[ship] [ERROR] --add 每次只收一个路径，这里又跟了：${opt.addMultiBad.join(" ")}（${codeTag(
        CODE.NOT_RUN,
      )}）。`,
    );
    lines.push(
      "[ship] 多个文件请逐个重复 --add（如 --add a.ts --add b.md），或先自行 git add 再跑。",
    );
    return lines;
  }
  /* `--allow-staged` 只对「`--add` 声明了这一次的提交面」那一格有意义（ISSUE #3597）：
   * 没有 `--add` 时暂存面本来就由调用方负责，脚本没有声明可收口 —— 收下它会让人以为
   * 「已经批准过某个提交面」，而实际什么都没发生（与 `--as-merged` 没带 `--close-issue`
   * 同一条纪律：无执行者的旗标当场点名，不留一句沉默）。 */
  if (opt.allowStaged === true && opt.adds.length === 0) {
    lines.push(
      "[ship] [ERROR] --allow-staged 是给 --add 那一格放行用的：这一跳没给 --add ⇒ " +
        `没有「点名集合」，也就没有可放行的对象（${codeTag(CODE.NOT_RUN)}）。` +
        "要放行就逐个点名 `--add <路径>`，否则别带这枚。",
    );
    return lines;
  }
  /* 跳过提交段那一跳的冲突面（ISSUE #3619 / #3676，ISSUE #5489 收窄到只剩一档）：
   * `--allow-staged` 是**唯一**恒矛盾的 —— 它给的是「`--add` 点名的暂存面放行」，
   * 而这一跳根本不看暂存面，没有可放行的对象。
   *
   * `--add` / `--message*` 在 #5489 之前也一并退 2，结果「已经自己提交过、只想给 PR
   * 标题兜一句」这条路没有形状（实测在 PR #5487 上四次退回手敲 `git commit`）。现在
   * 它们各有执行者：`--add` ⇒ 核对面（`verifyAddsInHead`，运行期查）、`--message*` ⇒
   * PR 标题兜底（`pickTitle` 的 `explicit`）。三态的判定只有一处：`noCommitModes`。 */
  if (opt.noCommit === true) {
    if (opt.allowStaged === true) {
      lines.push(
        `[ship] [ERROR] --no-commit 说的是「这一笔已由我自己提交过 ⇒ 跳过提交段、不看暂存面」，` +
          `而 --allow-staged 是给 --add 那一格放行用的 ⇒ 没有可放行的对象（${codeTag(
            CODE.NOT_RUN,
          )}）。`,
      );
      lines.push(
        "[ship] 要嘛删掉 --no-commit 走正常提交段，要嘛去掉 --allow-staged。" +
          "（--add / --message* 在这一跳是允许的：前者核对「是否真的都在 HEAD 里」，后者兜 PR 标题。）",
      );
      return lines;
    }
  }
  /* `--close-issue` 后面跟的东西必须像 issue 号（ISSUE #2199）。把它当未知旗标收下是
   * 最坏的一种读法：那一跑会退成「拼错的旗标」，而人真正想要的那个动作（补关一张
   * 早已落地的单子）连被讨论都没被讨论。 */
  if (opt.closeIssueBad.length > 0) {
    lines.push(
      `[ship] [ERROR] --close-issue 收的是 issue 号（2 位以上数字，可写 #2179），` +
        `这里不像：${opt.closeIssueBad.join(" ")}`,
    );
    lines.push("[ship] 一个都不认 ⇒ 不动任何单子；这一格没有结论（不是「已经关好了」）。");
    return lines;
  }
  /* `--as-merged` 收的是 **PR 号**（ISSUE #2491）。它自己不做任何动作，只给「只补关」那一路
   * 供凭据（合没合并仍由 `ship-close.mjs` 去平台回读）。两种误用都得当场点名、共用同一个出口：
   * 不像号（打错或把标题粘进来），以及**没带 `--close-issue`** —— 那时它没有任何执行者，
   * 而屏幕上会留下一句看起来像「已经处理过了」的沉默。 */
  if (opt.asMergedBad.length > 0 || (opt.asMerged !== null && !opt.closeIssue)) {
    if (opt.asMergedBad.length > 0) {
      lines.push(
        `[ship] [ERROR] --as-merged 收的是 PR 号（2 位以上数字，可写 #2487），` +
          `这里不像：${opt.asMergedBad.join(" ")}`,
      );
    } else {
      lines.push(
        `[ship] [ERROR] --as-merged ${opt.asMerged} 是**给关单那一格供凭据**的，` +
          "而这一跳没要 --close-issue ⇒ 它没有任何执行者。",
      );
    }
    lines.push(
      "[ship] 要补关就两条一起写：pnpm ship --close-issue <单号> --as-merged <PR号>" +
        "（单号 = 要关的那张，PR号 = 平台回读 is_merged 的那条）⇒ 这一格没有结论。",
    );
    return lines;
  }
  /* `--state` / `--label` 是 `--find-issues` 的输入；单独出现时无人消费，
   * 静默忽略会让人以为已经按状态 / 标签筛过单（与 --issue-body-file 同族）。 */
  if (
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    (opt.findState !== null || opt.findLabel !== null || (opt.findStateBad ?? []).length > 0) &&
    opt.findIssues === null
  ) {
    lines.push(
      "[ship] [ERROR] --state / --label 只跟 --find-issues 一起用；单独给它们不会检索任何单子。",
    );
    return lines;
  }
  /* poll / verdict / merge / close-issue / clean-branch 要用「本次跑里解析出来的 PR 号」
   * 或「合并那一段才有的验真结果」，而它们是在 pull-request / merge 那两段拿到的 ——
   * 单独 --only=poll 会走进「一段都没跑、于是没有任何结论」却退 0 的形态。那是假绿灯，
   * 正是本工具要防的那一类，所以显式拒绝，而不是让它安静地成功。 */
  const NEEDS_PR_NUMBER = ["poll", "verdict", "merge", "close-issue", "clean-branch"];
  if (opt.only && NEEDS_PR_NUMBER.includes(opt.only)) {
    lines.push(
      `[ship] [ERROR] --only=${opt.only} 不能单独跑：它要用 pull-request 那一段解析出的 PR 号。`,
    );
    lines.push("[ship] 要接着上一次的进度就整段重跑（PR 已存在时会复用，不重建）：pnpm ship");
    return lines;
  }
  return lines;
}

/**
 * 这一跑是不是「单件 / 侧动作」在收口（ISSUE #4764）。
 *
 * 判据只认人给的旗标，不猜分支、不看退出码：写链（提交 / push / PR / 合并）与
 * 这些口共用 `ship.mjs` 的 `finish()`，而它们的 `0` 语义不同 —— 写链的 0 是
 * 「走到终态且绿」；只读口的 0 只是「这次读成功」，写侧快动作（建单 / 评论 /
 * 领取 / 重派 CI）的 0 也只表示「这一件做完了」。两者都不跑写链，收尾那句
 * 都不许复写链的码表词。这里跟着「命令行长什么样」动（复用 `parseArgs` 的旗标面），
 * 与 `main()` 里「单件动作不落盘」那份同一族动作 —— 事实上就是它的**唯一判定源**：
 * `main()` 直接消费本函数决定 `ship-result.json` 的写盘开关（ISSUE #5239），
 * 不要再在别处抄一份名单。新增单件动作时只改这里与 `parseArgs`，两处自动同步。
 *
 * @param {ReturnType<typeof parseArgs>} opt
 * @returns {boolean}
 */
export function singleActionSettled(opt) {
  return Boolean(
    opt.result ||
    opt.status ||
    opt.whoami ||
    opt.branches ||
    opt.claims ||
    opt.diagnose ||
    opt.stageLog ||
    opt.ghLogs ||
    opt.ghPrs ||
    opt.fetchIssue ||
    opt.findIssues !== null ||
    opt.screenshotReply !== null ||
    opt.comment !== null ||
    opt.editIssue !== null ||
    opt.claim !== null ||
    opt.release !== null ||
    opt.misclaim ||
    opt.newIssue !== null ||
    opt.rerunCi,
  );
}
