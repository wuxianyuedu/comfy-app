/**
 * ship-issue-edit.mjs —— `--edit-issue <号>` 的写 + 独立回读（ISSUE #5165 / #6759）。
 *
 * 为什么单独一件：改单子此前只能手敲 `cnb issues update-issue --repo … --number … --body-file …`
 * 三件套 —— 参数顺序写错会静默改错单，而 `cnb` 认不出的子命令还退 `0`（SKILL 第 1 条），
 * 所以「回执不算结论」在这里尤其是硬约束。正文只从文件进（argv 内联会在 shell 那一步被
 * 反引号挖洞，与 `--message` 同源）。
 *
 * 三个字段一条口径（#6759 把标题纳进来）：**写你给了的那几个，回读你写了的那几个。**
 * 给了就一起写、一起回读比对；没给就一个字节都不动（不给 `--title` 才不会把标题清空）。
 * 一个都不给 ⇒ 停，不投空写。
 *
 * 回读的逐字比对复用 `sameCommentBody`（平台会吃掉末尾换行 / 改写图片链接，#2719 / #3655），
 * `get-issue` 的形状复用 `readIssue`，这里不写第二套。
 *
 * 三枚字段的「给没给」各算一个**正向布尔**（`hasBody` / `hasTitle` / `hasPriority`）：
 * 仓里 `no-negated-condition` 已清零（含三元里的 `!==` 判据），把 `x !== "" ? a : b`
 * 就地写回会当场回潮（`check-oxlint-zero-rules.cjs`），也别改写成 `x === "" ? b : a`
 * —— 那只是把同一个判断翻个面，读的人反而要在脑子里再翻一次。
 */
import { sameCommentBody, stripTrailingNewline } from "./ship-comment.mjs";
import { CODE } from "./ship-core.mjs";
import { cnbJson } from "./ship-exec.mjs";
import { readIssue } from "./ship-issue-io.mjs";
import { readIssueBody } from "./ship-issue-new.mjs";

/**
 * 写后回读的结论。纯函数，便于用例直接喂形状。
 *
 * 每个字段只在**给了**的时候参与判定 —— 没给的那个字节本来就没动，拿它去比等于把
 * 「我没要求改」读成红。标题按去空白后逐字比（平台不加料也不该加）。
 *
 * @param {{body?:string|null, title?:string|null, priority?:string|null, back:{body:string, title:string, priority:string}|null}} input 回读形状
 * @returns {"green"|"red"|"no-run"} 绿 / 红 / 没结论
 */
