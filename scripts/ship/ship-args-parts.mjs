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
 * 一个命令行 token 是不是合法的 issue 号（`2179` 或带井号前缀）。不是就回 `null`。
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
 /**
 * 解析中段旗标（只读查询、单子输入、诊断/日志/查重与项目级输入），命中后返回新的下标；
 * 未命中返回 null 交给主分支继续。
 * @param {string} a
 * @param {string[]} argv
 * @param {number} index
 * @param {any} out
 * @returns {number | null}
 */
export function consumeMidFlags(a, argv, index, out) {
  let i = index;
  if (a === "--explain" || a.startsWith("--explain=")) {
    /* `--explain` 与 `--status` 同一条只读目标口径，区别只在判红时继续拼入
     * 红格诊断与 GA 失败摘要。重复给值同样不静默收下。 */
    out.explain = true;
    let tok = "";
    if (a.startsWith("--explain=")) {
      tok = a.slice("--explain=".length);
    } else if (i + 1 < argv.length) {
      const next = String(argv[i + 1] ?? "");
      if (next.startsWith("-") === false) {
        tok = next;
        i += 1;
      }
    }
    if (tok.trim() !== "") {
      if (out.explainRef === null) {
        out.explainRef = tok.trim();
      } else {
        out.explainBad.push(`重复的 --explain（前一个 ${out.explainRef}）`);
      }
    }

    return i;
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

    return i;
  } else if (a === "--result" || a.startsWith("--result=")) {
    /* 只读本机落盘的「状态 + 事件」（相关记录）。值只有 `json` 一种：
     * `--result=json` 出原始 JSON。其它值不静默收下 —— 进 unknown 由
     * flagConflicts 点名（拼错的旗标会被读成「没要那个动作」）。 */
    out.result = true;
    const tok = a.startsWith("--result=") ? a.slice("--result=".length) : "";
    if (tok === "json") {
      out.resultJson = true;
    } else if (tok !== "") {
      out.unknown.push(a);
    }

    return i;
  } else if (a === "--fetch-issue" || a.startsWith("--fetch-issue=")) {
    /* 只读取一张 issue 的正文 / 评论 / 图片到本机固定目录（相关记录）。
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

    return i;
  } else if (a === "--diagnose") {
    out.diagnose = true;
    const tok =
      i + 1 < argv.length && !String(argv[i + 1]).startsWith("-") ? String(argv[++i] ?? "") : "";
    if (tok !== "") {
      out.diagnoseSn = tok;
    }

    return i;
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

    return i;
  } else if (a === "--file") {
    out.screenshotFile = argv[++i] ?? "";

    return i;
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

    return i;
  } else if (a === "--state" || a.startsWith("--state=")) {
    const tok = a.startsWith("--state=") ? a.slice("--state=".length) : String(argv[++i] ?? "");
    if (["open", "closed", "all"].includes(tok) === false) {
      out.findStateBad.push(`词表外：${tok || "(缺值)"}（可选 open / closed / all）`);
    } else {
      out.findState = tok;
    }

    return i;
  } else if (a === "--label" || a.startsWith("--label=")) {
    const tok = a.startsWith("--label=") ? a.slice("--label=".length) : String(argv[++i] ?? "");
    out.findLabel = tok;

    return i;
  } else if (a === "--new-issue") {
    const tok =
      i + 1 < argv.length && !String(argv[i + 1]).startsWith("-") ? String(argv[++i] ?? "") : "";
    if (tok.trim() === "") {
      out.newIssueBad.push("(缺标题)");
    } else {
      out.newIssue = tok;
    }

    return i;
  } else if (a === "--issue-body-file") {
    out.issueBodyFile = argv[++i] ?? "";

    return i;
  } else if (a === "--issue-title") {
    out.issueTitle = argv[++i] ?? "";

    return i;
  } else if (a === "--priority") {
    out.priority = argv[++i] ?? "";

    return i;
  } else if (a.startsWith("--diagnose=")) {
    out.diagnose = true;
    const tok = a.slice("--diagnose=".length);
    if (tok !== "") {
      out.diagnoseSn = tok;
    }

    return i;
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

    return i;
  } else if (a === "--gh-logs" || a.startsWith("--gh-logs=")) {
    /* 与 `--diagnose` 同一档：只读、一次只做一件。目标只收**一个** token（run id
     * 或 PR 号），所以这里不像 `--stage-log` 那样吃自由文本；两种写法（空格 / 等号）
     * 共用这一支，避免「一种写法能用、另一种被当成未知旗标」。
     * `--brief` 只打印失败点（文件/行号/错误行），不拉全量正文落盘。 */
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

    return i;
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

    return i;
  } else if (a === "--rerun-ci") {
    out.rerunCi = true;

    return i;
  }
  return null;
}

