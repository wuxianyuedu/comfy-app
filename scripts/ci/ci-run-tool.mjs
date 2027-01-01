#!/usr/bin/env node
/**
 * ci-run-tool.mjs — 用**垫片名字**起一个本地 CLI，但不经任何宿主 shell（ISSUE #2572）。
 *
 * 用法：`node scripts/ci/ci-run-tool.mjs [--root <目录>] <垫片名> [参数…]`
 *      （例：`… tsc --noEmit`）
 *
 * `--root` 指「去哪个检出找 `node_modules/.bin`」，默认当前仓库根。它是给**用例**留的
 * 位置（夹具树里造一份垫片，判「参数逐字转发 / 退出码转发」这两件而不碰真依赖）——
 * 与 `spawn-shell-scan.mjs --root` 同一个先例。
 *
 * 为什么要这一层：`.cnb.yml` 里有两格原先写的是
 * `node scripts/ci/ci-cp936-exit.mjs -- node_modules/.bin/tsc --noEmit`。
 * `node_modules/.bin/<名字>` 是 pnpm 摆给**宿主 shell** 的垫片（盘上是三个文件：
 * 无扩展名那份给 sh、`.cmd` 只有 cmd.exe 会解释、`.ps1` 只有 PowerShell 会跑），
 * Node 一个都直接起不了 ⇒ `executable-resolve.ts` 的 `commandInvocation` 只能回退去找
 * 同目录那份 `.ps1`，再交 `powershellHost()` 起（带 `-NoProfile -ExecutionPolicy Bypass -File`）。
 * **结果是：起一个项目本地依赖的编译器，链上多了一层 PowerShell 宿主。**
 * 本脚本把那一层去掉：解析出包真身的 JS 入口，然后 `spawn(process.execPath, [入口, …])`
 * —— 与 typedoc / storybook / vitest 那几处同一形态（#2445 / #2453 走通的那条路）。
 *
 * 为什么按**垫片名字**解析而不是按依赖名（这正是 `tsc` 这一格不能照
 * `resolvePackageBinEntry("typescript")` 直接办的原因）：pnpm 摆垫片用的键是 **`bin` 的键**，
 * 本仓 `typescript` 是别名 `npm:@typescript/typescript6@^6.0.2`，它的 `bin` 键叫 `tsc6`；
 * 而 `tsc` 这个名字归另一个包（`@typescript/native`，申报名就叫 `typescript`、7.0.2）。
 * 从依赖名正推会把两份编译器混成一份。口径与实测都写在
 * `package-bin-entry.mjs` 的 `resolveBinEntryByName` 上方。
 *
 * 退码三态（与全仓口径一致）：
 *   · 子进程的退出码原样转发；子进程被信号终止 ⇒ `128 + signum`
 *     （复用 `ci-cp936-exit.mjs` 的 `exitCodeFromTermination`，不在这里再写一份）；
 *   · **解析不到入口 / 连子进程都没起来 ⇒ 退 2**：那是「这一格没跑起来」，
 *     不是「跑了且红」。两者混成一个数，下一次就会有人拿「没跑」当「判过了」。
 * 刻意**不退回 `shell: true`**：`spawn-shell-scan.mjs` 那条判据就在守这件事。
 */
import fs from "node:fs";
import path from "node:path";

import { runGateStep } from "../launcher-core/shell.mjs";

import { exitCodeFromTermination } from "./ci-cp936-exit.mjs";
import { renderTreeReadout, treeIdentity } from "./ci-tree-readout.mjs";
import { resolveBinEntryByName } from "../lib/package-bin-entry.mjs";
import { isFullSha } from "../lib/sha-shape.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const NOT_RUN_EXIT = 2;
const USAGE =
  "用法：node scripts/ci/ci-run-tool.mjs [--root <目录>] <垫片名> [参数…] —— 例：`node scripts/ci/ci-run-tool.mjs tsc --noEmit`\n";

/**
 * 从解析出的入口路径反推包名与版本（读数尽力而为）。
 *
 * `resolveBinEntryByName()` 给出的入口形如 `<root>/node_modules/<pkg>/bin/<名>`
 * （scoped 包的 `<pkg>` 是 `@a/b`，目录层级同样只有一层）⇒ 包根在入口**上两级**。
 * pnpm 顶层那份是符号链接 / junction，从这里读 `package.json` 照样落在真身上；
 * 读不到（夹具树 / 非标准布局）就回 `null`，版本一格省略 —— 读数缺一格
 * 不值得为它把解析写成第二个搜索器。
 *
 * @param {string} entry `resolveBinEntryByName()` 的返回值
 * @returns {string | null} `name@version`，两样都读得到才有
 */
