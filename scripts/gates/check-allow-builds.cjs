#!/usr/bin/env node
/**
 * 构建脚本批准台账守卫（供 .githooks/pre-commit 的 D 组调用）—— 规范见 docs/standards/13-提交与-code-review.md §13.5.15。
 *
 * ── 立案现场 ──────────────────────────────────────────────────────
 *
 * AGENTS 硬规则 8 写着「新增含 postinstall 构建脚本的依赖：同步更新
 * `pnpm-workspace.yaml` 的 `allowBuilds`，否则非交互模式 `pnpm install` 会 exit 1」，
 * 而这条规则此前**一个执行者都没有**：`allowBuilds` 只在别处被当输入读
 * （`check-deps-freshness.mjs` 拿它判「远端只改了 allowBuilds 这一档」的新鲜度、
 * `check-type-assertion-executor.cjs` 在注释里解释为什么不引 `jsonc-parser`），
 * 没有任何一处判过「某个带构建脚本的依赖到底在不在名单里」。
 *
 * 这条判据值得存在的理由是**故障落点与改动点不同人**：
 *
 *   · 漏登记的那个人当时看不出来 —— 他自己的 `node_modules` 早装好了，
 *     `pnpm install` 在他机器上是增量、甚至直接 short-circuit；
 *   · 第一次复现是在**下一个人**（或另一台检出、另一个容器）跑
 *     `pnpm install --frozen-lockfile` 那一刻，非交互模式遇到未批准的构建脚本
 *     以 `ERR_PNPM_IGNORED_BUILDS` exit 1；
 *   · 表现是「这个仓库装不上依赖」，而按硬规则 26 的口径这会被读成
 *     「环境跑不了门禁」——一条登记疏漏被升级成一次全场排查。
 *
 * 同族先例：`check-app-version.cjs` 守的也是「同一个事实抄在多份清单里、
 * 漏改一处时当场看不出来」。那一处判「三处相等」，这一处判「名单覆盖齐全」。
 *
 * ── 判什么 ────────────────────────────────────────────────────────
 *
 *   ① `pnpm-workspace.yaml` 在，且其中有 `allowBuilds:` 块（块没了 = 名单这一档
 *      整体消失，正是本判据要拦的根状态）；
 *   ② `node_modules/.pnpm` 在（缺了判红，不静默放行 —— 见下面「为什么缺依赖是红」）；
 *   ③ 每一个**已安装且带 `preinstall` / `install` / `postinstall` 的包**，都必须在
 *      `allowBuilds` 里有一条显式条目 —— `true`（批准执行）与 `false`（显式拒绝）
 *      都算已登记，两者都是「有人回答过」。
 *
 * 三点都不是新增语义，而是照 pnpm 自己的判定口径抄的：它按**包名**（不按版本）
 * 批准，非交互模式对**未出现在名单里**的构建脚本直接失败而不是警告。
 *
 * ── 刻意不判的 ────────────────────────────────────────────────────
 *
 *   · **名单里多余的反向条目**（登记了、但当前没有构建脚本的包）。实测本仓 11 个条目里
 *     8 个属于这类，且其中一半是**故意**的：`better-sqlite3` 显式 `false` 的理由写在
 *     `pnpm-workspace.yaml` 里（v13 改成随包附带 prebuilds，仍带 `gypfile` 会触发一次
 *     必然失败的 `node-gyp rebuild`），`@prisma/*` 是给可选 peer 的覆盖留的位。
 *     反向判红会把这两种正当形态一起打成违规 —— 那是「误报一片」，不是收紧判据。
 *   · **该不该批准**（`true` 还是 `false`）：那是发布/构建判断，与硬规则 8 那句
 *     「同步更新名单」不是同一件事（§12.18：不再为此写一个启发式扫描器）。
 *   · **版本粒度**：pnpm 按名字批准，所以同名多版本共享一条条目是既定语义，不判。
 *
 * ── 为什么读 `node_modules` 而不是 lockfile 或 registry ────────────
 *
 *   · `pnpm-lock.yaml` 不带 `scripts` 字段（它记解析结果与完整性，不记生命周期），
 *     从它推「有没有 postinstall」要引第二份数据源；
 *   · 问 registry 要网络 —— 与本仓判定型入口的「零网络」口径相反
 *     （同 `check-deps-freshness.mjs` 那句「判据自身不做网络请求」）；
 *   · `node_modules/.pnpm/<条目>/node_modules/<包>/package.json` 是**已经装出来的事实**，
 *     与 pnpm 判定构建脚本时读的是同一份输入，不存在「判据与工具看不同来源」的缝。
 *
 * 但**锁文件仍要读** —— 读的是**另一个问题**：「这个包还在不在当前依赖图里」
 * （ISSUE #3523）。pnpm 12 在「移掉一个依赖」之后**不回收虚拟 store 里那个条目的目录**：
 * 磁盘上留着上一份依赖图的条目，而名单（`allowBuilds`）是按**当前**依赖图维护的。
 * 两者不对齐，判据就会把「曾经装过、现在不在图里」的包当成已安装的依赖 ⇒
 * 一次「移掉一个带构建脚本的依赖」的提交在本地被判红，而平台流水线（全新检出）是绿的。
 * 所以扫描面收窄成「**当前依赖图里**、且**已装出来**的包」：生命周期脚本问磁盘，
 * 归属问锁文件（`pnpm-lock.yaml` 的 `packages` 段就是当前依赖图的解析结果）。
 *
 * 代价：一次全量 `package.json` 读取（实测本仓 1379 个安装条目、亚秒级），
 * 且**只在本地钩子里跑** —— 它不需要 CI 兜底（流水线已随 ISSUE #623 删除，
 * 见 §13.5.12 那句「判据在场但没有执行者」正是本档要防的形态）。
 *
 * ── 为什么「缺依赖」是红而不是跳过 ────────────────────────────────
 *
 * 硬规则 26 已经定过调：`node_modules` 缺失只表示**还没装**，不表示「本机跑不了判据」。
 * 把「读不到扫描面」写成静默 `exit(0)`，判据会在「一份输入都没读」的情况下报绿 ——
 * 那比崩掉更坏（同 `gate-scan-read.cjs` 头部那句口径）。所以这里判红，
 * 并把出口直接写成那一条命令。
 *
 * ── hoisted 层不是 store 条目（ISSUE #3269） ──────────────────────
 *
 * `node_modules/.pnpm/node_modules` 是 pnpm 的 hoisted 虚拟目录：里面全是指向
 * `.pnpm/<条目>/node_modules/<包>` 的符号链接，而且**从安装完成起**就没有自己的
 * `node_modules` 子目录。此前 `collectInstalledPackages()` 把它当成一条 store 条目，
 * 读 `<它>/node_modules` 必然失败 ⇒ 每跑一次都稳定报「另有 1 个条目在扫描期间消失
 * （工作区并发变更）」，而工作区其实完全静止。判据要数的是
 * `.pnpm/<条目>/node_modules/<包>/package.json`，这一层本来就不该进 `entries`。
 *
 * 排掉它之后，`unread > 0` 只剩「这一轮真的有包目录没读到」这一种形状 —— 那可能让
 * 一个带 postinstall 的包躲过对账，按 §13.6.3「判据读不到 ≠ 判过了且没问题」以
 * `exit 2` 收口，不冒充「覆盖了全部」。共用件 `gate-scan-read.cjs` 的条目级消失语义
 * 是「那个条目已不在、不可能承载违规」；本判据的输入面是**枚举出来的包目录**，
 * 一个目录读不到与「一份源码文件被删」不同形，所以这一格收紧只落在判据自己身上：
 * 不改共用件、不改其他判据的读数，也不改 `vanishedNote()` 的话术。
 *
 * ── 读到了但读不成：输入不可信（ISSUE #3274） ─────────────────────
 *
 * 第三种「没读成」：文件在、字节读到了，但内容不是合法 JSON（或不是对象）——
 * 安装被中断写了一半、盘上损坏都可能长这样。此前 `scriptBearingPackage()` 解析
 * 失败返回 `null`，与「无站点」同形 ⇒ 调用处 `continue`，既不计 `unread` 也不进
 * `problems`，照旧「✅ 覆盖了全部」+ exit 0。那一支恰好可能带 postinstall。
 * 现在这一支单独计 `untrusted`，与 `unread` 同口径以 exit 2 不给结论
 * （§13.6.3），但话术各念各的：`vanishedNote()` 的「扫描期间消失（工作区并发
 * 变更）」对解析失败不成立 —— 解析失败时工作区可能完全静止。
 *
 * ── 为什么是条件触发（`--staged`），而不是每次提交都扫 ──────────
 *
 * 一次全树扫描 4.5s，而**能让「带构建脚本的依赖」发生变化的输入只有三个文件** ——
 * `package.json`（直接依赖）、`pnpm-lock.yaml`（解析结果，传递依赖的新版本可能新带
 * 一个 postinstall）、`pnpm-workspace.yaml`（名单自己）。只改文档 / 只加碎片 /
 * 只动 `src/` 的那一类提交，扫多少遍结论都一样。
 *
 * 这与本仓既定的口径同源（ISSUE #1747：D 组里全库扫描的两步按输入面跳过；
 * §13.5.12 那条「无条件挂上昂贵的判据 ⇒ 所有人开始 `--no-verify` ⇒ 判据归零」）。
 * 跳过时**打印理由**（与「扫过之后没问题」在输出上可分，不伪造绿），读不到暂存清单
 * 走 `exit 2` 而不是冒充「未触及」—— 两件事都由共用短路器
 * `gate-scan-read.cjs` 的 `skipUnlessStagedTouches()` 一处实现，本脚本不另写一份。
 *
 * **为什么「只在依赖面判」不是把判据松掉**：带构建脚本的包只能从那三个文件进来，
 * 所以触发条件与违规的可能来源**是同一批文件**；而存量实测为 0（1377 个安装条目里
 * 只有 3 个带构建脚本、全部已登记），没有历史欠账被留在跳过档里。日后若依赖面
 * 之外冒出了新站点，把输入加进 `DEPENDENCY_DECLARATION_FILES` 即可 —— 那份清单
 * 收在 `dependency-face.mjs` 一处，本脚本 import 它而不是抄第二份（§12.12）。
 *
 * 用法：
 *   node scripts/gates/check-allow-builds.cjs            # 全量判（手动 / 合并前那一跳）
 *   node scripts/gates/check-allow-builds.cjs --staged   # 只在本次提交动了依赖面时判
 * 退出码：0 = 名单覆盖齐全（或未触及依赖面而跳过）；1 = 有带构建脚本的依赖未登记，
 * 或扫描面读不到；2 = `--staged` 下读不到暂存清单，或扫描中真有条目没读到，
 * 或读到的 package.json 内容不可信（解析失败 / 不是对象）
 * （判据没跑成 / 没给结论，都不冒充跳过或「已覆盖」）。
 */