/**
 * 「提交段跳过」那一跳的三种用法（相关记录）—— **唯一判定处**。
 *
 * 背景：`--no-commit` 说过的事实是「**这一笔的提交已经发生过**」，而 相关记录 之前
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
 * 900 行硬闸（相关记录 现场实测 924 行）。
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
  /* 模式词表外的值不静默收下（相关记录）：拼错的模式会被读成「没授权那组动作」，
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
  /* `--add` 的多值写法（相关记录）：路径不是旗标，但 `--add` 后面跟的第二个路径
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
  /* `--allow-staged` 只对「`--add` 声明了这一次的提交面」那一格有意义（相关记录）：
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
  /* 跳过提交段那一跳的冲突面（相关记录 / 相关记录，相关记录 收窄到只剩一档）：
   * `--allow-staged` 是**唯一**恒矛盾的 —— 它给的是「`--add` 点名的暂存面放行」，
   * 而这一跳根本不看暂存面，没有可放行的对象。
   *
   * `--add` / `--message*` 在 相关记录 之前也一并退 2，结果「已经自己提交过、只想给 PR
   * 标题兜一句」这条路没有形状（实测在 相关 PR 上四次退回手敲 `git commit`）。现在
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
  /* `--close-issue` 后面跟的东西必须像 issue 号（相关记录）。把它当未知旗标收下是
   * 最坏的一种读法：那一跑会退成「拼错的旗标」，而人真正想要的那个动作（补关一张
   * 早已落地的单子）连被讨论都没被讨论。 */
  if (opt.closeIssueBad.length > 0) {
    lines.push(
      `[ship] [ERROR] --close-issue 收的是 issue 号（2 位以上数字，可写 2179 或带井号前缀），` +
        `这里不像：${opt.closeIssueBad.join(" ")}`,
    );
    lines.push("[ship] 一个都不认 ⇒ 不动任何单子；这一格没有结论（不是「已经关好了」）。");
    return lines;
  }
  /* `--as-merged` 收的是 **PR 号**（相关记录）。它自己不做任何动作，只给「只补关」那一路
   * 供凭据（合没合并仍由 `ship-close.mjs` 去平台回读）。两种误用都得当场点名、共用同一个出口：
   * 不像号（打错或把标题粘进来），以及**没带 `--close-issue`** —— 那时它没有任何执行者，
   * 而屏幕上会留下一句看起来像「已经处理过了」的沉默。 */
  if (opt.asMergedBad.length > 0 || (opt.asMerged !== null && !opt.closeIssue)) {
    if (opt.asMergedBad.length > 0) {
      lines.push(
        `[ship] [ERROR] --as-merged 收的是 PR 号（2 位以上数字，可写 2487 或带井号前缀），` +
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
 * 这一跑是不是「单件 / 侧动作」在收口（相关记录）。
 *
 * 判据只认人给的旗标，不猜分支、不看退出码：写链（提交 / push / PR / 合并）与
 * 这些口共用 `ship.mjs` 的 `finish()`，而它们的 `0` 语义不同 —— 写链的 0 是
 * 「走到终态且绿」；只读口的 0 只是「这次读成功」，写侧快动作（建单 / 评论 /
 * 领取 / 重派 CI）的 0 也只表示「这一件做完了」。两者都不跑写链，收尾那句
 * 都不许复写链的码表词。这里跟着「命令行长什么样」动（复用 `parseArgs` 的旗标面），
 * 与 `main()` 里「单件动作不落盘」那份同一族动作 —— 事实上就是它的**唯一判定源**：
 * `main()` 直接消费本函数决定 `ship-result.json` 的写盘开关（相关记录），
 * 不要再在别处抄一份名单。新增单件动作时只改这里与 `parseArgs`，两处自动同步。
 *
 * @param {ReturnType<typeof import("./ship-args.mjs").parseArgs>} opt
 * @returns {boolean}
 */
export function singleActionSettled(opt) {
  return Boolean(
    opt.result ||
    opt.status ||
    opt.explain ||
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