export function classifyEditReadback({ body, title, priority, back }) {
  if (!back) {
    return "no-run";
  }
  const hasBody = typeof body === "string" && body !== "";
  const hasTitle = typeof title === "string" && title.trim() !== "";
  const hasPriority = typeof priority === "string" && priority !== "";
  if (!hasBody && !hasTitle && !hasPriority) {
    return "no-run";
  }
  if (hasBody && !sameCommentBody(body, back.body)) {
    return "red";
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  if (hasTitle && String(back.title ?? "").trim() !== title.trim()) {
    return "red";
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  if (hasPriority && String(back.priority ?? "").toUpperCase() !== priority) {
    return "red";
  }
  return "green";
}

/**
 * `--edit-issue` 的执行体：写 → `get-issue` 独立回读 → 逐字比对。
 *
 * @param {{run:(cmd:string,args:string[])=>any, log:(s:string)=>void, slug:string, number:number, root:string, handle:string|null, mkTmp:(name:string,text:string)=>string|null, opt:any, dryRun?:boolean}} ctx 写与回读所需的注入
 * @returns {number} `CODE` 之一
 */
export function runEditIssue({ run, log, slug, number, root, handle, mkTmp, opt, dryRun = false }) {
  const bodyFile = String(opt.issueBodyFile ?? "").trim();
  const title = String(opt.issueTitle ?? "");
  const priority = String(opt.priority ?? "")
    .trim()
    .toUpperCase();
  if (title !== "" && /[\r\n]/.test(title)) {
    log(
      `[ship] [ERROR] --issue-title 里带了换行 ⇒ 不写：#${number} 的标题是一条短判断，` +
        "换行进了平台会被压成一串，回读也就比不出你原本要的是什么。先写成一行再跑。",
    );
    return CODE.NOT_RUN;
  }
  if (opt.issueTitle === "") {
    log(
      `[ship] [ERROR] --issue-title 是空的 ⇒ 不写：空标题是破坏，不是编辑（#${number} 保持原样）。` +
        "要改标题就给非空文本；不改就别给这枚旗标。",
    );
    return CODE.NOT_RUN;
  }
  const hasBody = bodyFile !== "";
  const hasTitle = title !== "";
  const hasPriority = priority !== "";
  if (!hasBody && !hasTitle && !hasPriority) {
    log(
      `[ship] [ERROR] --edit-issue 一个字段都没给：--issue-title <文本> / ` +
        `--issue-body-file <正文文件> / --priority <P0..P3> 至少给一个 —— ` +
        "脚本不替你猜要改哪一项，也不投一次「什么都没改」的空写。",
    );
    return CODE.NOT_RUN;
  }
  let text = "";
  if (hasBody) {
    const read = readIssueBody(root, bodyFile, handle);
    if (!read.ok) {
      log(`[ship] 读不到正文文件：${read.where} ⇒ 这一格没有执行者。`);
      return CODE.NOT_RUN;
    }
    if (read.raw.trim() === "") {
      log(`[ship] 正文文件是空的：${read.where} ⇒ 不把单子正文清成只有署名行。`);
      return CODE.NOT_RUN;
    }
    text = read.text;
  }
  const wanted = [
    hasBody ? `正文（${text.length} 字）` : "",
    hasTitle ? `标题「${title}」` : "",
    hasPriority ? `优先级 ${priority}` : "",
  ].filter(Boolean);
  if (dryRun) {
    const firstLine = String(text.split(/\r?\n/)[0]).slice(0, 60);
    const head = hasBody ? `正文首行「${firstLine}」` : "";
    log(
      `[ship] --dry-run：#${number} 将改成 ${wanted.join(" + ")}，再 get-issue 回读比对；一条都没写。${head}`,
    );
    return CODE.GREEN;
  }
  let file = "";
  if (hasBody) {
    const made = mkTmp("ship-issue-edit-body", text);
    if (!made) {
      log("[ship] 取不到 git 目录 ⇒ 正文没有落点，这一格没有执行者。");
      return CODE.NOT_RUN;
    }
    file = made;
  }
  const wrote = cnbJson(run, [
    "issues",
    "update-issue",
    "--repo",
    slug,
    "--number",
    String(number),
    ...(hasBody ? ["--body-file", file] : []),
    ...(hasTitle ? ["--title", title] : []),
    ...(hasPriority ? ["--priority", priority] : []),
    "-v",
  ]);
  if (!wrote) {
    log(
      `[ship] #${number} 改写那一步没跑起来（回执不是 JSON）⇒ 不念「已改」；` +
        "下一动作：确认 cnb 与仓库 slug，再跑一次这条命令。",
    );
    return CODE.NOT_RUN;
  }
  const back = readIssue({ run, slug, number });
  const verdict = classifyEditReadback({
    body: hasBody ? text : null,
    title: hasTitle ? title : null,
    priority: hasPriority ? priority : null,
    back,
  });
  if (verdict === "no-run") {
    log(
      `[ship] #${number} 改后回读没跑起来 ⇒ **不念「已改」**：` +
        "写可能已经成功，先去单子上看一眼再决定要不要重投。",
    );
    return CODE.NOT_RUN;
  }
  const backBody = String(back?.body ?? "");
  if (verdict === "red") {
    const diffs = [
      hasBody
        ? `正文 发出 ${stripTrailingNewline(text).length} 字 / 回读 ${stripTrailingNewline(backBody).length} 字`
        : "",
      hasTitle ? `标题 请求「${title}」 / 回读「${String(back?.title ?? "?")}」` : "",
      hasPriority ? `优先级 请求 ${priority} / 回读 ${String(back?.priority ?? "?")}` : "",
    ].filter(Boolean);
    log(
      `[ship] ✗ #${number} 回读与发出去的不是同一份（${diffs.join(" · ")}）。` +
        "⇒ 不念「已改」；先去单子上看实际内容，别直接重投。",
    );
    return CODE.RED;
  }
  const got = [
    hasBody
      ? `正文 ${stripTrailingNewline(backBody).length} 字 · 首行「${String(backBody.split(/\r?\n/)[0]).slice(0, 60)}」`
      : "",
    hasTitle ? `标题「${String(back?.title ?? "")}」` : "",
    hasPriority ? `优先级=${String(back?.priority ?? "?")}` : "",
  ].filter(Boolean);
  log(`[ship] ✓ #${number} 已回读（get-issue，逐字相同）：${got.join(" · ")}`);
  return CODE.GREEN;
}
