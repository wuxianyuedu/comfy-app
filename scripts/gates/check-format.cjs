#!/usr/bin/env node
/**
 * oxfmt 格式判据（**硬闸**）—— 规范见 docs/standards/13-提交与-code-review.md §13.5.1。
 * （格式化器 prettier → oxfmt 的迁移见 ISSUE #2541；下文「prettier 时代」字样是历史叙述，
 * 现役调用面只认 oxfmt。）
 *
 * ── 它在哪跑：本地 D0 判 + 平台侧判（ISSUE #2610，2026-10-29；中间那段历史见下）─────
 *
 * 现在是**一份实现、三档判面**（判面收窄是 printWidth 迁移的地基，见下）：
 *   · `.githooks/pre-commit` 的 **D0** 带 `--staged`（「没碰到扫描面」就跳过并明说跳过，
 *     红了当场 `pnpm exec oxfmt <点名的文件>`，只点本次改的 —— 不必等一次 CI 往返）；
 *     命中扫描面后判的是**暂存的那一批**，不再回落全库；
 *   · `.github/workflows/pr-gate.yml` 的「oxfmt 格式」（`--changed`）与 `pnpm check:all`
 *     带 `--changed`：判**改动面**（`changed-scope.mjs` 的 `resolveChangedFiles`，
 *     基线 = `CNB_PULL_REQUEST_TARGET_SHA` 三点 diff，本地退回各 remote/本地 master
 *     的分叉点）∩ `GLOBS`；
 *   · **默认（不带旗标）照旧全库**——硬闸语义「未过 oxfmt 的文件一个都不许有」
 *     由这一档背书。执行者是 `pr-gate.yml` 紧跟 `--changed` 之后的第二格（ISSUE #3291，
 *     2026-11-07），所以是**合入前唯一自动执行点**、暴露窗口 0；`--report` 盘点也走全库，
 *     但只出清单。
 * 这几处都由 `tests/doc-check-hook-wiring.test.ts` 与 `tests/ci-incremental-gates.test.ts`
 * 钉（钩子里有 + 平台两格都在 + 都指这一份脚本）。
 *
 * ⚠️ `--staged` 另有**一道输入面前置**（ISSUE #3259）：oxfmt 按路径读工作区，不读 index
 * blob，所以「这批路径此刻在工作区的样子」不必然等于「本次要提交的字节」。判绿之前
 * 先对 `hits` 查一次 index ⇄ 工作区是否一致；不一致就按 §13.6.3 不给结论（exit 2 +
 * 点名），一致才往下判 —— 那样判绿才真的推出提交内容干净。只管 `--staged` 这一档：
 * 平台 `--changed` 判的是 `<基线>...HEAD`，那里的工作区本来就是已提交的树。
 *
 * ⚠️ **两份扫描面，各管各的**（ISSUE #2979）：改动面两档（`--staged` / `--changed`）
 * 的扫描面 = **改动面 ∩ `GLOBS`**，不过 `IGNORE_GLOBS`；`IGNORE_GLOBS` 只对全量档生效
 * —— 它是「存量迁移」的白名单，不是「这些文件不用管格式」的白名单。
 *
 * ── 为什么判面要收窄（printWidth 80 → 100 的增量迁移）──────────────────
 *
 * `printWidth` 改成 100 的那一刻，全库档对**还没迁移的存量**恒红：一行 79 列的
 * 旧代码什么都没做错，只是按旧行宽折过行。一次性全量重排走不通——它会被
 * `check-merged-side-loss.mjs`（#1617）判成「整份退回」：解开 80 列折行后的
 * 字节流恰好等于某些文件**更早的历史版本**（实测 width=100 重排一次，5 份命中），
 * 而那条判据没有豁免口。所以迁移只能增量：**谁碰一个文件，谁把它迁到 100**，
 * 判面跟着收窄到「这次改动带来的那批」。代价要说清楚：全库不变式从「每一份都干净」
 * 弱成「你带来的每一份都干净」，没被碰过的存量文件不迁移就不变干净——这是
 * 增量采用的定义，不是漏洞。
 *
 * 这段历史之所以值得留在文件头上，是因为它三步都在判同一件事：「**自称在哪跑**」与
 * 「**真在哪跑**」必须一致（§13.5.12 立案的那族形态）。
 *   ① ISSUE #2010：从钩子挪到平台侧。理由成立 —— 这一档的结论挡不住任何一次代码回归，
 *      格式漂了没有运行时症状，最坏后果是一次 `--write` 产出与本次改动无关的全文件 diff
 *      （§13.7），而它留在每次提交里的成本实测是冷缓存 ~21s / 热缓存 ~4.5s。
 *   ② ISSUE #2342 → #2362/#2365：让平台那一格「红 ⇒ 就地修好 ⇒ 委托可信事件把修复提交
 *      推回 PR 源分支」。它解决的是「PR 事件的令牌推不动」（`repo-code:r`，没有 YAML 开关能翻）。
 *   ③ ISSUE #2610（本轮）：那第二条的**委托那一跳**在 PR 事件上也发不出去 —— 2026-10-28
 *      实测 `start-build` 回 `403 / errcode 10023 / Missing required scopes:
 *      repo-cnb-trigger:rw`（build `cnb-tb0-1k61hpvhf`）。于是「就地修」的产物每次都被
 *      丢在 CI 工作区里，账面只留一句「委托没发出去」，而格式红照旧要人回来补一次 oxfmt
 *      —— 白跑一次 CI 往返，还没买到任何东西。**修了但没人负责**比不修更坏（ISSUE #2231
 *      同型：「自动修 + 再判」正是让陈旧在 CI 上隐形的那一格）。⇒ autofix 与委托整条摘掉，
 *      判与修落回本地，平台只判。
 *
 * ⚠️ 与它相邻的 `check-reformat-only.cjs`（「格式化提交与行为改动分离」）**一直留在钩子里**，
 * 两件事别混：那一条判的是「这次提交有没有把真实改动埋进几百个文件的重排里」，
 * 后果是不可逆的（`git blame` 永久失真、squash 合并后本地再没有拆分的机会），
 * 而这一条判的只是「文件现在干不干净」—— 那个随时可以再修。
 * 也正因如此，②那种「由平台替你改源文件」的形态对上一条完全不适用 —— 它一旦被自动修，
 * 「行为改动与格式化各一笔」这条纪律就永久没了（bot 提交会把两种改动混在一笔里）。
 *
 * 背景(ISSUE #575 第 9 项):
 * `format:check` 长期是**唯一没有纳入门禁**的既有质量命令。原因很实在 ——
 * 全库 576 个文件未过 prettier,一次性 `--write` 会产生与本次改动无关的全文件
 * diff,直接违反 §13.7「禁止无关全文件变更」(评审无法从 diff 里看出改了什么)。
 * 但它长期不进门的代价是:每个新文件都可以带着任意格式进来,存量只会更多,
 * 「等基线整改完再接入」因此**永远不会发生**。
 *
 * 判据:**未过 oxfmt 的文件一个都不许有**(ISSUE #1811 收尾时从棘轮翻成硬闸;那时
 * 格式化器还是 prettier,#2541 起换 oxfmt,判据对象随之迁移)。
 *
 * 它此前是棘轮(基线 `scripts/.format-baseline.json` + 只许下降):当年一次性
 * `--write` 全库会产出与本次改动无关的全文件 diff(违 §13.7),所以存量冻结在基线上。
 * 存量**已清零**,于是棘轮车道没有成员 —— `--update` 写回去的永远是一份空账,
 * 留下的却是「手改 JSON 就能把新违规登记成已知存量」这条通道(§13.6.2 的两类对照)。
 * 所以删基线、删 `--update` / `--strict`,命中即退 1;`--report` 保留(清零后的自证靠它)。
 *
 * 为什么按**文件**记账而不是记全局「未过文件数」:计数只约束总量 —— 修好 3 个、
 * 弄坏 4 个,总数变大才失败,弄坏的那 3 个无人知晓。文件级记账下,「把干净的
 * 文件弄脏」当场失败,而「这个文件此前是干净的」本身就是一个可断言的事实。
 *
 * 为什么白名单是**形态**(glob)而不是文件列表:`scripts/` `tests/` `e2e/` 与根级
 * 配置是**高频 churn 路径**(每次踩坑都要改一遍),把它们纳入棘轮会让每一次排障
 * 提交都顺带产生格式 diff。用 glob 表达「这类文件暂不纳入」不会漂移,且新增这类
 * 文件时自动落在白名单里(不误报)。豁免不进棘轮计数。
 *
 * 白名单里的第二类是**非源码产物**:`src-tauri/target/` 下是 `cargo build` 的输出
 * (Rust 壳)。**现在谁在忽略它**（ISSUE #2602）:它是**未被跟踪**的目录(`src-tauri/.gitignore`
 * 收着它),而本门禁与 `format:check` / `format:write` 的扫描面都是「oxfmt 认的 `.gitignore`
 * 之内的整仓」(ISSUE #6737 起;此前是 `SCAN_ROOTS` 五个目录) —— 未被跟踪的目录天然不在面内,
 * 不存在「生成脚本被格式化工具折行 ⇒ serde_json 读到尾随逗号 ⇒ 整壳编译失败」
 * 那一条(那是 prettier 时代的现场,当年的执行者是根级 `.prettierignore`,#2541 删
 * prettier 时一并删了;这条历史上的根因与取证见 ISSUE #730 / #638)。产物既不该被
 * 格式化 —— 下一次构建会覆盖它,也不该进棘轮计数。
 *
 * 调用形态:oxfmt 一次 `--check <targets…>`,targets 是**展开后的文件路径**——glob 不交给
 * shell 展开(Windows 上 cmd/pwsh 的展开语义与 POSIX 不同,逐个列路径对平台无感)。
 * prettier 时代的 `--cache` 不再沿用(oxfmt 无缓存档,全量实测 2s 级,见文件头成本段)。
 *
 * 用法:
 *   node scripts/gates/check-format.cjs             # 全库检查(硬闸:命中即退 1) —— 裸调用的硬闸语义;
 *                                           #   平台侧 `pr-gate.yml` 也跑这一档(ISSUE #3291)
 *   node scripts/gates/check-format.cjs --changed   # 只判改动面 ∩ GLOBS —— 平台侧改动面格与 check:all 用这一档
 *                                           #   本地还并入暂存 / 未暂存 / 未跟踪（ISSUE #5628）；
 *                                           #   平台工作区干净时与「只读已提交区间」逐字相同
 *   node scripts/gates/check-format.cjs --report    # 只出清单不判失败(盘点用,照旧全库)
 *   node scripts/gates/check-format.cjs --staged    # 判暂存面(人的动作:提交前自查)
 *                                           #   合并态(MERGE_HEAD 在场)下暂存面 = 相对第一父的
 *                                           #   全量差异,收窄:剔掉与 MERGE_HEAD 逐字相同的文件
 *                                           #   (ISSUE #2747 立;#4586 修掉收窄的漏判,见下)
 *   node scripts/gates/check-format.cjs --files a.ts b.ts  # 判**点名面**：面就是点名的这批路径
 *                                           #   （`pnpm verify:changed --changed a.ts b.ts` 的 format 档走这一条）
 *
 * ── `--staged` / `--changed` 的输入面：两份扫描面怎么分（ISSUE #2979）─────────
 *
 * 全库扫描实测 **3.5–4.8s**(热缓存,本机 8 核;2026-11-07 复测)。它曾是钩子 D 组里
 * **单项最贵**的一步 —— 旧注释记的 17.6s 是当时的量级,与今天差一个量级;引用成本时
 * 按现读数,不要再拿那笔旧账当今天的依据。
 *
 * 全量档的扫描面（ISSUE #6737 起）= **oxfmt 认的 `.gitignore` 之内、`GLOBS` 收口、
 * 再减去 `IGNORE_GLOBS` 的那些**（整仓一次扫，不再逐目录列举）：
 *   · `GLOBS` 收 `.ts/.tsx/.js/.jsx/.mjs/.cjs/.mdx` 与 `.md` / `.json` ——
 *     后两类是 ISSUE #6737 加的：此前连 `.md` 都不在其内，`docs/**` `changelog.d/**`
 *     `README.md` **本来就一份都不扫**，于是「重排完就漂」成了必然（实测 #6706 落地后
 *     立刻回潮 7 份）；
 *   · `IGNORE_GLOBS` 在全量档上把 `tests/` `public/` `docs/api/**` `docs/generated/**`
 *     `drizzle/**` `src-tauri/target/**` 与根级 `*.js` / `*.config.*` 整类剔掉
 *     （`scripts/` `tools/` `e2e/` 原本也在此列，2026-11-06 清完存量后移出，ISSUE #3251）;
 *   · 剩下的是 `src/**`、`.storybook/**`、`scripts/**`、`tools/**`、`e2e/**`、`docs/**`、
 *     `changelog.d/**`、`tools/**`、`.qoder/**`、`.cnb/**` 与根级文件里上述扩展名的那批。
 *
 * 「只加了 changelog 碎片 / 只改文档」这类提交，全量档**不再**是白付（#6737 之前是：
 * 那些文件根本不在 oxfmt 的靶子里）。改动面两档（`--staged` / `--changed`）进一步把
 * 「判面」收窄到「这次改动带来的那批」—— 收窄后判**点名的那个批次**，不回落全库。
 *
 * ⚠️ **`IGNORE_GLOBS` 不进改动面两档**（ISSUE #2979）：它的立论是「高频 churn 路径
 * 纳入棘轮会让每次排障都产生格式 diff」—— 那是**棘轮时代**的话；翻成硬闸之后
 * （§13.5.1，#1811）改动面两档对存量本来就不红，白名单在那两档上剩下的唯一效果
 * 是「列在里面的目录没有任何一个判决面能拦到」（本地那步说「跳过」、当时 CNB 那格
 * `ifModify` 不含 ⇒ 根本不执行，两处都不红 —— #2942 重跑现场点名的三份
 * `.mjs`/`.cjs` 全在 `scripts/`，说明判据面本该含它；`scripts/` 已于 ISSUE #3251
 * 与 `tools/` `e2e/` 一起从全量档白名单移出）。所以两档的扫描面是
 * **改动面 ∩ `GLOBS`**（`isChangedFaceFile()`，同一份 `GLOBS` 展开，不另抄清单），
 * `IGNORE_GLOBS` 只对全量档生效 —— 它是「存量迁移」的白名单，不是
 * 「这些文件不用管格式」的白名单。
 *
 * **跳过是结论,不是沉默放行**:未命中时打印一行「本次提交未触及扫描面,跳过」,
 * 与真正扫过之后的 `[format] OK` 在输出上可分辨(§11.23 的「声明 ⇄ 读者」口径)。
 * ⚠️ 边界:它**只**跳过 `check` 档。`--report` 是人的动作,不受 `--staged` 影响
 * (照旧全库)。
 */
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
// runGateStep 不在本文件直接使用（由 support/staged 调用）
const { gateFail, gatePass, indentItems } = require("../ci/ci-log.mjs");
const { positionalsAfterFlag } = require("../lib/cli.mjs");
const support = require("./format-support.cjs");
const staged = require("./format-staged.cjs");