const path = require("node:path");
const {
  dirExists,
  readForScan,
  readdirForScan,
  skipUnlessStagedTouches,
  vanishedNote,
} = require("./gate-scan-read.cjs");
/* 「动了哪些文件算动了依赖面」只有那一处定义：`dependency-face.mjs` 的导出。
   为什么不在这里抄第二份三文件清单 —— 抄的那份不会跟着长，将来清单加第四项时本判据
   静默漏判（§12.12 说的「漂开的形态是静默的」）。为什么也不直接 import
   `check-deps-freshness.mjs`：那份判据的模块图带着 `lockfile/lock-diff.mjs`、
   `launcher-core/worktree.mjs` 一串下游，为一个常量拖进整条链，代价落在门禁自测的
   临时工作区上（少拷一个就是 `ERR_MODULE_NOT_FOUND`，读起来像被测判据坏了）。 */
const { DEPENDENCY_DECLARATION_FILES } = require("../lib/dependency-face.mjs");
/* 锁文件解析器：`scripts/lockfile/lock-diff.mjs` —— **本仓已有的那一份**，不是新写一个。
 * 为什么复用它（§12.18「写之前先查」）：① 它已经把 pnpm 12 的「两份 YAML 文档」形态处理好了
 * （仓库里的 `pnpm-lock.yaml` 头一份文档描述 pnpm 自身的二进制，`stripBundledSection()`
 * 剥掉它）；② 它**零依赖**（不引 yaml 解析器，standalone 产物里也不带第三方解析器）；
 * ③ 本判据的文件头刻意不引 `yaml`（那是给「`键: 值` 一行一条 + 整行注释」那种窄形状用的），
 * 而锁文件是**大而嵌套**的 —— 手抄一份解析器就是 §12.12 说的那份孪生对。
 * `.cjs` 里 `require()` 一个 `.mjs` 是本仓既有的写法（`ci-log.mjs` / `dependency-face.mjs`
 * / `changed-scope.mjs` 都是这一路）。 */
