#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * shell-gate.mjs — 改了桌面壳才跑的提交门禁（规范 §11.10.4 / AGENTS 硬规则 5）
 *
 * 补的是两条一直「只有文档口径」的洞：
 *
 *   1. **壳里的 `#[test]` 从不自动跑。** `src-tauri/src/**` 里那批单测（端口推导、
 *      单实例哈希分桶、进程回收、项目根上溯…）此前只出现在文档正文里 ——
 *      全仓没有任何一步执行 `cargo test`。表现是「Rust 侧改坏了，提交与本地钩子全绿」，
 *      要等到下次出包或运行时才现形。
 *   2. **「改了壳必须重编」没有判据。** 硬规则 5 讲的是编译期内嵌（窗口配置与启动页
 *      打进二进制），只改源码不重编 = 跑旧二进制（历史黑屏事故来源）。这条一直靠人记。
 *
 * 两步的代价与触发面不同，所以**分开条件**，不是一揽子：
 *   · `cargo test` 只在暂存改动里有 `src-tauri/src/*.rs` 时跑 —— 实测本机冷 430s /
 *     暖 40s（用例本身只跑 0.07s，钱全在编译），只改 conf 或启动页时不必付；
 *   · 时效判据对五类输入都判（`tauri.conf.json` / `build.rs` / `src/` / `splash-assets/` /
 *     `icons/`），它们任何一处变了而 exe 没跟着重编，就是硬规则 5 说的那个状态 ——
 *     图标也在内（#5642）：应用图标由 tauri-build 嵌进 exe 的资源段，只换图片不重编
 *     = 跑旧二进制（还是旧图标）。
 *
 * 时效判据**复用** `dev-launcher.mjs` 的 `shellStaleWarning()`（§12.18，不写第二份比
 * 时间戳的逻辑）。它原本只在启动时打一条 WARN；这里升级为「本次提交改了壳 → 阻断」。
 * ⚠️ 为什么必须条件化：该判据比的是 **mtime**，而 `git pull` / `checkout` / `stash`
 * 会批量推进源码 mtime —— 无条件阻断会让「拉了别人改壳的分支」把本地一个没动过壳的
 * 提交拦下来（`launcher-core/splash-assets.mjs` 里「内容没变就不写盘」就是在护这个数）。
 * 只有当**暂存区里就是本次的壳改动**时，这个比较才指向提交者自己。
 *
 * **合并提交（`merge` 进行中）**：`git diff --cached` 在合并态下报的是「相对第一父
 * 的整份内容差」，于是被合进来的那一侧（如 master 上早已编好、发过版的
 * `splash-assets/`）会被算成「本次改了壳」—— 表现是本地根本编不出壳（Linux 容器 /
 * 非 Windows 机器）时，一个纯前端 PR 只因拉了 master 就被永久拦死。
 *
 * 判据是「这次合并自己有没有创作壳内容」：某个壳输入**同时**不同于第一父（HEAD）
 * 与第二父（`MERGE_HEAD`）才算法定改动。仅与第一父不同、而与第二父逐字节相同 = 只是
 * 原样采纳了对方那侧（`git merge` 自动合并的常态），不是本次改动，不触发重编判据。
 * 冲突解决若真动过壳文件，它两侧都不同，照样进清单 —— 判据不放松。
 *
 * 用法：`node scripts/gates/shell-gate.mjs`（由 `.githooks/pre-commit` 的 D 组调用）
 *      `node scripts/gates/shell-gate.mjs --staged a b c`（手工指定清单，调试用）
 *      `node scripts/gates/shell-gate.mjs --base <ref>`（**以 PR diff 为判决面**，平台侧那一档）
 *
 * ── `--base` 形态：为什么要有它（ISSUE #2224 的现场）────────────────────
 *
 * 这一步的判决面是「**本次改了什么**」，而本地形态从**暂存区**取那个面 —— 平台上
 * 没有暂存区，于是 `touchesShell` 恒假 ⇒ 这一步在平台上**恒绿且一个字都不打**
 * （§11.10.4 那两条「改了壳必须重编」与「壳内 `#[test]`」在平台侧没有执行者）。
 *
 * `--base <ref>` 换一个**判决面的来源**：「相对那条基线改了什么」—— 平台上拿得到
 * （PR 事件上平台给 `CNB_PULL_REQUEST_TARGET_SHA`，由 `scripts/lib/changed-scope.mjs`
 * 统一选基线，与「受影响用例」那一格同一份口径）。判决链一字未改：还是
 * 「碰没碰壳 → 要不要 cargo test → 壳时效」。
 *
 * ⚠️ **平台合成的 merge 提交上，三点 diff 会退化成两点**（ISSUE #2325 的现场）：
 * 平台检出的是「本 PR 并进目标分支（那一刻）」的 merge 提交，而基线是
 * `CNB_PULL_REQUEST_TARGET_SHA` —— 两者错位时（平台给的基线比合成时的目标侧旧），
 * `git diff <基线>...HEAD` 的 merge-base 就是**基线自己**，于是「目标分支在基线之后
 * 自己落地的壳改动」被算成「这个 PR 改了壳」⇒ 要求 cargo ⇒ 那台 runner 没有 ⇒ 退 2。
 * PR #2283 的现场就是这条（8 份改动、没有一份在 `src-tauri/`）。
 *
 * 处置与本地合并态同源：本地那一半读 `MERGE_HEAD`、只剔除「原样采纳对方那侧」的壳输入
 * （`dropAdoptedShellInputs()`）；平台侧没有 `MERGE_HEAD`，于是改用**合成提交的父关系**
 * 对账（`changed-scope.mjs` 的 `reconcileSyntheticMergeFace()`：`CNB_COMMIT` 必须是 HEAD
 * 的某一父）⇒ 改动面取「第一父..HEAD」（= 这个 PR 真带进来的），并把「剔掉了谁」念出来。
 * 对不上账（没 `CNB_COMMIT` / HEAD 不是 merge 提交 / 两段历史不相交）⇒ **照旧判**，
 * 但把「这一格没能对账」念出来 —— 不猜、也不静默。
 *
 * ⚠️ **基线比第一父新**的形态（PR 已经并进目标 / 同步之后逐字节相同）也走「照旧判」：
 * 这时 `<基线>..第一父` 是空的，`reconcileSyntheticMergeFace()` 那半条 `crosses` 证不出来，
 * 于是对账不成立、判决面退回三点 diff。三点 diff 在该形态下与 `第一父..HEAD` **逐字相等**
 * （merge-base 就是第一父），所以判决面本身没有偏差 —— 少的只是「剔掉谁」那份读数。
 *
 * 这一形态下有**两处与本地形态不同**，且两处都因为「平台上没有那件东西」：
 *   · **壳时效不判** —— 判据比的是「编出来的 exe 比源码旧」，而平台检出里**没有**
 *     编出来的壳（exe 不入库）。硬判的结果是「这个 PR 只要碰了壳就必红」，而那条红
 *     与代码无关 ⇒ 改成**不判并说出来**（时效判据的对象是本地那个 exe）。
 *   · **cargo 缺失退 2 而不是退 1** —— 「这台机器上没有 cargo」是「这一格没跑起来」，
 *     不是「判据判出失败」（§13.5.25 的三态口径）。本地形态保持退 1（那边确实该拦）。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { defaultShellExe, shellStaleWarning } from "../dev-launcher.mjs";
