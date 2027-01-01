#!/usr/bin/env node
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
import {
  consumeMidFlags,
  flagConflicts,
  noCommitModes,
  parseIssueNumberToken,
  singleActionSettled,
} from "./ship-args-parts.mjs";

export { flagConflicts, noCommitModes, parseIssueNumberToken, singleActionSettled };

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
 * **`--verify`**：显式把 `pnpm verify:changed`（本地可信增量校验：按改动面串跑
 * format / docs / doc-table / lint / typecheck / 受影响用例）接在阶段 0、提交之前。
 * 默认**不跑**（避免与 D0 预跑叠加），阶段 0 只念一行提示把入口摆出来；给了旗标才跑，
 * 红 / 没跑起来按阶段 0 既有口径落码停手。它是本地增量，不替代平台全套。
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
 * @returns {{message:string|null,messageFile:string|null,title:string|null,branch:string|null,adds:string[],addMultiBad:string[],merge:boolean,noCommit:boolean,closeIssue:boolean,closeIssueNumbers:number[],closeIssueBad:string[],asMerged:number|null,asMergedBad:string[],cleanBranch:boolean,reap:boolean,allowStaged:boolean,dryRun:boolean,verify:boolean,preflightD0:boolean,wait:boolean,whoami:boolean,claim:number|null,claimBad:string[],release:number|null,releaseBad:string[],claims:boolean,misclaim:boolean,branches:boolean,status:boolean,statusRef:string|null,statusBad:string[],explain:boolean,explainRef:string|null,explainBad:string[],result:boolean,resultJson:boolean,fetchIssue:number|null,fetchIssueBad:string[],screenshotReply:number|null,screenshotReplyBad:string[],screenshotFile:string|null,findIssues:string|null,findIssuesBad:string[],findState:string|null,findStateBad:string[],findLabel:string|null,newIssue:string|null,newIssueBad:string[],issueBodyFile:string|null,issueTitle:string|null,comment:number|null,commentBad:string[],editIssue:number|null,editIssueBad:string[],bodyFile:string|null,prBodyFile:string|null,priority:string|null,diagnose:boolean,diagnoseSn:string|null,stageLog:boolean,stageLogSn:string|null,stageLogRef:string|null,stageLogBad:string[],ghLogs:boolean,ghLogsRef:string|null,ghLogsBad:string[],ghLogsBrief:boolean,ghPrs:boolean,ghPrsRef:string|null,ghPrsBad:string[],rerunCi:boolean,only:string|null,mode:string|null,modeBad:string[],unknown:string[]}} 解析结果
 */
export function parseArgs(argv) {
  /** @type {{message:string|null,messageFile:string|null,title:string|null,branch:string|null,adds:string[],addMultiBad:string[],merge:boolean,noCommit:boolean,closeIssue:boolean,closeIssueNumbers:number[],closeIssueBad:string[],asMerged:number|null,asMergedBad:string[],cleanBranch:boolean,reap:boolean,allowStaged:boolean,dryRun:boolean,verify:boolean,preflightD0:boolean,wait:boolean,whoami:boolean,claim:number|null,claimBad:string[],release:number|null,releaseBad:string[],claims:boolean,misclaim:boolean,branches:boolean,status:boolean,statusRef:string|null,statusBad:string[],explain:boolean,explainRef:string|null,explainBad:string[],result:boolean,resultJson:boolean,fetchIssue:number|null,fetchIssueBad:string[],screenshotReply:number|null,screenshotReplyBad:string[],screenshotFile:string|null,findIssues:string|null,findIssuesBad:string[],findState:string|null,findStateBad:string[],findLabel:string|null,newIssue:string|null,newIssueBad:string[],issueBodyFile:string|null,issueTitle:string|null,comment:number|null,commentBad:string[],editIssue:number|null,editIssueBad:string[],bodyFile:string|null,prBodyFile:string|null,priority:string|null,diagnose:boolean,diagnoseSn:string|null,stageLog:boolean,stageLogSn:string|null,stageLogRef:string|null,stageLogBad:string[],ghLogs:boolean,ghLogsRef:string|null,ghLogsBad:string[],ghLogsBrief:boolean,ghPrs:boolean,ghPrsRef:string|null,ghPrsBad:string[],rerunCi:boolean,only:string|null,mode:string|null,modeBad:string[],unknown:string[]}} 解析结果 */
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
    verify: false,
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
    explain: false,
    explainRef: null,
    explainBad: [],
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
    ghLogsBrief: false,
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
    if (a === "--brief") {
      /* `--gh-logs` 的轻量直取档：只列失败文件/行号/错误行，不拉全量正文落盘。 */
      out.ghLogsBrief = true;
      continue;
    }
    const consumed = consumeMidFlags(a, argv, i, out);
    if (consumed !== null) {
      i = consumed;
      continue;
    }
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
    } else if (a === "--verify") {
      /* 显式接 verify:changed：默认不强制跑（避免与 D0 预跑叠加）。 */
      out.verify = true;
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