const { parseLockfile } = require("../lockfile/lock-diff.mjs");

const ROOT = path.resolve(__dirname, "../..");
const WORKSPACE_FILE = path.join(ROOT, "pnpm-workspace.yaml");
/** 当前依赖图的权威源：锁文件的 `packages` 段（ISSUE #3523）。 */
const LOCKFILE = path.join(ROOT, "pnpm-lock.yaml");
const PNPM_DIR = path.join(ROOT, "node_modules", ".pnpm");
/** pnpm 的 hoisted 虚拟目录名：它是 `.pnpm/` 下的一个目录，不是 `<name>@<ver>` 那种 store 条目。 */
const HOISTED_DIR = "node_modules";
/** pnpm 会为其执行（或据其拒绝）的生命周期脚本 —— 顺序照 pnpm 自己的调用序。 */
const LIFECYCLE_SCRIPTS = ["preinstall", "install", "postinstall"];

/* ── 名单：`pnpm-workspace.yaml` 的 allowBuilds 块 ─────────────────── */

/**
 * 解析 `allowBuilds:` 块的键集合。
 *
 * 为什么手写这二十行而不是引 `yaml` / `js-yaml`：本判据每次提交都跑，多一条依赖
 * 就要给 `allowBuilds` 自己记一笔（这正是它判的那件事），而块形态只有
 * 「`键: 值` 一行一条 + 整行注释」两种 —— 判据口径足够窄（同
 * `check-type-assertion-executor.cjs` 里 `blankJsonComments()` 的取舍理由）。
 * 只取**键集合**：`true` / `false` 都算已登记，本判据不判取值。
 *
 * @param {string} text 文件正文
 * @returns {{keys: Set<string>, blockFound: boolean}}
 */