import { abortedAdvice, runGateStep } from "../launcher-core/shell.mjs";
import { findCargo, findCargoLookup, probesText } from "./shell-gate-cargo.mjs";
import {
  runRustLint,
  rustLintFailureDetail,
  rustLintLine,
  rustLintSteps,
} from "./shell-gate-rust-lint.mjs";
import { resolveGitDir } from "../lib/git-dir.mjs";
import { changedFilesForBaseRef, reconcileSyntheticMergeFace } from "../lib/changed-scope.mjs";
import { hostTripleFromCargoVersion, sidecarFileName } from "../sidecar-name.mjs";

/* cargo 的**寻址判据**（PATH 优先、安装位兜底、探针取证）整段在 `shell-gate-cargo.mjs`
 * —— R5 的 900 行硬闸不给人留「再挤一挤」的余地，而按职责切的口子在「怎么找 cargo」
 * 与「找到之后判什么」之间（ISSUE #2374 落地时本文件 925 行）。
 *
 * 这里原样转出去，既有调用方与用例的导入路径一字不变（与 `launcher-core/shell.mjs`
 * re-export `executable-resolve` 同一个做法）。`CargoProbe` 是**类型**，`.mjs` 里不能
 * `import { type … }`（TS8006），所以它写法上边那条 JSDoc `@typedef` 在本文件重述一次
 * —— 两份说同一件事，改一处要同批改另一处。 */
/**
 * @typedef {{ where: string, result: "hit" | "absent" | "unreadable" | "empty", detail?: string }} CargoProbe
 */
export {
  cargoBinHomes,
  cargoHomeValue,
  findCargo,
  findCargoLookup,
  probeCargoIn,
  rustupCargoHomeValue,
} from "./shell-gate-cargo.mjs";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "..", "..");

/** 会改变壳二进制内容的五类输入（与 `shellStaleWarning` 的 targets 同集合）。 */
export const SHELL_INPUT_RE =
  /^src-tauri\/(?:tauri\.conf\.json|build\.rs|src\/|splash-assets\/|icons\/)/;
/** Rust 源码（决定要不要付 `cargo test` 那笔编译钱）。 */
export const RUST_SOURCE_RE = /^src-tauri\/src\/.*\.rs$/;

/** 读暂存区文件清单（相对仓库根、正斜杠）。 */
export function stagedFiles() {
  /* `-c core.quotePath=false`：路径要原样（ISSUE #2272，机制见 `scripts/lib/changed-scope.mjs`
   * 的文件头「口径 ④」）。 */
  const out = runGateStep(
    "git",
    ["-c", "core.quotePath=false", "diff", "--cached", "--name-only"],
    { cwd: ROOT, timeoutMs: 30_000 },
  );
  if (out.status !== 0) {
    return [];
  }
  return out.stdout.split(/\r?\n/).filter(Boolean);
}

/**
 * 合并态下，过滤掉「只是原样采纳了对方那侧」的壳输入 —— 它们不该触发重编判据。
 *
 * `MERGE_HEAD` 存在即正处于合并提交（`repoRoot/.git/MERGE_HEAD`）。此时
 * `git diff --cached --name-only` 列出的是「相对第一父（HEAD）的整份内容差」，其中
 * 被合进来的那侧（如 master 上早已编好发版的 `splash-assets/`）也在内。判据：某文件
 * **同时**不同于第一父与第二父，才算法定改动；只与第一父不同、与第二父逐字节相同
 * = 自动合并原样采纳，不是本次创作。
 *
 * @param {string[]} staged `git diff --cached --name-only` 的结果。
 * @param {string} [repoRoot] 仓库根（默认本仓库；单测传临时仓库）。
 * @returns {string[]} 过滤后的清单；非合并态原样返回。
 */
export function dropAdoptedShellInputs(staged, repoRoot = ROOT) {
  // 本仓检出在哪：走权威解析（认链接工作树里 `.git` 是个文件的情形），不硬拼
  // 检出子目录（硬拼在 worktree 上指向那个文件、MERGE_HEAD 永远查不到）。
  const gitDir = resolveGitDir(repoRoot);
  if (!gitDir) {
    return staged;
  } // 不在 git 检出里 ⇒ 没有合并进行中，原样返回
  const mergeHeadPath = path.join(gitDir, "MERGE_HEAD");
  if (!fs.existsSync(mergeHeadPath)) {
    return staged;
  }
  const mergeHead = fs.readFileSync(mergeHeadPath, "utf8").trim();
  if (!mergeHead) {
    return staged;
  }
  return staged.filter((file) => {
    if (!SHELL_INPUT_RE.test(file)) {
      return true;
    }
    // 与第二父（被合进来的那侧）一致 ⇒ 只是采纳，不算本次改动。
    const againstMergeHead = runGateStep(
      "git",
      ["-C", repoRoot, "diff", "--quiet", mergeHead, "--", file],
      { cwd: repoRoot, timeoutMs: 30_000 },
    );
    return againstMergeHead.status !== 0;
  });
}

/**
 * 这一步要不要跑、跑哪两问。
 *
 * @param {string[]} staged
 * @returns {{touchesShell: boolean, needsCargoTest: boolean}}
 */
