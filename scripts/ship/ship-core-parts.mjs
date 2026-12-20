import { prBodyPlanLines } from "./ship-pull-body.mjs";

/**
 * `--dry-run` 的命令计划。它打印的就是真跑时会执行的同一份 argv ——
 * 这是量具自证：计划与执行分叉，说明有人在两处各写一遍（`tests/ship.test.ts`
 * 拿「模块+工具对同集合」逐条对账钉着这件事）。
 *
 * ⚠️ 它**不**保证恒退 0：dry-run 免掉的是「执行写动作」，不免掉「报出阻塞」。正在
 * `master` 上、或缺 `changelog.d/` 碎片时照样退 1 —— 一个会藏掉阻塞事实的预览比不预览更糟。
 *
 * @param {{branch:string,sha:string,slug:string,adds:string[],hasMessage:boolean,merge:boolean,noCommit?:boolean,closeIssue?:boolean,asMerged?:number|null,cleanBranch?:boolean,reap?:boolean,handle?:string|null,claim?:number|null,release?:number|null,claims?:boolean,comment?:boolean,branches?:boolean,status?:boolean,newIssue?:boolean,diagnose?:boolean,stageLog?:boolean,fetchIssue?:number|string|null,screenshotReply?:number|null,createBranch?:string|null,remote?:string|null,baseBranch?:string|null,prBodyFile?:boolean}} st 当前状态
 * @returns {string[]} 逐条命令
 */