function readAllowBuildsKeys(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^allowBuilds:\s*$/.test(l));
  if (start === -1) {
    return { keys: new Set(), blockFound: false };
  }

  const keys = new Set();
  for (const line of lines.slice(start + 1)) {
    // 块结束：遇到第一条「顶到行首」的非空行（下一个顶层键或注释）。
    if (/^\S/.test(line)) {
      break;
    }
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const matched = /^"?(?<name>[^":]+)"?\s*:/.exec(trimmed);
    if (matched) {
      keys.add(matched.groups?.["name"]?.trim() ?? "");
    }
  }
  return { keys, blockFound: true };
}

/* ── 扫描面：已安装且带生命周期脚本的包 ──────────────────────────── */

/**
 * 列出 `node_modules/.pnpm` 下每个包**自己**的 `package.json` 位置。
 *
 * pnpm 的隔离布局里，`.pnpm/<name>@<ver>/node_modules/` 同时放着两样东西：
 * 这个包**本体**（真实目录）与它的依赖（指向别的条目的符号链接）。所以
 * `isSymbolicLink()` 的条目一律跳过 —— 顺着链接读会把同一个包按依赖边数
 * 重复读几十遍（实测会走到上万次读取），而判据要的是「装了哪些包」，不是「图有几条边」。
 *
 * ISSUE #3269：`.pnpm/node_modules` 是 pnpm 自己的 hoisted 虚拟目录，不是
 * `<name>@<ver>` 条目 —— 它里面全是指向真实条目的符号链接，而且从安装完成起
 * 就没有 `node_modules` 子目录。把它算进 `storeDirs` 会让下面那次 `readdirForScan`
 * 每跑一次稳定 ENOENT ⇒ 稳定「消失 1 条」。这一层不进扫描面，真包在各自条目下
 * 已经被数过一遍，不会因此少判。
 *
 * @returns {{entries: Array<{name: string, absPath: string}>, vanished: number}}
 */