export function decide(staged) {
  return {
    touchesShell: staged.some((f) => SHELL_INPUT_RE.test(f)),
    needsCargoTest: staged.some((f) => RUST_SOURCE_RE.test(f)),
  };
}

/**
 * `cargo test` 的**编译前提落位**（ISSUE #2192 那条 PR 的平台首跑现场）：
 * `src-tauri` 的 build script 会校验 `bundle.externalBin` 与 `resources` 声明的
 * 路径**存在**（`tauri.conf.json` 的 `binaries/node` 与 `static/`），而真产物
 * 由 `build-desktop.mjs` 组装、被 `src-tauri/.gitignore` 忽略 ⇒ 平台侧每次都是
 * 全新 clone，第一次 cargo test 就死在 build script 上（实测原文
 * `resource path … doesn't exist`，指名 `binaries\node-x86_64-pc-windows-msvc.exe`）。
 *
 * 落位的是**编译前提**，不是真产物：
 *   · sidecar = 复制**当前正在跑门禁的这个 node**（与 build-desktop 同一来源；
 *     测试不执行它，内容只要求是同平台的 node）；
 *   · static = 缺目录时建一个空目录 + 占位文件（资源打包的真实内容由
 *     `tauri build` 之前的 build-desktop 组装，两路互不冒充）。
 *
 * 已在场的产物**一律不碰**（本地跑过 build-desktop 时是真实的，占位不许覆盖它）。
 *
 * @param {{
 *   root?: string,
 *   cargo?: string | null,
 *   execPath?: string,
 *   versionOutput?: string | null,
 *   exists?: (p: string) => boolean,
 *   mkdir?: (p: string, o?: { recursive?: boolean }) => void,
 *   copy?: (source: string, dest: string) => void,
 *   chmod?: (p: string, m: number) => void,
 *   platform?: NodeJS.Platform,
 * }} [deps] 全部可注入 —— 用例据此判「建了什么 / 没动什么」，不碰真盘；
 *   `versionOutput` 是 `cargo -vV` 的替身（不注入才真起一次）。
 *   ⚠️ 这里**没有** `write`：往 `src-tauri/static/`（出厂件那一层）写文件这个动作
 *   本身是缺陷，随 ISSUE #2629 一起移除，不留一个「以后还可以注入进来写一笔」的口子。
 * @returns {{ ok: boolean, lines: string[] }}
 *   `ok: false` = 前提落不了位（triple 取不到等），调用方按编译失败收场并把
 *   `lines` 打出来。
 */
export function materializeCargoTestInputs({
  root = ROOT,
  cargo = findCargo(),
  execPath = process.execPath,
  versionOutput,
  exists = (p) => fs.existsSync(p),
  mkdir = (p, o) => fs.mkdirSync(p, o),
  copy = (a, b) => {
    fs.copyFileSync(a, b);
  },
  chmod = (p, m) => {
    fs.chmodSync(p, m);
  },
  platform = process.platform,
} = {}) {
  const srcTauri = path.join(root, "src-tauri");
  /** @type {string[]} */
  const lines = [];

  // 三元组从 cargo 自己嘴里问（`cargo -vV` 的 `host:` 行）—— cargo test 按宿主
  // 三元组编译，sidecar 名里带的是同一个；写死或从 process.arch 翻译都会漂。
  let triple = null;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (cargo !== null && cargo !== undefined) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const out = versionOutput ?? runGateStep(cargo, ["-vV"], { timeoutMs: 30_000 }).stdout ?? "";
    triple = hostTripleFromCargoVersion(out) ?? null;
  }
  if (!triple) {
    return {
      ok: false,
      lines: [
        "[shell-gate] × cargo test 编译前提落不了位：从 `cargo -vV` 取不到目标三元组" +
          "（sidecar 文件名里必须带它，见 scripts/sidecar-name.mjs）。",
      ],
    };
  }

  const sidecar = path.join(srcTauri, "binaries", sidecarFileName(triple, platform));
  if (!exists(sidecar)) {
    mkdir(path.dirname(sidecar), { recursive: true });
    copy(execPath, sidecar);
    if (platform !== "win32") {
      chmod(sidecar, 0o755);
    }
    lines.push(
      `[shell-gate] cargo test 编译前提：sidecar 不在（全新 clone 的常态）⇒ 复制当前 node 落位 ${sidecar}`,
    );
  }

  /* `cargo test` 的编译前提只需要**目录在**（`bundle.resources = ["static/"]` 会去
   * 解析它），不需要里面有任何东西 —— 实测：清空 `src-tauri/static/` 之后
   * `cargo test --offline` 照样 `56 passed`（ISSUE #2629 的当场读数）。
   *
   * ⚠️ 这里过去会写一个 `.cargo-test-placeholder` 占位文件，而**这一个目录正是
   * `check-standalone-contents.cjs` 数的第二层**（真被内嵌进 exe 的那一份载荷根）。
   * 后果是「跑过一次壳的 cargo test 的那台机器上，`pnpm build` 恒红在产物层」
   * （报的是「顶层出现白名单外的条目」，读起来像谁提交了脏文件），而平台那一跑
   * 永远看不到这一格 —— CI 不跑 pre-commit，工作区也不留这个文件。
   * 开发期的编译前提不该往出厂件的扫描面里放任何东西，所以只 `mkdir`，不写文件。 */
  const staticDir = path.join(srcTauri, "static");
  if (!exists(staticDir)) {
    mkdir(staticDir, { recursive: true });
    lines.push(
      `[shell-gate] cargo test 编译前提：static/ 不在 ⇒ 只建空目录（真产物归 build-desktop）`,
    );
  }
  return { ok: true, lines };
}