/* 扫描根取 cwd:门禁在仓库根被调用,而 oxfmt / git 都按 cwd 解析仓库
 * (与 check-circular-deps.cjs 同口径)。基线取 __dirname 旁,与脚本同目录。 */
const ROOT = process.cwd();
const ARGS = new Set(process.argv.slice(2));

function resolveOxfmtEntry() {
  const fromEnv = process.env["COMFYAPP_OXFMT_ENTRY"];
  if (fromEnv) {
    return fs.existsSync(fromEnv) ? fromEnv : null;
  }
  try {
    // 按扫描根解析：门禁在仓库根被调用，本地 `node_modules/oxfmt` 就是它的依赖。
    // 取 `oxfmt/package.json` 而不是直接 resolve `oxfmt/bin/oxfmt`：后者可能被包的
    // `exports` 字段挡住（子路径不导出），前者是常见可解析面；两者都失败时退回按
    // 扫描根拼路径（与 prettier 时代「任何一档都不许回落成 0 个未过」同口径）。
    const pkg = createRequire(path.join(ROOT, "noop.js")).resolve("oxfmt/package.json");
    return path.join(path.dirname(pkg), "bin", "oxfmt");
  } catch {
    const fallback = path.join(ROOT, "node_modules", "oxfmt", "bin", "oxfmt");
    return fs.existsSync(fallback) ? fallback : null;
  }
}