function collectInstalledPackages() {
  const entries = /** @type {Array<{name: string, absPath: string}>} */ ([]);
  let vanished = 0;

  const storeDirs = readdirForScan(PNPM_DIR);
  if (storeDirs === null) {
    return { entries, vanished: vanished + 1 };
  }

  for (const storeDir of storeDirs) {
    if (!storeDir.isDirectory()) {
      continue;
    }
    if (storeDir.name === HOISTED_DIR) {
      continue;
    }
    const inner = readdirForScan(path.join(PNPM_DIR, storeDir.name, "node_modules"));
    if (inner === null) {
      vanished += 1;
      continue;
    }
    for (const item of inner) {
      if (item.isSymbolicLink()) {
        continue;
      }
      const full = path.join(PNPM_DIR, storeDir.name, "node_modules", item.name);
      if (!item.isDirectory()) {
        continue;
      }
      if (!item.name.startsWith("@")) {
        entries.push({
          name: item.name,
          absPath: path.join(full, "package.json"),
        });
        continue;
      }
      // 作用域包：`@scope` 这层是目录，包名是 `@scope/<名字>`。
      const scoped = readdirForScan(full);
      if (scoped === null) {
        vanished += 1;
        continue;
      }
      for (const child of scoped) {
        if (child.isSymbolicLink() || !child.isDirectory()) {
          continue;
        }
        entries.push({
          name: `${item.name}/${child.name}`,
          absPath: path.join(full, child.name, "package.json"),
        });
      }
    }
  }
  return { entries, vanished };
}

/**
 * 从一份 `package.json` 正文里挑出真正会执行的生命周期脚本。
 *
 * 空串不算：`"postinstall": ""` 这类残留不执行任何东西，pnpm 也不会为它要求批准 ——
 * 把它算成站点就是误报。
 *
 * 三态（ISSUE #3274）：解析失败 / 解析出来不是对象 ⇒ `"untrusted"`（字节读到了
 * 但内容不可信，调用方必须计数，不许当「无站点」跳过）；合法对象但没有生命周期
 * 站点 ⇒ `null`；有站点 ⇒ 包信息对象。
 *
 * @param {string} raw 文件正文（消失的那一路由调用方处理）
 * @returns {{name: string, version: string, scripts: string[]} | null | "untrusted"}
 */
function scriptBearingPackage(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // 装出来的 package.json 读到了字节却解析不了 —— 输入不可信。它与「扫描期间
    // 消失」不同形（readForScan() 已经把字节交回来了），也与「无站点」不同形：
    // 那份坏内容里可能正好藏着一条 postinstall，跳过它等于凭空判绿。
    return "untrusted";
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return "untrusted";
  }
  const scripts = parsed.scripts;
  if (!scripts || typeof scripts !== "object") {
    return null;
  }
  const hits = LIFECYCLE_SCRIPTS.filter(
    (key) => typeof scripts[key] === "string" && scripts[key].trim() !== "",
  );
  if (hits.length === 0) {
    return null;
  }
  if (typeof parsed.name !== "string" || parsed.name.trim() === "") {
    return null;
  }
  return {
    name: parsed.name.trim(),
    version: typeof parsed.version === "string" ? parsed.version : "未知版本",
    scripts: hits,
  };
}