/**
 * Tauri v2 在 Linux 上编译**真正会被问到**的那几个 `pkg-config` 模块（ISSUE #3580）。
 *
 * 这一列**不是**「Tauri 官方 Prerequisites 的库清单」—— 那是**给人装环境**用的；
 * 这一列是**编译期问得到**的模块名。#3572 照官方清单写探针，四个模块注定永远报缺
 * （`rsvg-2.0` 名字就错、发行版实名是 `librsvg-2.0`，且依赖图里无人链接 rsvg；
 * `xdo` 不在依赖图、发行版也不提供任何 `.pc`；`ayatana-appindicator3-0.1` 是运行期
 * `dlopen` 不是编译期；`openssl` 不参与编译，依赖图里只有 `rustls`）⇒ GA runner 上
 * apt 明明装成功了，探针仍报「缺库」，那一格对任何碰 `src-tauri/**` 的 PR 恒红。
 *
 * 下面 15 个是**穷尽扫描**的结果：Linux 目标依赖图 334 个包、其中 69 个带 `build.rs`，
 * 逐个读 build.rs ⇒ 17 个碰 pkg-config；编译期**硬失败**的（缺了必编译不过）正是这
 * 15 个。另有四处**软失败**不进这一列：`x11` 按 feature 逐个探、而依赖它时一个 feature
 * 都没开；`x11-dl` 与 `gtk` / `gdk-sys` 各自的 `get_variable` 把错误吞掉了。
 * 逐包裁定落在 ISSUE #3580（本列就是那一次穷尽扫描的结论面，读者不必再去翻）。
 */
export const TAURI_LINUX_PC_MODULES = [
  "glib-2.0",
  "gobject-2.0",
  "gio-2.0",
  "atk",
  "cairo",
  "cairo-gobject",
  "gdk-pixbuf-2.0",
  "pango",
  "gdk-3.0",
  "gdk-x11-3.0",
  "gtk+-3.0",
  "dbus-1",
  "webkit2gtk-4.1",
  "javascriptcoregtk-4.1",
  "libsoup-3.0",
];

/**
 * 每个 `.pc` 模块由哪个 Debian/Ubuntu `-dev` 包提供 —— 判据给的安装出口靠它。
 *
 * 模块名是 pkg-config 的叫法，包名是发行版的叫法，两边靠这张表对上：判据该给的是
 * 「装哪个包」，不是「装什么你猜」。键必须与 `TAURI_LINUX_PC_MODULES` **逐字相等**
 * （用例把这件事钉着：名单与映射表脱钩 ⇒ 出口会指向一个装不上该模块的包）。
 *
 * @type {Record<string, string>}
 */
export const TAURI_LINUX_PC_PACKAGES = {
  "glib-2.0": "libglib2.0-dev",
  "gobject-2.0": "libglib2.0-dev",
  "gio-2.0": "libglib2.0-dev",
  atk: "libatk1.0-dev",
  cairo: "libcairo2-dev",
  "cairo-gobject": "libcairo2-dev",
  "gdk-pixbuf-2.0": "libgdk-pixbuf-2.0-dev",
  pango: "libpango1.0-dev",
  "gdk-3.0": "libgtk-3-dev",
  "gdk-x11-3.0": "libgtk-3-dev",
  "gtk+-3.0": "libgtk-3-dev",
  "dbus-1": "libdbus-1-dev",
  "webkit2gtk-4.1": "libwebkit2gtk-4.1-dev",
  "javascriptcoregtk-4.1": "libjavascriptcoregtk-4.1-dev",
  "libsoup-3.0": "libsoup-3.0-dev",
};

/**
 * 编译期要、但**不是 `.pc` 的提供者**的那几个 —— C 依赖的链接器与头文件。
 */
export const TAURI_LINUX_BUILD_PACKAGES = ["build-essential"];

/**
 * 编译期**不探**、但 Linux 上真跑起来少不得的那几个（运行期依赖）。
 *
 * `libayatana-appindicator3-dev` 提供托盘后端：`libappindicator-sys` 没有 build.rs，
 * 它在运行期 `dlopen` `libayatana-appindicator3.so.1` ⇒ 编译期压根不问 pkg-config，
 * 但 Linux 上真跑起来少了它，托盘会静默失败（`tauri` 开了 `tray-icon` feature）。
 * 它进 workflow 的 apt 清单、**不进探针** —— 探针判的是「这台机器编得出来吗」。
 */
export const TAURI_LINUX_RUNTIME_PACKAGES = ["libayatana-appindicator3-dev"];

/**
 * 平台前提那一层（workflow）该装的包清单 —— **判据不自己装**（`sudo` 改本机是错的边界）。
 *
 * 三部分合成：① 每个被探的 `.pc` 模块由哪个包提供；② 编译期要的非库工具；③ 运行期
 * 才要的那几个。`pr-gate.yml` 的 apt 步骤与它**逐字对应**（用例挡着两处脱钩）：
 * 少装一个 ⇒ 探针报缺、那一格红；多装一个 ⇒ 白付一次 apt。
 *
 * @returns {string[]} 去重后的包名（顺序：按 `.pc` 模块在名单里的次序）
 */
export function tauriLinuxAptPackages() {
  return [
    ...new Set(Object.values(TAURI_LINUX_PC_PACKAGES)),
    ...TAURI_LINUX_BUILD_PACKAGES,
    ...TAURI_LINUX_RUNTIME_PACKAGES,
  ];
}

/**
 * 默认探针：`pkg-config --exists <mod>`（与编译期同一把尺 —— pkg-config 自己问）。
 *
 * @param {string} mod pkg-config 的模块名（`glib-2.0` 那一类）
 * @returns {boolean} 找得到那个 `.pc` 描述文件就是 true
 */
function defaultPkgConfigProbe(mod) {
  const r = runGateStep("pkg-config", ["--exists", mod], { stdio: "ignore", timeoutMs: 30_000 });
  return r.status === 0;
}