export function planCommands(st) {
  const p = [];
  const remote = st.remote ?? "origin";
  const trunk = st.baseBranch ?? "master";
  /* 建分支排在最前面：它是 `--branch` 唯一能改变形状的一格（不在分支上时，后面每一跳
   * 的分支名都取自它）。给了旗标才出现 —— 与合并/关单同一档：默认那份计划里没有这一步。 */
  if (st.createBranch) {
    p.push(`git checkout -b ${st.createBranch}`);
  }
  p.push("git rev-parse --abbrev-ref HEAD");
  p.push("git status --porcelain");
  /* 碎片那一查的**两条**取数都要在计划里出现：执行面是「分支相对主干已提交的 ∪
   * 还没提交的」（相关记录收到并集后就没有 `git ls-files` 这一查了）。计划里留着那条
   * 已经没人执行的命令，等于让 dry-run 教给读者一个取数面 —— 而它恰恰是那次误判的
   * 来源（`ls-files` 数的是目录存量 118 份，恒真）。 */
  p.push(`git diff --name-only ${remote}/${trunk}...HEAD -- changelog.d`);
  p.push("git status --porcelain -- changelog.d");
  p.push("node scripts/gates/check-deps-freshness.mjs");
  /* `--no-commit`（相关记录 / 相关记录）：提交段整段跳过 —— 计划里也要如实反映
   * 「不 add、不看暂存面、不 commit」，别让 dry-run 教给读者一套不会执行的形状。 */
  if (st.noCommit) {
    p.push(
      "（--no-commit：跳过提交段 —— 不 git add、不看暂存面、不 git commit，HEAD 原样进推送段）",
    );
  }
  for (const a of st.noCommit ? [] : st.adds) {
    p.push(`git add -- ${a}`);
  }
  /* 封闭暂存面那一读（相关记录）：只在给了 `--add` 时执行 —— 没给 `--add` 的那条路
   * 暂存面本来就由调用方负责，没有「声明」可收口。计划里省掉这一条，dry-run 就会教给
   * 读者一个没有收口的执行面，而那个收口正是这次补上的东西。 */
  if (!st.noCommit && st.adds.length > 0) {
    p.push("git diff --cached --name-only -z");
  }
  if (st.hasMessage && !st.noCommit) {
    p.push("git commit --message=<提交信息原文>");
  }
  /* 远端名与主干分支都来自解析（`resolveUpstream`），不写死 `origin` / `master` ——
   * 两处都是每台克隆自己的事实，写死时计划与执行两头一起错。 */
  p.push(`git push -u ${remote} ${st.branch}`);
  p.push(`cnb pulls list-pulls --repo ${st.slug} --state open -v`);
  p.push(
    `cnb pulls post-pull --repo ${st.slug} --base ${trunk} --head ${st.branch} --head-repo ${st.slug} --title … --body-file <git目录>/comfy-ship-tmp/ship-pr-body-<pid>.tmp -v`,
    ...(st.prBodyFile ? prBodyPlanLines(st.slug) : []),
  );
  /* 标签与回读是**一对**：只写「打标签」就把「回执即结论」教给读者，而这一族
   * 从不采信回执（相关记录）。未配留痕时这两条都不执行，所以按 handle 出现。
   * PR 上的角色是「处理人」（谁在推进这条 PR），与单子上的「提单人」分成两个前缀。 */
  if (st.handle) {
    p.push(
      `cnb pulls post-pull-labels --repo ${st.slug} --number <n> --labels 处理人:${st.handle} -v`,
    );
    p.push(`cnb pulls list-pull-labels --repo ${st.slug} --number <n> -v`);
  }
  /* 单子的领取 / 结束 / 列表是三条**独立动作**（`ship.mjs` 在 preflight 之前就分出去），
   * 这里的计划只服务于「源码里每一个 cnb 工具都有一条对应的计划行」那本账：
   * 对账用例把三个旗标一起拨上，任何一侧新增调用而另一侧没跟都会红。
   * 写标签 / 评论一律**后跟独立回读** —— 回执不算结论。 */
  if (st.claim !== null && st.claim !== undefined) {
    const who = st.handle ?? "<短名>";
    p.push(`cnb issues get-issue --repo ${st.slug} --number ${st.claim} -v`);
    p.push(
      `cnb issues post-issue-labels --repo ${st.slug} --number ${st.claim} --labels 处理人:${who} -v`,
    );
    p.push(
      `cnb issues post-issue-labels --repo ${st.slug} --number ${st.claim} --labels 参与人:${who} -v（只增不删的经手记录）`,
    );
    p.push(
      `cnb issues get-issue --repo ${st.slug} --number ${st.claim} -v（写后回读：两枚标签都看得见才念「已打上」）`,
    );
    p.push(
      `cnb issues post-issue-comment --repo ${st.slug} --number ${st.claim} --body-file <git目录>/comfy-ship-tmp/ship-issue-comment-<pid>.tmp -v`,
    );
    p.push(
      `cnb issues list-issue-comments --repo ${st.slug} --number ${st.claim} --sort -created --page-size 100 -v`,
    );
  }
  if (st.release !== null && st.release !== undefined) {
    const who = st.handle ?? "<短名>";
    p.push(`cnb issues get-issue --repo ${st.slug} --number ${st.release} -v`);
    p.push(
      `cnb issues list-issue-comments --repo ${st.slug} --number ${st.release} --sort -created --page-size 100 -v`,
    );
    p.push(
      `cnb issues post-issue-comment --repo ${st.slug} --number ${st.release} --body-file <git目录>/comfy-ship-tmp/ship-issue-comment-<pid>.tmp -v`,
    );
    p.push(
      `cnb issues list-issue-comments --repo ${st.slug} --number ${st.release} --sort -created --page-size 100 -v`,
    );
    p.push(
      `cnb issues delete-issue-label --repo ${st.slug} --number ${st.release} --name 处理人:${who} -v`,
    );
    p.push(
      `cnb issues get-issue --repo ${st.slug} --number ${st.release} -v（撤后回读：看不见那枚才念「已释放」）`,
    );
  }
  if (st.claims) {
    const who = st.handle ?? "<短名>";
    p.push(
      `cnb issues list-issues --repo ${st.slug} --labels 处理人:${who} --state open --page <p> --page-size 100 -v`,
    );
  }
  if (st.comment) {
    /* `--comment` 与领取 / 结束共用同一份「写 + 回读」原语（`ship-comment.mjs`）。
     * 原语有两档落点：单子评论区与 PR 评论区 —— `--comment` 的号属于 PR 时，
     * 单子路由 404 后自动改走 PR 路由（相关记录）。两档都列出来：这本账
     * 要的是「源码里每一个 cnb 工具都有一条对应的计划行」，不是「这一跑会发哪几条」。
     * PR 回读**不带** `--sort`（`pulls list-pull-comments` 没有这一项，相关记录）。 */
    p.push(
      `cnb issues post-issue-comment --repo ${st.slug} --number <号> --body-file <git目录>/comfy-ship-tmp/ship-issue-comment-<pid>.tmp -v`,
    );
    p.push(
      `cnb issues list-issue-comments --repo ${st.slug} --number <号> --sort -created --page-size 100 -v`,
    );
    p.push(
      `cnb pulls post-pull-comment --repo ${st.slug} --number <号> --body-file <git目录>/comfy-ship-tmp/pull-comment-<pid>.tmp -v`,
    );
    p.push(`cnb pulls list-pull-comments --repo ${st.slug} --number <号> --page-size 100 -v`);
  }
  /* 截图回帖（相关记录）：上传是这一格独有的 cnb 工具，计划里必须有对应行；
   * 回帖与回读与 `--comment` 共用原语，集合去重后不会多出条目。 */
  if (st.screenshotReply !== null && st.screenshotReply !== undefined) {
    p.push(`cnb issues upload-image --repo ${st.slug} --number <号> --file <png> -v`);
  }
  /* 分支落地读数（相关记录）：计划里连翻带 git 的取数一起念出来 ——
   * `--dry-run` 教的执行面要和真跑的一样大，否则它教的是另一件事。 */
  if (st.branches) {
    p.push(`git for-each-ref --format=… refs/heads`);
    p.push(`git ls-remote --heads ${st.remote ?? "origin"}`);
    p.push(
      `cnb pulls list-pulls --repo ${st.slug} --state all --page <p> --page-size 100 -v（翻页到窗口取满或到顶）`,
    );
  }
  /* 建单是**两条**命令：实测 `create-issue --labels` 不落地（回读 labels 为空），
   * 标签只能在建完之后按。两条都进计划，单子上才不会出现「只建了单、没留痕」的出口。 */
  if (st.newIssue) {
    p.push(
      `cnb issues create-issue --repo ${st.slug} --title … --body-file <git目录>/comfy-ship-tmp/ship-issue-body-<pid>.tmp --priority <P0|P1|P2|P3> -v`,
    );
    if (st.handle) {
      p.push(
        `cnb issues post-issue-labels --repo ${st.slug} --number <n> --labels 提单人:${st.handle} -v`,
      );
    }
    p.push(
      `cnb issues get-issue --repo ${st.slug} --number <n> -v（建后回读：标题 / 优先级 / 标签）`,
    );
  }
  /* 「这枚 PR 还有没有内容」（相关记录）：`--status` 那一格的两条读命令。平台侧
   * 算出来的逐文件 patch + base 当前内容（`git show <base sha>:<路径>`）—— 两条都是读，
   * 这条读数一次也不写平台、一次也不关单（关闭要人点名，硬规则 28 红线 ①）。 */
  if (st.status) {
    p.push(`cnb pulls list-pull-files --repo ${st.slug} --number <n> -v`);
    p.push(`git show <base sha>:<文件>（逐文件取 base 当前内容，与平台给的 patch 比对）`);
  }
  p.push(`cnb build get-build-logs --repo ${st.slug} -v`);
  p.push(`cnb build get-build-status --repo ${st.slug} --sn <sn> -v`);
  /* 红格的日志正文只有按格取得到（`get-build-stage` 的 `data.content`）。它只在
   * `--diagnose` 或 `--stage-log` 下被执行 —— 默认那份计划里不出现，否则 dry-run 教的
   * 执行面比请求的大。（`--stage-log`，相关记录：按格名取也是同一条命令、同一格读。） */
  if (st.diagnose || st.stageLog) {
    p.push(
      `cnb build get-build-stage --repo ${st.slug} --sn <sn> --pipelineId <pipelineId> --stageId <stageId> -v`,
    );
  }
  p.push(`cnb pulls get-pull --repo ${st.slug} --number <n> -v`);
  if (st.merge) {
    p.push(
      `cnb pulls merge-pull --repo ${st.slug} --number <n> --merge-style squash --commit-title "<PR 标题原样，不追加编号>" -v`,
    );
  }
  /* 阶段 7 也是**伸手改世界**的那一类，所以它在计划里必须看得见 —— 与合并同一档：
   * 不显式给 `--close-issue` 就不出现。`get-issue` 那一条是回读（独立一问），
   * 它不在 WRITE_SHAPES 里，但同样要出现在计划中，否则 dry-run 教的执行面是缺一块的。 */
  if (st.closeIssue) {
    /* 人点名「随哪条 PR 落地」（`--as-merged`，相关记录）时，这一跳**先去回读那条 PR 的
     * `is_merged`** 再决定关不关 —— 计划里必须看得见这一问，否则 dry-run 教的执行面
     * 又缺了一块（与下面那句 `get-issue` 是同一条理由：只写动作不写回读，就是把
     * 「回执即结论」教给读者）。 */
    if (st.asMerged) {
      p.push(
        `cnb pulls get-pull --repo ${st.slug} --number ${st.asMerged} -v（认 data.is_merged 原值，不当结论直接用）`,
      );
    }
    p.push(
      `cnb issues update-issue --repo ${st.slug} --number <n> --state closed --state-reason completed -v`,
    );
    p.push(`cnb issues get-issue --repo ${st.slug} --number <n> -v`);
  }
  /* 清理那一跳的**四条**都要出现在计划里：两条是动作，两条是回读。只写动作不写回读，
   * dry-run 就把「回执即结论」这个形状教给读者 —— 而这一族从不采信回执。 */
  if (st.cleanBranch) {
    p.push(`git push ${remote} --delete ${st.branch}`);
    p.push(`git ls-remote --heads ${remote} ${st.branch}`);
    p.push(`git branch -D ${st.branch}`);
    p.push(`git show-ref --verify --quiet refs/heads/${st.branch}`);
  }
  /* 收尾回收也在计划里看得见。pid 是当场从归属判据取的，所以这一行按**形状**写 ——
   * 计划教的是「这一跳会发哪类命令、收完还要回读哪一句」，不是假装预先知道 pid。 */
  if (st.reap) {
    p.push(
      "node scripts/reap-process.mjs <pid>（逐个；pid 只取 runningAppInstances 里 via port 那批）",
    );
    p.push(
      "再读一次 runningAppInstances 作为回读 —— 回读说还在 ⇒ 红；via session ⇒ 这一格不收、落 2",
    );
  }
  /* `--fetch-issue`（相关记录）的三条读命令只在它自己的旗标下进计划 —— 与
   * --diagnose 同一档：默认那份计划里不出现，否则 dry-run 教的执行面比请求的大。 */
  if (st.fetchIssue) {
    p.push(`cnb issues get-issue --repo ${st.slug} --number ${st.fetchIssue} -v`);
    p.push(
      `cnb issues list-issue-comments --repo ${st.slug} --number ${st.fetchIssue} --sort created --page <p> --page-size 50 -v`,
    );
    p.push(`cnb issues get-imgs --repo ${st.slug} --img-path <imgs/issues/…> -v`);
  }
  return p;
}