/**
 * 当前依赖图里的包身份（`name@version`）集合 —— 读锁文件的 `packages` 段。
 *
 * **为什么需要它**（ISSUE #3523）：pnpm 12 在「移掉一个依赖」之后**不回收虚拟 store
 * 里那个条目的目录** —— 磁盘上留着上一份依赖图的条目（实测：`@storybook/nextjs`
 * 整条 webpack 链移走之后，`node_modules/.pnpm/core-js-pure@3.51.0/` 还在），
 * 而名单（`allowBuilds`）是按**当前**依赖图维护的。不把两者对齐，判据就会把
 * 「曾经装过、现在不在图里」的包当成已安装的依赖 ⇒ 一次「移掉一个带构建脚本的依赖」
 * 的提交在本地被判红，而平台流水线（全新检出、没有残留）是绿的 —— 同一份代码、
 * 两台机器两个结论。
 *
 * **权威源是锁文件**：`pnpm-lock.yaml` 的 `packages` 段就是当前依赖图的解析结果
 * （`parseLockfile()` 已经把 pnpm 自举段剥掉 —— 那份文件是**两份** YAML 文档，
 * 头一份描述 pnpm 自身的二进制）。
 *
 * **粒度是 `name@version`**：pnpm 按名字批准，同名多版本共享一条 `allowBuilds` 条目；
 * 但归属要按版本判 —— 磁盘上留着 `foo@1.0.0` 而锁文件里是 `foo@2.0.0` 时，
 * 前者是残留、后者才是当前依赖。
 *
 * 键要**剥掉 peer 尾巴**（ISSUE #3533）：pnpm 12 的锁文件键带 peer 依赖括号，
 * 如 `esbuild@0.25.0(unrs-resolver@1.15.0)`，而磁盘上装出来的 `package.json`
 * 版本是裸的 `esbuild@0.25.0` —— 原样比对永远对不上，**在图里的现行依赖**会被
 * 误判成 store 孤儿：只落进「另有 N 个已不在图里」的提示档、不参与对账。
 * 一次「移掉带构建脚本的依赖」或陈旧检出（`node_modules` 与锁文件错位）正好
 * 暴露成误报：门禁绿了、该包的构建脚本却从没被对过。剥尾巴只放宽「同一包
 * 在图里」这一问，不放过「同名异版本」的残留判别。
 *
 * @returns {Set<string> | null} 锁文件不在 / 读不到 / 解析不出 `packages` 段 ⇒ `null`
 *   （**没有输入可判归属**：此时按「不做归属过滤」处理，见调用点 —— 那个方向是
 *   **误红**而不是**误绿**，详见调用点那段注释）
 */
function readGraphPackageIds() {
  try {
    const raw = readForScan(LOCKFILE);
    if (raw === null) {
      return null;
    }
    const parsed = parseLockfile(raw);
    const section = parsed.sections.get("packages");
    const ids = new Set();
    if (section) {
      for (const key of section.keys.keys()) {
        ids.add(key.replace(/\(.*\)$/, ""));
      }
    }
    return ids.size > 0 ? ids : null;
  } catch {
    /* 读不动（权限 / 是目录）或解析不动：归属这一问没输入。
     *
     * 共用读取那份只对 ENOENT 降级、其余照原样冒出去（它那层要防的是
     * 「扫描面读不到被静默放行」）；这里把它收成「没有归属输入」，
     * 因为那一格的后果是**误红**而不是**误绿**（见调用点那段注释）。 */
    return null;
  }
}

/* ── 判定 ────────────────────────────────────────────────────────── */

/* `--staged`：没动依赖面就跳过（省下那一次全树扫描），并打印理由让「跳过」与
   「扫过之后没问题」可分辨。共用短路器自己处理「读不到暂存清单 ⇒ exit 2」，
   不会把「判据没跑成」冒充成「未触及」。 */
if (process.argv.includes("--staged")) {
  skipUnlessStagedTouches({
    roots: [...DEPENDENCY_DECLARATION_FILES],
    tag: "[allow-builds]",
    root: ROOT,
    what: "依赖面",
  });
}

const problems = [];
let scanned = 0;
let unread = 0;
let untrusted = 0;
const untrustedPaths = /** @type {string[]} */ ([]);
const bearing = [];
/**
 * store 孤儿：磁盘上还在、但**已不在当前依赖图里**的带构建脚本的包
 * （ISSUE #3523）。它们不参与对账 —— 见 `readGraphPackageIds()` 那段说明。
 * @type {string[]}
 */
const orphans = [];