/**
 * Tauri 在 Linux 上编译要的系统库 —— **平台前提**，不是判据（ISSUE #3572）。
 *
 * 这一层归 workflow / CI 镜像那一档去准备（`.github/workflows/pr-gate.yml` 的
 * 「装 Tauri 的 Linux 系统依赖」），判据**不自己装**：判据去改系统包意味着本地开发者
 * 提交一次就被 sudo 改一次机器，那是错的边界。判据该做的是「缺前提时说人话」——
 * 给出缺哪个包、去哪装，而不是把 pkg-config 的原始噪音（`Package glib-2.0 was not
 * found in the pkg-config search path`）甩给读的人。
 *
 * ⚠️ 为什么这个缺口直到 2026-11 才现形：承重门禁是 #3064 从 CNB 自托管节点（**Windows**，
 * 走 MSVC + WebView2，不需要 glib/webkit）迁到 GA 的 Linux runner 的，迁移后 master 上
 * 418 笔提交里没有一笔碰过 `src-tauri/src/` ⇒ 「桌面壳（改了 src-tauri 才跑）」那一格
 * 在 GA 上**从来没真跑过 cargo test**。第一次真跑（#3562）当场编译失败：cargo 退 101
 * = **编译期**失败（`glib-sys` 找不到 `glib-2.0.pc`），不是断言失败。
 *
 * 探的是 `pkg-config` 能不能找到那几个 `.pc`（`glib-sys` 走的就是 pkg-config，
 * 探测口径与编译期完全同源 —— 探得过就是编得过）。探的是**在不在**，不探版本：
 * 版本由 pkg-config 在编译期按 crate 自己的要求再问一次，那种失败 cargo 的报错里
 * 会点名 crate 与版本要求，不归这一层（少维护一张会漂的版本表 = 少一处出错处）。
 *
 * @param {{
 *   platform?: NodeJS.Platform,
 *   pkgConfigProbe?: (mod: string) => boolean,
 * }} [deps] 全部可注入 —— 用例据此判「缺什么 / 说什么」，不碰真机。
 * @returns {{ missing: string[], hint: string | null }}
 *   `missing` = 探不到的系统库（空数组 = 前提齐了）；`hint` = 给读的人的那句出口。
 */
export function missingLinuxSystemLibs({
  platform = process.platform,
  pkgConfigProbe = defaultPkgConfigProbe,
} = {}) {
  /* Windows / macOS 不走 pkg-config 这一层（Windows 走 MSVC + WebView2，macOS 走系统
   * framework），所以只有 Linux 需要探。 */
  if (platform !== "linux") {
    return { missing: [], hint: null };
  }
  const missing = TAURI_LINUX_PC_MODULES.filter((mod) => !pkgConfigProbe(mod));
  if (missing.length === 0) {
    return { missing: [], hint: null };
  }
  /* 缺哪个点哪个包：模块名是 pkg-config 的叫法、包名是发行版的叫法，两边靠
   * `TAURI_LINUX_PC_PACKAGES` 对上 —— 出口给的是「装哪个包」，不是「装什么你猜」。 */
  const byPackage = new Map();
  for (const mod of missing) {
    const pkg = TAURI_LINUX_PC_PACKAGES[mod];
    if (!pkg) {
      continue;
    }
    byPackage.set(pkg, [...(byPackage.get(pkg) ?? []), mod]);
  }
  const perPackage = [...byPackage]
    .map(([pkg, mods]) => `          ${mods.join(" / ")} → ${pkg}`)
    .join("\n");
  return {
    missing,
    hint:
      `这台机器缺 Tauri 在 Linux 上编译要的系统库：${missing.join(" / ")}。\n` +
      "        （pkg-config 找不到它们的 `.pc` 描述文件 ⇒ cargo 编译到那一层就失败，\n" +
      "         退出码 101 是**编译期**失败，不是断言失败。）\n" +
      "        缺哪个装哪个（模块 → 提供它的 -dev 包）：\n" +
      `${perPackage}\n` +
      "        或者一次装齐（Debian/Ubuntu）：\n" +
      `          sudo apt-get install -y ${[...byPackage.keys()].join(" ")} build-essential`,
  };
}

/**
 * 跑 cargo test。
 *
 * @param {{ platform?: NodeJS.Platform, pkgConfigProbe?: (mod: string) => boolean,
 *   cargoLookup?: () => { path: string | null, probes?: CargoProbe[] },
 *   mode?: "staged" | "base" }} [deps]
 *   全部可注入 —— 用例据此判「缺前提时 cargo 压根没跑」，不碰真机（ISSUE #3572）。
 *   `mode` 决定 Rust 静态面的档位：`base`（平台 PR）跑 clippy，`staged`（本地）默认
 *   deferred 并念出来（ISSUE #5422；clippy 冷编译约 5 分钟，与 §13.5.25 的分档同源）。
 * @returns {{code: number | null, probes?: CargoProbe[], missing?: string[],
 *   phase?: "fmt" | "clippy", warnings?: number,
 *   lint?: ReturnType<typeof runRustLint>["lint"]}}
 *   `code === null` = 找不到 cargo（由调用方给指路），此时**带上探针读数** ——
 *   那一句「找不到」必须说得出探了哪几处。
 *   `missing` = 探不到的系统库（前提没备齐，cargo **没跑**）。
 *   `phase` = 非 0 码来自哪一格（fmt / clippy / 缺省 = cargo test）。
 *   `lint` = Rust 静态面走过的格（只在 cargo test 通过后才出现）。
 */
