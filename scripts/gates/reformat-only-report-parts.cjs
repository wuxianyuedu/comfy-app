const { STAGED_DECLARATION_ENV } = require("../reformat/reformat-per-commit.mjs");

const { gateFail, gatePass, indentItems } = require("../ci/ci-log.mjs");
const pcm = require("../reformat/reformat-per-commit.mjs");

/**
 * 护栏 ① 没成立时那句读数 —— **缺声明的是哪几笔**要念出来（相关记录）。
 *
 * 从前这一格一个字都不说（`detail` 里那一支只有 `declared === true` 才有话），于是
 * 「没带尾注」与「带尾注但混了功能改动」在屏幕上长得一样，读者只能去猜。现在按
 * `migration.missing` 点名 —— 它只列**含重排**的那些提交（`migrationDeclaration()`
 * 的口径），与迁移无关的功能提交不会出现在这里。
 *
 * @param {{declared?: boolean, missing?: string[]} | null | undefined} migration 声明读数
 * @returns {string}
 */
function missingDeclarationNote(migration) {
  const missing = migration?.missing ?? [];
  if (missing.length === 0) {
    // 没有含重排的提交 ⇒ 这一支本来就走不到（阈值要求纯格式化 ≥ limit），保守留白。
    return "";
  }
  const names = missing.map((rev) => rev.slice(0, 8)).join("、");
  return `；**含重排的提交**里这几笔没带 \`format-migration:\` 尾注（${names}）⇒ 不按迁移读`;
}

/** 输出结论并按阈值决定是否阻断(两个口径共用,避免两份会各自漂移的判定)。 */
/**
 * @param {string[]} files
 * @param {Set<string>} reformatOnly
 * @param {number} limit
 * @param {any} migration
 * @param {any} perCommit
 */