/** @param {{name:string, absPath:string}} entry @param {Set<string>} keys @param {Set<string>|null} graphIds @param {Set<string>} seenNames */
function scanInstalledEntry(entry, keys, graphIds, seenNames) {
  scanned += 1;
  const raw = readForScan(entry.absPath);
  if (raw === null) {
    unread += 1;
    return;
  }
  const found = scriptBearingPackage(raw);
  if (found === "untrusted") {
    untrusted += 1;
    untrustedPaths.push(path.relative(ROOT, entry.absPath));
    return;
  }
  if (found === null) {
    return;
  }
  /* 归属先判、去重后判：同名多版本里可能一个在图里、一个是残留 ——
     先按名字去重会把**在图里**的那一个一起跳掉（`seenNames` 只记名字）。 */
  const id = `${found.name}@${found.version}`;
  if (graphIds && !graphIds.has(id)) {
    orphans.push(id);
    return;
  }
  if (seenNames.has(found.name)) {
    return;
  }
  seenNames.add(found.name);
  bearing.push(found);
  if (keys.has(found.name)) {
    return;
  }
  problems.push(
    `「${found.name}@${found.version}」带 ${found.scripts.join(" / ")} 构建脚本，` +
      `但 pnpm-workspace.yaml 的 allowBuilds 里没有它（AGENTS 硬规则 8）。\n` +
      `    后果不在这次提交里：下一个人（或另一台检出、另一个容器）跑非交互的\n` +
      `    \`pnpm install --frozen-lockfile\` 会以 ERR_PNPM_IGNORED_BUILDS exit 1。\n` +
      `    出路：在 allowBuilds 里显式写 "${found.name}": true（它确实需要被编译 / 下载产物）\n` +
      `    或 false（不需要，并写一句为什么）—— 两种都算回答过，漏答才是问题。`,
  );
}

if (dirExists(WORKSPACE_FILE)) {
  const workspaceText = readForScan(WORKSPACE_FILE);
  if (workspaceText === null) {
    problems.push("pnpm-workspace.yaml 在扫描期间消失了，重新跑一次即可。");
  } else {
    const { keys, blockFound } = readAllowBuildsKeys(workspaceText);
    if (!blockFound) {
      problems.push(
        "pnpm-workspace.yaml 里没有 `allowBuilds:` 块。名单整档消失之后，" +
          "任何一个带构建脚本的依赖都会让别人的 `pnpm install --frozen-lockfile` " +
          "以 ERR_PNPM_IGNORED_BUILDS 失败（AGENTS 硬规则 8）。",
      );
    }

    if (dirExists(PNPM_DIR)) {
      const collected = collectInstalledPackages();
      unread += collected.vanished;
      const seenNames = new Set();
      /* 当前依赖图（锁文件的 `packages` 段）。读不到 ⇒ 不做归属过滤。
       *
       * **为什么「读不到就不过滤」是安全的方向**：过滤漏掉一个真依赖 ⇒ 判绿 ⇒
       * 别人的安装会炸（**误绿**）；不过滤而把一个残留算进来 ⇒ 判红 ⇒
       * 只是让人多清一次目录（**误红**）。这一格宁可误红也不误绿。 */
      const graphIds = readGraphPackageIds();
      for (const entry of collected.entries) {
        scanInstalledEntry(entry, keys, graphIds, seenNames);
      }
    } else {
      problems.push(
        `读不到 ${path.relative(ROOT, PNPM_DIR)} —— 依赖还没装（不是「本机装不了」，` +
          "见 AGENTS 硬规则 26）。先跑 `pnpm install --frozen-lockfile` 再提交，" +
          "否则这一步没有输入可判。",
      );
    }
  }
} else {
  problems.push(
    `读不到 pnpm-workspace.yaml（${path.relative(ROOT, WORKSPACE_FILE)}）。` +
      `本判据的名单在那一份文件里 —— 它不在，判据就没有输入，跳过等于报绿。`,
  );
}

/**
 * 把「store 孤儿」念出来（ISSUE #3523）。
 *
 * 为什么念：它们**不参与**对账（判据只判当前依赖图里的包），但它们是**磁盘上真实的
 * 残留** —— 下一个人看到「本地判据绿了、而某个包明明带 postinstall 却没进名单」时，
 * 这一行就是那句话的答案。不念的话，那份残留就完全不可见（判据绿了、它还在那儿）。
 *
 * 为什么只念带构建脚本的那些：没有生命周期脚本的残留不影响任何安装行为，
 * 念出来只是噪音（一次移掉一条 webpack 链能留下几十个这样的目录）。
 *
 * @returns {void}
 */