export function runCargoTest({
  platform = process.platform,
  pkgConfigProbe = defaultPkgConfigProbe,
  cargoLookup = findCargoLookup,
  mode = "staged",
} = {}) {
  const lookup = cargoLookup();
  const cargo = lookup.path;
  if (!cargo) {
    return { code: null, probes: lookup.probes };
  }
  /* 系统库探针在 cargo test **之前**：缺库时 cargo 会退 101，而 101 与「Rust 侧编译
   * 坏了 / 单测红了」同码 ⇒ 光看退出码分不出真因。这一层先把「前提齐不齐」分出来
   * （ISSUE #3572）。
   *
   * ⚠️ 退 **1** 而不是 2：平台侧最终都是红（退 2 会被聚合层归进「没跑起来」那一档，
   * 那一档**只打印标签、不打印判据的输出** ⇒ 真正的原因会整段消失，读的人只看到
   * 「没跑起来」四个字）。这一档必须把「缺哪几个包、去哪装」露出来 ⇒ 只能走「红」
   * 那条路（红步会打判据输出的头 5 行 + 尾 15 行）。归因写在步的那一行里，
   * 不让读的人误以为「Rust 侧代码坏了」（那是「先修再提」那一句管的事）。 */
  const libs = missingLinuxSystemLibs({ platform, pkgConfigProbe });
  if (libs.missing.length > 0) {
    for (const line of (libs.hint ?? "").split("\n")) {
      process.stderr.write(`${line}\n`);
    }
    return { code: 1, missing: libs.missing };
  }
  const prep = materializeCargoTestInputs({ cargo });
  for (const line of prep.lines) {
    process.stdout.write(`${line}\n`);
  }
  if (!prep.ok) {
    return { code: 1 };
  }
  /* `--locked`（#4317）：与 Node 侧 `pnpm install --frozen-lockfile` 同一纪律 ——
   * 改了 Cargo.toml 就必须同批更 Cargo.lock，漂移在门禁当场红，而不是在别人的
   * 下一跑里静默换依赖版本。锁与清单的同步在 #4317 交付时用 `cargo metadata
   * --locked` 实测过。
   * 预算 900s（ISSUE #4601）：文件头自述冷编译 430s，600s 缺省太贴边；cargo
   * 可能走网络拉 crate，挂死不再无限卡住提交。 */
  const r = runGateStep(cargo, ["test", "--locked"], {
    cwd: path.join(ROOT, "src-tauri"),
    stdio: "inherit",
    timeoutMs: 900_000,
  });
  if (r.outcome === "aborted") {
    /* 超时/被杀 = 测量没发生（未校验 ≠ 红）：落 2，不冒充判据红。 */
    process.stderr.write(
      `${abortedAdvice({ label: "cargo test", timeoutMs: r.timeoutMs, signal: r.signal, errorCode: r.errorCode })}\n`,
    );
    return { code: 2 };
  }
  if ((r.status ?? 1) !== 0) {
    return { code: r.status ?? 1 };
  }

  /* Rust 静态面（ISSUE #5422）：fmt 硬闸 + clippy（平台档读数 / 本地 deferred）。
   * 判决顺序与档位口径收在 `shell-gate-rust-lint.mjs`（R5 900 行硬闸；拆法与
   * `shell-gate-cargo.mjs` 同源）。`advice` = 超时/被杀时那一句「未校验 ≠ 红」。 */
  const lint = runRustLint({ cargo, root: ROOT, mode });
  if (lint.advice) {
    process.stderr.write(`${lint.advice}\n`);
  }
  return { code: lint.code, phase: lint.phase, warnings: lint.warnings, lint: lint.lint };
}

/**
 * 壳时效：返回要阻断的消息，或 null（没改壳 / exe 比源码新）。
 *
 * `root` 可传是为了让**判决可被夹具执行**（ISSUE #1356）：此前它被模块级 `ROOT` 钉死，
 * 于是「壳陈旧 ⇒ 阻断」这条传导从来没有用例跑过，规范 §11.10.4 那句「判据由测试锁」
 * 只覆盖得到触发面。比时间戳的逻辑仍然只有 launcher 那一份（§12.18）。
 */
export function freshnessProblem(root = ROOT) {
  const exe = defaultShellExe(root);
  if (!exe) {
    return (
      "改了桌面壳，但检出里根本没有编出来的壳" +
      "（src-tauri/target/{release,debug}/app[.exe] 都不存在）。\n" +
      "        先重编：cd src-tauri && cargo build --release --features custom-protocol\n" +
      "        （feature 不能省：不带它启动页会被导航到 devUrl、资源不内嵌，冷启动必现错误页）"
    );
  }
  const warning = shellStaleWarning(exe, root);
  if (!warning) {
    return null;
  }
  // 判据原文结尾就是「建议重编：<命令>」，这里不再重复一遍，只补上「为什么必须重编」。
  const detail = (warning.split("；建议重编")[0] ?? warning).replace(
    /^正在运行旧版桌面壳/,
    "二进制仍是旧的",
  );
  return (
    `本次提交改了桌面壳，但${detail}。\n` +
    "        窗口配置与启动页是编译期内嵌的，只改源码不重编 = 跑旧二进制（规范 §5 黑屏事故）。\n" +
    "        重编：cd src-tauri && cargo build --release --features custom-protocol"
  );
}

/**
 * 走过的每一格。类型写全而不是 `Record<string, unknown>`：消费方（用例）要拼 `${kind}:${state}`
 * 并按 `kind` 收窄后读 `problem`，`unknown` 会让这些读法在 strict 下报错，
 * 而为了让断言过就地把它们 `as string` 掉，等于把类型的意义丢掉。
 *
 * `freshness` 的 `skipped` 只出现在 `--base` 形态下：平台上没有编出来的壳，
 * 时效判据没有对象（原因见文件头那一段）。
 *
 * `cargo` 的 `missing` 还带 `probes`：探了哪几处、每一处为什么没命中（见
 * `findCargoLookup`）。那句话是「找不到 cargo」唯一的取证面 —— 没有它，拿
 * `CARGO_HOME` 配着工具链的人只能猜（ISSUE #2293）。
 *
 * @typedef {{ kind: "cargo", state: "skipped" | "missing" | "prereq-missing" | "ok" | "failed",
 *   code?: number, probes?: CargoProbe[], missing?: string[],
 *   phase?: "fmt" | "clippy", warnings?: number }
 *   | { kind: "rustfmt", state: "ok" }
 *   | { kind: "clippy", state: "ok" | "warned" | "deferred", warnings?: number }
 *   | { kind: "freshness", state: "ok" | "blocked" | "skipped", problem?: string }} GateStep
 */

/**
 * 判决本体：给定清单，决定这一步的退出码与走过的每一格。
 *
 * 抽成纯入口是**为了可被执行**（ISSUE #1356）—— 旧版把判决写在 `main()` 的 print 语句之间，
 * 于是「cargo 缺失要拦」「cargo 失败就不再判时效」「壳陈旧要拦」「没编出壳要拦」这四条
 * 只能用源码文本断言（`toContain("whichCommand")` 加一段抠源码正则），而**源码文本不是执行记录**
 * （同族事故：#1345 把脚本自己打的 label 当成执行记录、#1350 把陈旧 `$LASTEXITCODE` 当成败）。
 * 形状沿用 `check-dependency-audit.mjs` 的 `runAudit({ cwd, runner, fixtureFile })`：
 * 注入只是让分支可测，出厂行为不变（§12.18，不再发明第二套）。
 *
 * @param {{staged?: string[], root?: string,
 *   cargoRunner?: (options?: {mode?: "staged" | "base"}) => ({
 *     code: number | null, probes?: CargoProbe[], missing?: string[],
 *     phase?: "fmt" | "clippy", warnings?: number,
 *     lint?: ReturnType<typeof runRustLint>["lint"]} | null),
 *   mode?: "staged" | "base"}} [options]
 *   `mode` = `"staged"`（默认，本地那一跳）/ `"base"`（平台侧以 PR diff 为判决面）。
 *   `cargoRunner` 的 `null` = 这台机器上找不到 cargo（≈ `findCargoLookup().path === null`），
 *   它顺带把探针读数交上来，好让调用方那句话能说出「探了哪几处」。
 *   `missing` = 探不到的系统库（Linux 上编 Tauri 的前提没备齐，ISSUE #3572）。
 * @returns {{ exitCode: number, steps: GateStep[] }}
 */