function packageLabelOf(entry) {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(entry, "..", "..", "package.json"), "utf8"),
    );
    const name = typeof manifest.name === "string" ? manifest.name : "";
    const version = typeof manifest.version === "string" ? manifest.version : "";
    return name !== "" && version !== "" ? `${name}@${version}` : null;
  } catch {
    return null;
  }
}

/**
 * 从 `tsc` 的参数里解析出「按哪份 tsconfig 判」（ISSUE #3041 的判决面那一问）。
 *
 * `tsc` 接受 `-p <路径>` / `--project <路径>` / `--project=<路径>`，值可以是**目录**
 * （在里面找 `tsconfig.json`）或**文件**；都不给时用的是 **cwd 的 `tsconfig.json`** ——
 * 这个默认只存在于 tsc 的行为里，日志上看不见，所以「没点名」也要单独说。
 *
 * @param {string[]} args 传给编译器的参数
 * @param {string} cwd 本次调用的工作目录（判决面的解析基准）
 * @returns {{face: string, explicit: boolean}} `face` 是 tsconfig **文件**的绝对路径
 */
function projectFaceOf(args, cwd) {
  let given = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== "string") {
      continue;
    }
    if (a === "-p" || a === "--project") {
      /* 索引访问每次都是独立表达式，`typeof` 判完还要存进局部量才算窄化
       * （`noUncheckedIndexedAccess` 下 `args[i + 1]` 是 `string | undefined`）。 */
      const next = args[i + 1];
      given = typeof next === "string" ? next : "";
      break;
    }
    if (a.startsWith("--project=")) {
      given = a.slice("--project=".length);
      break;
    }
    if (a.startsWith("-p=")) {
      given = a.slice("-p=".length);
      break;
    }
  }
  if (given === null || given === "") {
    return { face: path.join(cwd, "tsconfig.json"), explicit: false };
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const abs = path.resolve(cwd, given ?? "");
  return path.extname(abs) === ".json"
    ? { face: abs, explicit: true }
    : { face: path.join(abs, "tsconfig.json"), explicit: true };
}

/**
 * 剥掉 JSONC 的注释（tsconfig 允许块 / 行注释，本仓主配置全用了）。
 *
 * 必须跳过**字符串字面量**再认注释：`"~/*"` 这种 glob 模式里的 `/*` 是内容不是
 * 注释开头（正则一把梭会把字符串与它的闭合引号一起吃掉，实测主配置当场碎）。
 * 小状态机三态：字符串内 / 块注释 / 行注释 —— 只服务下面的 `include` 读数，
 * 不是一份完整 JSONC 解析器。
 *
 * @param {string} raw tsconfig 文件原文
 * @returns {string} 只剩 JSON 的文本（尾逗号留给调用者处理）
 */
function stripJsoncComments(raw) {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < raw.length) {
    const c = raw[i];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += raw[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      i += 1;
      continue;
    }
    if (c === "/" && raw[i + 1] === "*") {
      const end = raw.indexOf("*/", i + 2);
      i = end === -1 ? raw.length : end + 2;
      continue;
    }
    if (c === "/" && raw[i + 1] === "/") {
      const end = raw.indexOf("\n", i + 2);
      i = end === -1 ? raw.length : end;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * 读判决面文件的 `include` / `exclude` 摘要（读数尽力而为）。
 *
 * tsconfig 是 **JSONC** ⇒ 先剥注释再 parse（`stripJsoncComments()`）；parse 不过
 * 或读不到就回 `null`，日志上只落「内容读不到」—— 这是读数那一格，不是判据，
 * 不许为了读数把 JSONC 写成第二份完整实现。
 *
 * `include` / `exclude` 既可以是数组也可以是**单个字符串**（tsconfig 两种都合法）。
 * 字符串必须原样念出来：只认数组会把它读成「未给」，于是一份明明给了 `include`
 * 的配置在读数里印着 `（未给 ⇒ tsc 默认全收）`（ISSUE #3163 的边角）。
 *
 * @param {string} faceFile `projectFaceOf()` 给出的 tsconfig 文件路径
 * @returns {{include: string | null, exclude: string | null}} 两条 glob 的逗号拼接；
 *   没给（或空数组 / 空串）⇒ 空串，含义分开写（include 空 = 按 tsc 默认全收，
 *   exclude 空 = 不排除）；文件读不到 / parse 失败 ⇒ 两条都 null
 */
function faceGlobsOf(faceFile) {
  try {
    const raw = fs.readFileSync(faceFile, "utf8");
    const noComments = stripJsoncComments(raw);
    const noTrail = noComments.replaceAll(/,(?<tail>\s*[}\]])/g, "$<tail>");
    const parsed = JSON.parse(noTrail);
    const readGlob = (/** @type {unknown} */ value) => {
      if (Array.isArray(value)) {
        return value.length > 0
          ? value.map((/** @type {unknown} */ item) => String(item)).join(", ")
          : "";
      }
      return typeof value === "string" ? value : "";
    };
    return { include: readGlob(parsed.include), exclude: readGlob(parsed.exclude) };
  } catch {
    return { include: null, exclude: null };
  }
}