const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");
const CHANGED = ARGS.has("--changed");
/** 点名面（`--files <路径…>`）：面就是旗标后面那几个仓库相对路径。 */
const NAMED = ARGS.has("--files");
const NAMED_FILES = positionalsAfterFlag(process.argv.slice(2), "--files");

const {
  GLOBS,
  IGNORE_GLOBS,
  globToRegExp,
  isIgnored,
  isChangedFaceFile,
  isScanned,
  collectUnformatted,
  collectUnformattedFiles,
  entryMissing,
} = support;

const { changedFaceOrExit, stagedFace, unstagedOverlap } = staged;

/**
 * @param {string[]} current
 * @param {string} scope
 */
function judge(current, scope) {
  if (current.length) {
    gateFail("oxfmt 格式", current, {
      detail: `${current.length} 个文件未过（${scope}）`,
      hint:
        "本判据是硬闸（无基线、无 --update）:存量已清零,新增即阻断（规范 §13.5）。\n" +
        "修复:pnpm exec oxfmt <上面列出的文件>（只格式化你改过的,别全库跑）。",
    });
    process.exit(1);
  }
  gatePass("oxfmt 格式", `扫描完成：命中 0 个（${scope}）`);
}

/**
 * 点名面档（`--files <路径…>`）：面不是从基线算来的，而是调用方点名的那一批
 * （`pnpm verify:changed --changed a.ts b.ts` 的 format 档走这一条）。判决实现与
 * `--changed` 逐字同一份（`isChangedFaceFile` ∩ `GLOBS` + `collectUnformattedFiles`
 * 点名档），差别只在「面从哪来」。点名为空 ⇒ 退 2（没判 ≠ 绿），与 `--changed`
 * 取不到改动面时同一口径。
 */