export function runGate({ staged, root = ROOT, cargoRunner = runCargoTest, mode = "staged" } = {}) {
  const { touchesShell, needsCargoTest } = decide(staged ?? []);
  if (!touchesShell) {
    // 没碰壳就什么都不做（这一步不该给普通前端提交加一毫秒）。
    return { exitCode: 0, steps: [] };
  }

  /** @type {GateStep[]} */
  const steps = [];
  if (needsCargoTest) {
    /* `null` 与 `{code: null}` 都收：注入的 runner 可能什么都不给（老形态），
     * 出厂实现给的是后者（它才带得出探针读数）。 */
    const got = cargoRunner({ mode }) ?? { code: null };
    if (got.code === null) {
      steps.push({ kind: "cargo", state: "missing", probes: got.probes });
      /* `--base` 形态（平台侧）：这台机器上没有 cargo ⇒ **这一格没跑起来**（2），
       * 不是「判据判出失败」（1）—— 判据在场、执行者不在，这两件事必须分开说
       * （§13.5.25 的三态口径）。本地形态保持退 1：那边确实该拦住提交。 */
      return { exitCode: mode === "base" ? 2 : 1, steps };
    }
    const code = got.code;
    /* 前提没备齐（缺 Tauri 的 Linux 系统库）：**不是「cargo test 失败」** ——
     * cargo 压根没跑起来，判据判出的是「这台机器编不了」。归因必须分开写，
     * 否则读的人会去修一条根本没跑过的判据（ISSUE #3572）。 */
    if ((got.missing ?? []).length > 0) {
      steps.push({ kind: "cargo", state: "prereq-missing", code, missing: got.missing });
      return { exitCode: code, steps };
    }
    if (code !== 0) {
      steps.push({
        kind: "cargo",
        state: "failed",
        code,
        phase: got.phase,
        warnings: got.warnings,
      });
      // 顺序也是判据：编不过就不再往下判时效 —— 时效消息会把真因（Rust 侧编译/单测坏了）
      // 挤成第二行，而这两笔钱也不该一起花。
      return { exitCode: code, steps };
    }
    steps.push({ kind: "cargo", state: "ok" });
    /* Rust 静态面（ISSUE #5422）：fmt 硬闸、clippy 读数/平台档。注入的 runner 不返回
     * `lint`（老形态）时这三格不出现 —— 既有用例的步骤序列因此不变。 */
    if (got.lint !== undefined) {
      steps.push(...rustLintSteps(got.lint));
    }
  } else {
    steps.push({ kind: "cargo", state: "skipped" });
  }

  /* `--base` 形态：判据比的是「编出来的 exe 比源码旧」，而平台检出里**没有**编出来的
   * 壳（exe 不入库）⇒ 没有可比的对象。硬判的结果是「这个 PR 只要碰了壳就必红」，
   * 而那条红与代码无关 ⇒ 不判，并把「为什么不判」说出来。 */
  if (mode === "base" && !defaultShellExe(root)) {
    steps.push({ kind: "freshness", state: "skipped" });
    return { exitCode: 0, steps };
  }

  const problem = freshnessProblem(root);
  if (problem) {
    steps.push({ kind: "freshness", state: "blocked", problem });
    return { exitCode: 1, steps };
  }
  steps.push({ kind: "freshness", state: "ok" });
  return { exitCode: 0, steps };
}

/**
 * 把 `runGate` 的走格打成人类可读的行（打印只在 `main`，判决不在这里）。
 *
 * 导出是为了让用例能**执行**这句话 —— 归因（「cargo test 失败」vs「cargo test 没跑起来」
 * 缺系统库」）是这一格最贵的一处，抠源码文本断言它等于没锁（§11.10.4）。
 *
 * @param {{ exitCode: number, steps: GateStep[] }} result
 * @returns {{ to: "out" | "err", text: string }[]}
 */