function printOrphans() {
  if (orphans.length === 0) {
    return;
  }
  const unique = [...new Set(orphans)].sort();
  console.log(
    `\n  ℹ️ 另有 ${unique.length} 个带构建脚本的包**已不在当前依赖图里**（store 残留，` +
      "pnpm 移掉依赖后不回收虚拟 store 的条目目录）—— 不参与上面的对账：",
  );
  for (const id of unique.slice(0, 10)) {
    console.log(`     · ${id}`);
  }
  if (unique.length > 10) {
    console.log(`     ……另有 ${unique.length - 10} 个`);
  }
  console.log(
    "     它们不会让别人的 `pnpm install --frozen-lockfile` 失败（不在依赖图里 ⇒ 不会被装）；\n" +
      "     要清掉：先 `pnpm deps:prune --dry-run` 看清单，再 `pnpm deps:prune` 收掉\n" +
      "     （别手工删目录，也别整棵重装 —— 入口见规范 §12.20）。",
  );
}

/* ── 三态结论（ISSUE #3269 / #3274） ───────────────────────────────
   排掉 hoisted 层之后，`unread > 0` 只剩「这一轮真有包目录 / package.json 没读到」
   这一种形状；`untrusted > 0` 是另一族：字节读到了但内容不可信（解析失败 /
   不是对象）。两族都可能让一个带 postinstall 的包躲过对账，此时那句
   「覆盖了全部」是伪证。§13.6.3「判据读不到 ≠ 判过了且没问题」⇒ 这一格
   优先于绿、以 exit 2 不给结论；已经读到的违规事实照旧列出，不因为「没读全」
   被吞掉（exit 2 与 exit 1 一样会挡住提交）。两族话术各念各的：vanishedNote()
   的「扫描期间消失（工作区并发变更）」对解析失败不成立。 */
if (unread > 0 || untrusted > 0) {
  if (unread > 0) {
    console.error(vanishedNote(unread).trim());
  }
  if (untrusted > 0) {
    console.error(
      `\n⚠️ 另有 ${untrusted} 份 package.json 读到了字节但内容不可信` +
        "（JSON 解析失败或不是对象）：",
    );
    for (const p of untrustedPaths) {
      /* 路径统一成 `a/b/c` 形状再出口：Windows 的 `path.relative` 给反斜杠，
       * 断言与读数都按 POSIX 比对（同 tw4 用例 `namesFile` 的口径）。 */
      console.error(`  · ${p.replaceAll("\\", "/")}`);
    }
    console.error(
      "  文件在原地、字节也读到了，坏的是内容本身（安装被中断 / 产物损坏）——\n" +
        "  里面可能正好藏着一条构建脚本，跳过它等于凭空判绿。",
    );
  }
  if (problems.length > 0) {
    console.error("\n❌ 已经读到的那部分输入里，另有以下违规：");
    for (const problem of problems) {
      console.error(`  · ${problem}`);
    }
  }
  console.error(
    `\n  本轮扫了 ${scanned} 个安装条目、判到 ${bearing.length} 个带构建脚本的依赖，` +
      "但上面那几份输入没读到或读不成。\n" +
      "  ⚠️ allowBuilds 判据这一轮没跑全 —— 按 §13.6.3 不给结论（exit 2）：" +
      "既不判绿、也不判红，更不冒充「覆盖了全部」。\n" +
      "  出口：重跑一次；若稳定复现，先 `pnpm install --frozen-lockfile` 把 node_modules 修好。",
  );
  printOrphans();
  process.exit(2);
}

if (problems.length > 0) {
  console.error("❌ 依赖构建脚本与 allowBuilds 未对账：");
  for (const problem of problems) {
    console.error(`  · ${problem}`);
  }
  console.error(`\n  本轮扫描 ${scanned} 个安装条目，其中 ${bearing.length} 个带构建脚本。`);
  printOrphans();
  process.exit(1);
}

console.log(
  `✅ allowBuilds 覆盖了全部带构建脚本的依赖：${bearing.length} 个（扫了 ${scanned} 个安装条目）`,
);
printOrphans();
process.exit(0);