/**
 * 这棵树当前 `HEAD` 的 sha（读数尽力而为；取不到回 `null`）。
 *
 * @param {string} cwd 本次调用的工作目录
 * @returns {string | null}
 */
function headShaOf(cwd) {
  const res = runGateStep("git", ["rev-parse", "HEAD"], {
    cwd,
    timeoutMs: 30_000,
    echo: false, // 树读数，回显不得混进 stdout
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const sha = String(res.stdout ?? "").trim();
  return isFullSha(sha) ? sha.toLowerCase() : null;
}

/**
 * 树指纹（`HEAD^{tree}`）：合成 merge 与源分支顶端 sha 必然不同，而「判的是不是同一份
 * 内容」只有 tree 说得清（ISSUE #4300 的配方格就是拿它在 GA 侧对账）。
 *
 * @param {string} cwd 本次调用的工作目录
 * @returns {string} 40 位，取不到回空串
 */
function headTreeShaOf(cwd) {
  const res = runGateStep("git", ["rev-parse", "HEAD^{tree}"], {
    cwd,
    timeoutMs: 30_000,
    echo: false,
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const sha = String(res.stdout ?? "").trim();
  return isFullSha(sha) ? sha.toLowerCase() : "";
}

/**
 * 「这一跑读的是哪棵树」的读数（ISSUE #3041 起笔，#5427 补齐三方对账）。
 *
 * 平台 PR 档检出的是**合成合并预览**，`CNB_COMMIT` 才是源分支顶端；GA 的镜像档上
 * `CNB_COMMIT` 根本不注入，于是这条读数过去只能写「非平台检出」—— 把所有 GA 跑都
 * 读成「本地 / 非平台」，读者拿它核 PR 顶端时没有任何抓手（#5427：前一笔提交红、
 * 后一笔已修，而判决面把它读成「PR 的红」）。
 *
 * 三方 sha 与关系的判定全在 `ci-tree-readout.mjs`（纯函数，另有单测），这里只负责
 * 取数：`HEAD` 与 tree 来自本地 git，其余来自环境（`pr-gate.yml` 的配方 step 注入）。
 *
 * @param {string} cwd 本次调用的工作目录（被判的那棵树）
 * @param {Record<string, string | undefined>} env 进程环境
 * @returns {string}
 */
function treeReadoutOf(cwd, env) {
  const head = headShaOf(cwd);
  return renderTreeReadout({
    head: head ?? "",
    tree: head === null ? "" : headTreeShaOf(cwd),
    id: treeIdentity(env),
  });
}

/**
 * 「程序图里有哪些 `.mjs`」的读数（ISSUE #3049）。
 *
 * 主 `tsconfig.json` 的 `allowJs` + `checkJs` 会沿 import 图把**被引到的 `.mjs`** 拉进
 * program —— 这是登记过的分工（§13.5.14.1）：主面对它零容忍（硬闸），`.mjs` 全量面归
 * `tsconfig.scripts.json` 的棘轮。这份通道只存在于 tsc 的 program 行为里，任何配置文件
 * 都读不出来 —— 主跑红在一份 `.mjs` 上时，红行自己是证据，但「这份文件为什么会被判」
 * 仍然要读者自己去推。读数把它念出来，归因就不用再走一遍 #3041 那四条命令。
 *
 * 取数：同一个入口再起一次 `--listFilesOnly -p <判决面>`（只列 program 不做检查），
 * 行里以 `.mjs` 结尾的就是主面里的 JS 模块；`node_modules` 里那部分单独剔出去——
 * 它们是第三方件的形状，不是本仓的通道证据。
 *
 * 只在**主跑红**的时候付这一笔：`--listFilesOnly` 也要起一次编译器（解析整张程序图），
 * 绿跑上没有要归因的红，这笔钱不付。取不到（探针非 0 / 起不来）回 `null` —— 读数缺一格
 * 不值得为它把失败读成判定。
 *
 * @param {string} entry `resolveBinEntryByName()` 解析出的编译器入口
 * @param {string} faceFile `projectFaceOf()` 解析出的 tsconfig 文件路径
 * @returns {{total: number, inRepo: string[]} | null} `total` 是 program 里的 .mjs 总数
 *   （含第三方），`inRepo` 是仓内那部分（剔除 node_modules，保持 tsc 的输出顺序）
 */
function programMjsOf(entry, faceFile) {
  // 程序图探针（--listFilesOnly 也要起一次编译器）：给 120s，只封「挂死不返回」。
  const probe = runGateStep(process.execPath, [entry, "--listFilesOnly", "-p", faceFile], {
    cwd: process.cwd(),
    timeoutMs: 120_000,
    maxBuffer: 64 * 1024 * 1024,
    echo: false, // 文件清单按行解析，回显不得混进 stdout
  });
  if (probe.error || (probe.status ?? 1) !== 0) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const all = String(probe.stdout ?? "")
    .split(/\r?\n/)
    .filter((line) => line.toLowerCase().endsWith(".mjs"));
  return { total: all.length, inRepo: all.filter((line) => !line.includes("node_modules")) };
}

const rest = scriptArgs();
let root = path.resolve(import.meta.dirname, "../..");
if (rest[0] === "--root") {
  const given = rest[1];
  if (typeof given !== "string" || given === "") {
    process.stderr.write(`${USAGE}⚠️ --root 后面要带一个目录。\n`);
    process.exit(NOT_RUN_EXIT);
  }
  root = path.resolve(given);
  rest.splice(0, 2);
}

const [name, ...args] = rest;

if (!name) {
  process.stderr.write(USAGE);
  process.exit(NOT_RUN_EXIT);
}

const entry = resolveBinEntryByName(name, { root });
if (entry === null) {
  /* 话术分两档（ISSUE #2720）：本入口的搜索面是**仓内** `node_modules/.bin`
   * （#2572 的设计面）。解析不到有两种成因，下一动作完全不同——
   *   · 名字在仓内依赖清单里 ⇒ 那才是「没装」，出口 `pnpm install`；
   *   · 名字压根不在仓内（全局 CLI，如 `cnb` 住在 pnpm 全局 bin）⇒ 说「没装」
   *     会把人引去白跑一次 install 并长出「本机跑不了平台」的误判——正确通道是
   *     `ship-exec.mjs` 的 `pnpmInvocation(args, { name })`（经 PowerShell 宿主）。
   * 用 package.json 的依赖声明区分这两档，而不是猜。 */
  let inManifest;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const deps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
    };
    inManifest = Object.hasOwn(deps, name);
  } catch {
    inManifest = false;
  }
  process.stderr.write(
    inManifest
      ? `[ci-run-tool] 解析不到垫片「${name}」指向的包真身入口 —— ` +
          `仓内声明了这个依赖但 \`.bin\` 里没有垫片：要么没装（先 \`pnpm install\`，` +
          `别当成「本机跑不了」），要么 pnpm 换了垫片的写法。` +
          `自查：\`node scripts/lib/package-bin-entry.mjs --by-name ${name}\`\n`
      : `[ci-run-tool] 「${name}」不在仓内 \`node_modules/.bin\` 的面里 —— ` +
          "本入口只管仓内垫片；全局 CLI（cnb 那一族）走 `scripts/ship/ship-exec.mjs` 的 " +
          "`pnpmInvocation(args, { name })`（实测经 PowerShell 宿主起得来），" +
          "不要跑 `pnpm install`——那治不了面外。\n",
  );
  process.exit(NOT_RUN_EXIT);
}

const result = runGateStep(process.execPath, [entry, ...args], {
  stdio: "inherit",
  cwd: process.cwd(),
  // tsc / eslint 是分钟级动作：给足缺省档预算，只封「挂死不返回」。
  timeoutMs: 600_000,
  echo: false, // 本入口的 stdout 会被按行解析（子进程输出即全部读数），回显不得掺入
});

if (result.error) {
  /* `spawnSync` 的 `error` 声明上是 `Error`，真身是 `ErrnoException`（带 `code`）——
   * 这里要的正是那个 `code`（`ENOENT` / `EPERM` 说得清「起不来」是哪一种），所以注解一次。 */
  const err = /** @type {NodeJS.ErrnoException} */ (result.error);
  process.stderr.write(
    `[ci-run-tool] 起不来（${err.code ?? err.name}）：` +
      `${process.execPath} ${entry} ${args.join(" ")} —— ${err.message}\n`,
  );
  process.exit(NOT_RUN_EXIT);
}

/* 读数（读数不改判定，与 `pnpm ship` 阶段 0 那几行同口径）。这一格过去在平台日志里
 * 只留工具名，看不出解析到了哪一份 —— 而本单要防的正是「两份编译器混成一份」。
 * 放在子进程跑完之后，避免抢它前面的输出位置。 */
const pkgLabel = packageLabelOf(entry);
writeStdout(`[ci-run-tool] 实际执行：node ${entry}${pkgLabel ? `（${pkgLabel}）` : ""}\n`);
/* 判决面读数（ISSUE #3041）：编译器那一格过去只念得出二进制，念不出「按哪份 tsconfig
 * 判」—— 平台与本机对同一批报错给出相反读数时（#2990 的六条只在平台显形），第一问
 * 就是「两边判的是不是同一份面」。`tsc` 不带 `-p` 时用的是 **cwd 的 tsconfig.json**，
 * 这件事只存在于 tsc 的默认行为里，日志上看不见 ⇒ 念出来。 */
if (name === "tsc" || name === "tsgo") {
  const face = projectFaceOf(args, process.cwd());
  const globs = faceGlobsOf(face.face);
  const via = face.explicit ? "点名" : "tsc 默认（cwd 的 tsconfig.json）";
  const tail =
    globs.include === null
      ? "；内容读不到"
      : `；include: ${globs.include === "" ? "（未给 ⇒ tsc 默认全收）" : globs.include}` +
        `；exclude: ${globs.exclude === "" ? "（未给）" : globs.exclude}`;
  writeStdout(`[ci-run-tool] 判决面：${face.face}（${via}${tail}）\n`);
  /* sha 读数（ISSUE #3041 跟笔）：判决面只说「按哪份配置判」，不说「按哪一棵树判」；
   * 平台合成合并预览下两者的差别正是行号对不上 PR 顶端的原因 ⇒ 一起念。 */
  writeStdout(`[ci-run-tool] ${treeReadoutOf(process.cwd(), process.env)}\n`);
  /* 程序图读数（ISSUE #3049）：主面对 `.mjs` 的覆盖走的是 allowJs+checkJs 的 import
   * 通道（登记见 §13.5.14.1），它只存在于 tsc 的 program 行为里 —— #3041 的误诊现场
   * 就是照「主面不含 `.mjs`」这句去推的。红跑之后把 program 里的 .mjs 念出来，
   * 「这份报错为什么会被判」就不用再推一遍。绿跑不付这笔（读数跟着归因走）。 */
  if ((result.status ?? 1) !== 0) {
    const mjs = programMjsOf(entry, face.face);
    if (mjs === null) {
      writeStdout(
        "[ci-run-tool] 程序图读数取不到（--listFilesOnly 没跑成）—— 读数缺一格，不影响判定\n",
      );
    } else {
      const shown = mjs.inRepo
        .slice(0, 8)
        .map((line) => line.replaceAll("\\", "/"))
        .join("、");
      const more = mjs.inRepo.length > 8 ? ` … 共 ${mjs.inRepo.length} 份仓内` : "";
      const repoPart = mjs.inRepo.length ? `，仓内：${shown}${more}` : "";
      writeStdout(
        `[ci-run-tool] 程序图里的 .mjs：共 ${mjs.total} 份${repoPart}` +
          `（allowJs+checkJs 经 import 图把被引到的 .mjs 拉进主面，零容忍；` +
          `.mjs 全量面归 tsconfig.scripts.json 的棘轮，见 §13.5.14.1）\n`,
      );
    }
  }
}
process.exit(exitCodeFromTermination(result.status, result.signal));