export function linesFor(result, mode = "staged") {
  /** @type {{ to: "out" | "err", text: string }[]} */
  const out = [];
  for (const step of result.steps) {
    if (step.kind === "cargo") {
      if (step.state === "missing") {
        out.push({
          to: "err",
          text:
            `[shell-gate] 找不到 cargo（PATH 与 rustup 的默认安装位都没有）—— 改了 Rust 壳却编不了，等于没验证。\n${probesText(
              step.probes,
            )}        装 Rust 工具链：https://rustup.rs/（或换一台能编壳的机器提交）\n` +
            `        已装却仍探不到时：PATH 里加上 $CARGO_HOME/bin（rustup 默认 <home>/.cargo/bin）${
              mode === "base"
                ? "\n        这一格按「没跑起来」收（退 2）—— 判据在场、执行者不在，不是「判出失败」。"
                : ""
            }`,
        });
      } else if (step.state === "prereq-missing") {
        /* 归因必须与「cargo test 失败」分开：这一格 cargo **压根没跑**，
         * 缺的是编 Tauri 要的系统库。判据不自己装（sudo 改本机是错的边界），
         * 它只把缺哪几个、去哪装念出来（ISSUE #3572）。 */
        out.push({
          to: "err",
          text:
            `[shell-gate] ✗ cargo test 没跑起来：这台机器缺 Tauri 在 Linux 上编译要的系统库` +
            `（${(step.missing ?? []).join(" / ")}）—— 补上它们再跑（上面有安装出口）。\n` +
            `        这不是「Rust 侧代码坏了」：判据判出的是「这台机器编不了」，` +
            `而 cargo 缺系统库时退的是 101（**编译期**失败），与断言失败同码。`,
        });
      } else if (step.state === "failed") {
        /* 失败归因必须分格（ISSUE #5422）：fmt / clippy / cargo test 三件事的出路不同，
         * 一句笼统的「cargo test 失败」会让人去查一条根本没跑过的判据。 */
        const detail =
          rustLintFailureDetail(step) ??
          "cargo test 失败 —— 它是壳侧 #[test] 唯一的执行者，先修再提";
        out.push({
          to: "err",
          text: `[shell-gate] ✗ ${detail}（退出码 ${step.code}）`,
        });
      } else if (step.state === "ok") {
        out.push({ to: "out", text: "  [ok] cargo test" });
      } else {
        out.push({
          to: "out",
          text: "  · 跳过 cargo test（只改了 conf / build.rs / 启动页，Rust 源码没动）",
        });
      }
      continue;
    }
    if (step.kind === "rustfmt" || step.kind === "clippy") {
      out.push(rustLintLine(step));
      continue;
    }
    if (step.state === "skipped") {
      out.push({
        to: "out",
        text:
          "  · 壳时效不判（检出里没有编出来的壳可比 —— 平台侧不编壳，exe 不入库；" +
          "「改了壳必须重编」的对象是本地那个 exe）",
      });
      continue;
    }
    if (step.state === "blocked") {
      out.push({ to: "err", text: `[shell-gate] ✗ ${step.problem}` });
    } else {
      out.push({
        to: "out",
        text: "  [ok] 壳二进制时效（复用 dev-launcher 的 shellStaleWarning 判据）",
      });
    }
  }
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const stagedIdx = argv.indexOf("--staged");
  const baseIdx = argv.indexOf("--base");

  /** @type {string[]} */
  let staged;
  /** @type {"staged" | "base"} */
  let mode = "staged";
  let via = "";

  if (baseIdx !== -1) {
    /* `--base <ref>`：判决面 = 「相对那条基线改了什么」（平台侧那一档）。 */
    mode = "base";
    const baseRef = (argv[baseIdx + 1] ?? "").trim();
    if (!baseRef) {
      console.error(
        "[shell-gate] `--base` 要一条基线（用法：`--base <ref>`）—— 拿不到基线就没有判决面，" +
          "这一格按「没跑起来」收（退 2）。",
      );
      return 2;
    }
    /* ⚠️ 基线（sha / ref）与 `cwd` 必须**同源**：`changedFilesForBaseRef()` 不传 `cwd`
     * 时在**本模块所在的检出**里跑 git，而基线是**平台那一跑**给的 sha —— 两个仓库一凑，
     * 表现是「<sha> 不在本地对象库里」。这条在 #2325 的用例里当场现形（夹具造的仓库里
     * 起 CLI，基线只在那个仓库里）；平台上 `cwd` 就是本检出，行为一字不变。 */
    const got = changedFilesForBaseRef(baseRef, { cwd: process.cwd() });
    if (!got.ok) {
      console.error(`[shell-gate] ${got.reason} —— 这一格按「没跑起来」收（退 2）。`);
      return 2;
    }
    /* 改名的两侧都进面：旧路径上的壳文件被搬走了，也算「这次改了壳」。 */
    staged = [...got.files, ...got.renamedFrom];
    via = `基线 ${baseRef}`;
    /* 平台合成的 merge 提交上，三点 diff 会把「目标分支在基线之后自己落地的改动」
     * 算成本 PR 的（ISSUE #2325）⇒ 能对账就用「这个 PR 真带进来的」那一份，
     * 并把剔掉了谁念出来。对不上账就不动判决面，只把这件事说出来。 */
    const face = reconcileSyntheticMergeFace(baseRef, { cwd: process.cwd() });
    if (face.used) {
      staged = [...face.files, ...face.renamedFrom];
      via = `基线 ${baseRef} 与合成合并提交的父关系对过账`;
      /** @type {string[]} */
      const dropped = face.deduped.filter((f) => SHELL_INPUT_RE.test(f));
      console.log(
        `[shell-gate] 这一跑的检出是平台合成的 merge 提交（首父 ${face.firstParent.slice(0, 8)}）：` +
          `改动面取「首父..HEAD」（${face.files.length} 条），并剔掉基线之后别人自己落地的 ${face.deduped.length} 条${
            dropped.length > 0 ? `（其中壳输入 ${dropped.length} 条：${dropped.join(" ")}）` : ""
          }。`,
      );
    } else {
      console.log(`[shell-gate] 没能对账合成合并提交：${face.why}。照旧按三点 diff 判。`);
    }
  } else if (stagedIdx === -1) {
    staged = dropAdoptedShellInputs(stagedFiles());
  } else {
    // 显式清单（`--staged a b c`）是调试 / 覆写通道，调用方说了算，不过采纳过滤；
    // 只有从暂存区自动推导时，才剔除「原样采纳对方那侧」的壳文件
    // （见 dropAdoptedShellInputs）—— 否则纯前端 PR 只要拉了 master 就被永久拦住。
    staged = argv.slice(stagedIdx + 1);
  }

  const { touchesShell, needsCargoTest } = decide(staged);
  if (!touchesShell) {
    /* 恒绿的那条不许「返回 0 且无输出」（ISSUE #2224 处置方向 3）：平台上这一步
     * 曾经恒绿且一个字都不打 —— 账面全绿，而「改了壳必须重编」与壳内那批
     * `#[test]` 在平台侧一个执行者都没有。 */
    console.log(
      `[shell-gate] 本次没有壳改动（清单 ${staged.length} 条，未命中 src-tauri 的四类壳输入）${
        mode === "base" ? `；改动面来自 ${via}` : ""
      }。`,
    );
    return 0;
  }

  console.log(
    mode === "base"
      ? `[shell-gate] PR 改动面命中 src-tauri 的四类壳输入（${via}），开始判：`
      : "[shell-gate] 暂存改动命中 src-tauri 的四类壳输入，开始判：",
  );
  if (needsCargoTest) {
    console.log("  · cargo test（src-tauri/src/** 有改动）");
  }
  const result = runGate({ staged, mode });
  for (const line of linesFor(result, mode)) {
    if (line.to === "err") {
      console.error(line.text);
    } else {
      console.log(line.text);
    }
  }
  return result.exitCode;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  process.exit(main());
}