function runNamedFace() {
  if (!REPORT_ONLY && NAMED_FILES.length === 0) {
    console.error(
      "[format] --files 后面没给任何路径 —— 按 fail-closed 判「没判」，以 exit 2 结束\n" +
        "[format]   （不冒充「未触及扫描面」）。",
    );
    process.exit(2);
  }
  const hits = NAMED_FILES.map((rel) => rel.replace(/^\.\//, "").replaceAll("\\", "/")).filter(
    isChangedFaceFile,
  );
  if (!hits.length) {
    console.log(
      `[format] ✓ 点名面未触及扫描面（${NAMED_FILES.length} 个点名文件中 0 个在 oxfmt 靶子内），跳过。`,
    );
    process.exit(0);
  }
  const entry = resolveOxfmtEntry();
  if (!entry) {
    entryMissing();
    return;
  }
  judge(collectUnformattedFiles(entry, hits), "点名面");
}

function main() {
  /* 两档收窄（`--staged` / `--changed`）的短路点都在**入口解析之前**：「这次根本
   * 没带来靶子内的文件」与「oxfmt 装没装」无关，不该被后者带崩（否则把依赖问题
   * 伪装成这一步的形态）。`--report` 与默认全库档照旧先解析入口。 */
  if (STAGED && !REPORT_ONLY) {
    /* 合并态收窄的唯一实现在 `gate-scan-read.cjs` 的 `readCommitFace`（合并态收窄）：`git merge` 解完冲突、提交还没落地时，`git diff --cached` 是
     * 相对第一父的全量差异（整份对方分支）；收窄 = 剔掉与 MERGE_HEAD 逐字相同的批，
     * 本侧改动与解冲突时改写 / 新建的文件照判。这里只负责把它念出来。 */
    const faceInfo = stagedFace();
    if (faceInfo === null) {
      console.error(
        "[format] --staged 模式读不到暂存清单（git diff --cached 失败）—— 按 fail-closed\n" +
          "[format]   判定为「判据没跑成」，以 exit 2 结束（不冒充「未触及扫描面」）。",
      );
      process.exit(2);
    }
    const face = faceInfo.files;
    if (faceInfo.mergeNarrowed) {
      console.log(
        `[format] 合并态（MERGE_HEAD 在场）：暂存面 ${faceInfo.rawCount} 份 → 收窄到 ${face.length} 份` +
          `（剔掉与 MERGE_HEAD 逐字相同的 ${faceInfo.rawCount - face.length} 份 —— 那是对方分支带来的、` +
          "对方的 CI 已判过的内容，不随本次解冲突重新背书；本侧改动与解冲突时改写 / 新建的文件照判。" +
          "历次合并态收窄口径。）",
      );
    }
    const hits = face.filter(isChangedFaceFile);
    if (!hits.length) {
      console.log(
        `[format] ✓ 本次提交未触及扫描面（${face.length} 个暂存文件中 0 个在 oxfmt 靶子内），跳过。`,
      );
      process.exit(0);
    }
    /* ISSUE #3259：oxfmt 读的是这些路径在**工作区**的内容，不是 index blob。两者还
     * 不一致时，这一格没有资格替「要提交的字节」给结论 —— 不给绿、也不给红，
     * 按 §13.6.3 以 exit 2 收口并点名，让人先把两边对齐再提交。 */
    const overlap = unstagedOverlap(hits);
    if (overlap === null) {
      console.error(
        "[format] --staged 读不出「暂存区 ⇄ 工作区」的差异（git diff 失败）—— 按 fail-closed\n" +
          "[format]   判定为「判据没跑成」，以 exit 2 结束（不冒充「这一批都干净」）。",
      );
      process.exit(2);
    }
    if (overlap.length) {
      console.error(
        `[format] --staged 判不了：本次暂存面有 ${overlap.length} 份文件的「暂存内容」与「工作区内容」不一致` +
          " —— oxfmt 按路径读工作区，判绿推不出提交进去的字节干净。",
      );
      for (const line of indentItems(overlap)) {
        console.error(line);
      }
      console.error(
        "[format]   这一格不给结论（§13.6.3）：既不判绿，也不判红。先把两边对齐再提交：\n" +
          "[format]   重新 `git add <上面点名的文件>`，或把还没暂存的改动先 `git stash` 起来。",
      );
      process.exit(2);
    }
    /* 命中后判**暂存的那一批**，不再回落全库：printWidth 迁移期间全库档对
     * 未迁移的存量恒红（见文件头），而提交这一刻要判的是「这一批带进来干不干净」
     * —— 那批没被暂存的存量文件并不随本次提交走，不该由它背书。 */
    const entry = resolveOxfmtEntry();
    if (!entry) {
      entryMissing();
      return;
    }
    judge(collectUnformattedFiles(entry, hits), "暂存面");
    return;
  }

  if (NAMED) {
    runNamedFace();
    return;
  }

  if (CHANGED && !REPORT_ONLY) {
    /* 改动面走共通壳（`changedFaceOrExit()`：基线选取 / 三点 diff / quotePath /
     * 改名两侧都收都在 `changed-scope.mjs` 那一份里，这里不抄第二份，§12.18）。 */
    const changed = changedFaceOrExit();
    const hits = changed.files.filter(isChangedFaceFile);
    const localNote =
      changed.workingTreeCount === undefined || changed.workingTreeCount === 0
        ? ""
        : `\n[format]   其中 ${changed.workingTreeCount} 个来自暂存 / 未暂存 / 未跟踪（提交前自查口径；平台侧工作区干净时这一项为 0）。`;
    if (!hits.length) {
      console.log(
        `[format] ✓ 本次改动未触及扫描面（${changed.files.length} 个改动文件中 0 个在 oxfmt 靶子内，基线：${changed.via}），跳过。${localNote}`,
      );
      process.exit(0);
    }
    if (localNote !== "") {
      console.log(localNote.trimStart());
    }
    const entry = resolveOxfmtEntry();
    if (!entry) {
      entryMissing();
      return;
    }
    /* 改动面 = 已提交区间 ∪ 本地暂存 / 未暂存 / 未跟踪（ISSUE #5628）：提交前的
     * `format:check` 与 `check:all` 也要有对象；平台侧工作区干净时与旧口径逐字相同。
     * 提交那一刻的「index ⇄ 工作区一致」仍由 pre-commit 的 `--staged` 档把关。 */
    judge(collectUnformattedFiles(entry, hits), "改动面");
    return;
  }

  const entry = resolveOxfmtEntry();
  if (!entry) {
    entryMissing();
    return;
  }
  console.log("[format] 运行 oxfmt --check（无缓存档，全量约 2s）…");
  const current = collectUnformatted(entry);

  if (REPORT_ONLY) {
    gatePass("oxfmt 格式", `未过 oxfmt ${current.length} 个文件（只出清单）`);
    for (const line of indentItems(current)) {
      console.log(line);
    }
    process.exit(0);
  }

  judge(current, "全库");
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    if (error && typeof error === "object" && "gateExit" in error) {
      const gateExit = Reflect.get(error, "gateExit");
      if (typeof gateExit === "number") {
        process.exit(gateExit);
      }
    }
    throw error;
  }
}

/** 供测试引用:判据实现共用一份(§12.18),不跑 oxfmt 的纯判定入口
 *  (main 守卫在,require 本文件不会触发扫描)。三个消费方都在 tests/ 下：
 *  `check-format.test.ts`（判据本体）、`ci-incremental-gates.test.ts`（收窄面 ⇄ 登记表）、
 *  `coverage-targets-exist.test.ts`（借 `globToRegExp` 同一把尺子）。
 *  这里曾另有一个消费方 —— 会「就地改文件」的那个外壳，已随 ISSUE #2610 删除。 */
module.exports = {
  globToRegExp,
  isIgnored,
  isChangedFaceFile,
  isScanned,
  collectUnformatted,
  resolveOxfmtEntry,
  IGNORE_GLOBS,
  GLOBS,
};