function report(files, reformatOnly, limit, migration, perCommit) {
  /* 判决行的形状只有一处出处：`scripts/ci/ci-log.mjs`（相关记录）。
   * ⚠️ 两条分支**都要交回退出码**，调用点是 `process.exit(report(…))`：从前红的那
   * 一支就地 `process.exit(1)`，搬进出口之后若就地退，`report()` 之后的收尾就再没有
   * 执行者 —— 退 0 = 判据恒绿（这一条在把红那一支改成 `return 1` 时当场验过）。 */
  /* 护栏 ② 的读数（相关记录 / 相关记录）：两种结论都要念，措辞与取数都在机制层 ——
   * 「取不到的提交」与「重排散在几十条提交里」从前与「真的干净」逐字同形，读者只能猜。
   * 这一格只加**读数**：`ok` 仍由 `perCommitShape` 的 `offenders` 决定。 */
  for (const line of indentItems([pcm.perCommitReading(perCommit)].filter(Boolean))) {
    console.log(line);
  }
  if (reformatOnly.size >= limit) {
    /* 「格式化迁移」声明成立 ⇒ 按迁移读（不阻断），但清单与读数照打（可审计）。
     * 护栏 ② 是第二道锁：逐提交看「重排占不占得住这一条」（`perCommitShape`），
     * 声明不是万能钥匙 —— 把重排与功能改动埋进同一条提交，这一关照样拦。 */
    const isolated = perCommit
      ? perCommit.ok
      : files.length > 0 && reformatOnly.size === files.length;
    if (migration?.declared === true && isolated) {
      gatePass(
        "格式化提交分离",
        `格式化器迁移：本次改动 ${files.length} 个源文件，纯格式化 ` +
          `${reformatOnly.size} 个（阈值 ${limit}，按迁移放行）`,
      );
      const basis = [
        migration?.staged === true
          ? `依据：这一笔**自己声明**了格式化迁移（\`${STAGED_DECLARATION_ENV}=1\`），且本次改动 ` +
            `${files.length} 个源文件**全部**是纯格式化（重排独占这一笔）⇒ 按迁移读。` +
            "平台那一格（`--range`）仍按提交正文里的 `format-migration:` 尾注复核 —— " +
            "本地这一枚只省一次往返，不替代复核（正文没有那一行，CI 照旧红）。"
          : `依据：区间 ${migration.commits} 个提交里，**含重排的那几笔**都带 \`format-migration:\` 尾注，` +
            "且**逐提交**看过去重排都是独占的（或不到阈值）—— " +
            "这是换格式化器的重排，不是把功能改动埋进格式 diff。" +
            "（不碰重排的功能提交不参与这一关，见相关记录。）",
      ];
      if (perCommit) {
        for (const c of perCommit.commits) {
          const pct = c.files ? ((c.reformatOnly / c.files) * 100).toFixed(0) : "0";
          /* 合并行的三格读数（相关记录）：是不是合并、减掉了几份已判重排、
           * 是否走了「`<基线>..第二父`」退路 —— 减掉要念出来，安静地少判与
           * 「本来没事」在屏幕上长得一样（相关记录同一条口径）。 */
          const mergeNote = c.mergedIn
            ? `［合并行${
                c.deduped ? `，与已判提交去重 ${c.deduped} 份` : ""
              }${c.viaFallback ? "，空 patch 走退路" : ""}］`
            : "";
          basis.push(
            `· ${c.rev.slice(0, 8)}：${c.files} 个源文件里 ${c.reformatOnly} 个纯格式化（${pct}%）${mergeNote}`,
          );
        }
      }
      basis.push(
        `重排的文件（照常点名，可审计）：${[...reformatOnly]
          .sort()
          .slice(0, 5)
          .join(", ")}${reformatOnly.size > 5 ? " …" : ""}`,
      );
      for (const line of indentItems(basis)) {
        console.log(line);
      }
      return 0;
    }
    gateFail("格式化提交分离", [...reformatOnly].sort(), {
      detail: `本次改动 ${files.length} 个源文件，其中纯格式化 ${reformatOnly.size} 个（阈值 ${limit}）${
        migration?.declared === true
          ? `；声明了格式化迁移，但**重排没有独占这一笔**（${perCommit?.offenders.join("、") ?? "本次改动里还混着非纯格式化的文件"}）⇒ 不按迁移读`
          : missingDeclarationNote(migration) ||
            (migration?.staged === true
              ? `；这一笔没有声明格式化迁移 —— 若它**就是**一次「单独一个提交/PR 做」的重排，敲提交时带 \`${STAGED_DECLARATION_ENV}=1\` 并在正文写一行 \`format-migration:\``
              : "")
      }`,
      hint:
        "为什么拦:格式化 diff 会把真实的功能改动埋掉 —— `git blame` 失效,\n" +
        "评审也无法从 diff 里看出改了什么（§13.7 的提交噪声口径）。\n" +
        "修法:拆成两次提交。\n" +
        "  git reset --soft HEAD~1\n" +
        "  git restore --staged .\n" +
        '  git add <仅功能相关的文件> && git commit -m "fix(scope): <本次改动>"\n' +
        "  # 用 pnpm exec oxfmt <文件> 格式化（别对全库跑 format:write）\n" +
        '  git add -A && git commit -m "style: 格式化 <范围>"\n' +
        "若确实要一次性格式化某批文件（清理存量），那就**单独一个提交/PR**做它。\n" +
        `  做法：提交时带 \`${STAGED_DECLARATION_ENV}=1\`，并在提交正文写一行\n` +
        "  `format-migration: <为什么整笔都是重排>` —— 本地按这一枚放行，\n" +
        "  平台 `--range` 那一跑仍逐提交复核那行尾注（没有它照样红）。\n" +
        "（`check-format.cjs` 已是硬闸、没有 `--update`：存量清零后删掉了那条通道，见相关记录。）",
    });
    return 1;
  }

  /* 放行但不必点名的那一档，读数要带上「为什么不必点名」——
   * 一行判决里说不完的，跟在后面缩进（判过仍然是判过了）。 */
  if (reformatOnly.size > 0) {
    gatePass(
      "格式化提交分离",
      `本次改动 ${files.length} 个源文件，纯格式化 ${reformatOnly.size} 个（阈值 ${limit}，未达阈值）`,
    );
    for (const line of indentItems([
      `放行但不计入噪声的：${[...reformatOnly]
        .sort()
        .slice(0, 5)
        .join(", ")}${reformatOnly.size > 5 ? " …" : ""}`,
    ])) {
      console.log(line);
    }
    return 0;
  }
  gatePass("格式化提交分离", `本次改动 ${files.length} 个源文件，没有纯格式化的`);
  return 0;
}

module.exports = { missingDeclarationNote, report };
