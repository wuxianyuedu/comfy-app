/**
 * 探针要改真实入库文档 ⇒ 搬进一次性 `git worktree` 克隆隔离（ISSUE #2665），真实树一次不被写。vitest 按文件
 * 并行，`comment-language.test.ts` 等并发读者会读到探针中间态（#2593 只修好还原一侧）。建不出来必须抛，不许
 * 静默退回真实树；不建 node_modules junction，带依赖件先读 base-check.mjs 的「先摘 junction 再删 worktree」。
 *
 * 文档引用判据的探针只需要读文档、断言点名脚本/用例在盘，不必把 8 千多份文件全检到临时盘：
 * `DOC_GATE_PROBE_SPARSE` 只物化与判据有关的目录与源文件（约 1.7 千份），显著降低单棵树成本。
 * 探针同时登记在进程级兜底清单里：超时打断 `finally` 时 `afterEach` 可调 `disposeActiveProbeTrees()`，
 * 进程退出也会再清一遍，避免 `%TEMP%` 留下 `doc-probe-tree-*` 与 `git worktree list` 幽灵条目。
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

/** 一份一次性克隆：`dir` 是它的工作树根，`dispose()` 注销它。 */
export type ProbeTree = {
  /** 覆盖进克隆的那些相对路径（带状态前缀）。出问题第一个该看的就是这份清单。 */
  carried: Array<string>;
  dir: string;
  dispose: () => void;
};

/** 与「建树 + 跑判据」成本匹配的显式测试预算；超时读数与断言失败是两种形态。 */
export const PROBE_TREE_TIMEOUT_MS = 120_000;

/** 稀疏检出：整目录 + 点名文件；`ensureDirs` 只保证目录存在（存在性判据要求）。 */
export type ProbeTreeSparse = {
  dirs?: ReadonlyArray<string>;
  ensureDirs?: ReadonlyArray<string>;
  files?: ReadonlyArray<string>;
};

/**
 * 文档引用判据探针的检出面：docs 读正文、scripts/tests/tools/src-tauri 供执行与路径存在性，
 * 再加 `doc-facts` / 布局判据点名的 src 源文件。`src` 其余与 `changelog.d` 只留一份占位
 * 文件满足目录存在性，不整目录检出（重目录）。
 */
export const DOC_GATE_PROBE_SPARSE: ProbeTreeSparse = {
  dirs: ["docs", "scripts", "tests", "tools", "src-tauri", ".githooks"],
  files: [
    "src/env.js",
    "src/lib/comfyui/reaper.ts",
    "src/lib/comfyui/launch-path.ts",
    "src/lib/db-schema-ready.ts",
    "src/lib/endpoints.ts",
    "src/lib/media/output-layout.ts",
    "src/lib/media/output-paths.ts",
    "src/lib/process/executable-resolve.ts",
    "src/lib/process/platform.ts",
    "src/lib/process/pnpm-resolve.ts",
    "src/lib/process/version-compare.ts",
    "src/lib/process/kill-process-tree.ts",
    "src/lib/process/kill-process-tree.windows.test.ts",
    "src/lib/retry-policy.ts",
    "src/lib/workflow/workflow-io-types.ts",
    "src/server/db/schema-character.ts",
    "src/server/db/schema-common.ts",
    "src/server/db/schema-generation-control.ts",
    "src/server/db/schema-llm.ts",
    "src/server/db/schema-series.ts",
    "src/server/db/schema-workflow.ts",
    "src/server/db/schema-workshop.ts",
    "src/server/db/schema.ts",
  ],
  ensureDirs: ["changelog.d", "src/components", "src/trpc"],
};

/** 文档引用类判据专用探针：稀疏检出只物化判据点名的目录与文件。 */
export function createDocGateProbe(realRoot: string): ProbeTree {
  return createProbeTree(realRoot, { sparse: DOC_GATE_PROBE_SPARSE });
}

/** 探针选项：`io` 注入落盘口；`sparse` 提供时走稀疏检出（缺省仍是全仓检出，保持通用性）。 */
export type ProbeTreeOptions = {
  io?: ProbeTreeIo;
  sparse?: ProbeTreeSparse;
};

/** `git status --porcelain=v1 -z` 的一条记录。 */
type StatusEntry = {
  path: string;
  /** 两格状态码（`??` = 未跟踪） */
  xy: string;
};

/**
 * 解析 `-z` 形的工作树状态：NUL 分隔、无引号，路径带空格/中文时比人读形可靠。
 * 重命名/复制（`R`/`C`）多出一个 NUL 分隔的源路径，本件只要目的路径 —— 按状态码
 * 决定要不要吞掉那一格（不吞会把已不存在的源当成又一条记录）。
 */
function parseStatusZ(out: string): Array<StatusEntry> {
  const fields = out.split("\0");
  const entries: Array<StatusEntry> = [];
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i];
    if (field === undefined || field === "") {
      continue;
    }
    const xy = field.slice(0, 2);
    const path = field.slice(3);
    entries.push({ xy, path });
    if (xy.startsWith("R") || xy.startsWith("C")) {
      i += 1;
    }
  }
  return entries;
}

/** 递归列出目录里的文件（不穿符号链接 —— 跟着走会把链接目标的内容搬进克隆）。 */
function listFilesRec(dir: string): Array<string> {
  const out: Array<string> = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, ent.name);
    if (ent.isSymbolicLink()) {
      continue;
    }
    if (ent.isDirectory()) {
      out.push(...listFilesRec(abs));
    } else if (ent.isFile()) {
      out.push(abs);
    }
  }
  return out;
}

function git(cwd: string, args: Array<string>, input?: string): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    input,
    maxBuffer: 1 << 26,
  });
}

/** 仓库根层的已跟踪文件（不含目录树）——稀疏检出也要把根配置文件带上。 */
function rootTrackedFiles(realRoot: string): Array<string> {
  return git(realRoot, ["ls-tree", "-z", "HEAD"])
    .split("\0")
    .flatMap((entry) => {
      const tab = entry.indexOf("\t");
      if (tab === -1) {
        return [];
      }
      const [, type] = entry.slice(0, tab).split(" ");
      return type === "blob" ? [entry.slice(tab + 1)] : [];
    });
}

/** 目录下第一份已跟踪文件：用它把目录物化出来，仍然是一份真实树内容而非空壳。 */
function firstTrackedFile(realRoot: string, dir: string): string | null {
  const first = git(realRoot, ["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", dir])
    .split("\0")
    .find((p) => p !== "");
  return first ?? null;
}

/**
 * 稀疏检出只写点名路径：先 `--no-checkout` 挂登记，再写稀疏规则、最后才检出。
 * 根级配置文件自动带上；`ensureDirs` 只被存在性判据用到，没有文件的目录补建空目录。
 */
function applySparseCheckout(realRoot: string, dir: string, sparse: ProbeTreeSparse): void {
  const patterns = new Set<string>();
  for (const folder of sparse.dirs ?? []) {
    const rel = folder.replace(/^\/+/, "").replace(/\/+$/, "");
    if (rel) {
      patterns.add(`/${rel}/`);
    }
  }
  for (const file of sparse.files ?? []) {
    const rel = file.replace(/^\/+/, "");
    if (rel) {
      patterns.add(`/${rel}`);
    }
  }
  for (const file of rootTrackedFiles(realRoot)) {
    patterns.add(`/${file}`);
  }
  const ensureDirs = sparse.ensureDirs ?? [];
  for (const folder of ensureDirs) {
    const marker = firstTrackedFile(realRoot, folder);
    if (marker) {
      patterns.add(`/${marker}`);
    }
  }
  git(dir, ["sparse-checkout", "init", "--no-cone"]);
  git(dir, ["sparse-checkout", "set", ...patterns]);
  git(dir, ["checkout"]);
  for (const folder of ensureDirs) {
    mkdirSync(join(dir, folder), { recursive: true });
  }
}

/** 已建但还没 `dispose()` 的探针（按工作树目录登记）。 */
const activeProbes = new Map<string, () => void>();
let exitCleanupHooked = false;

function installExitCleanupHook(): void {
  if (exitCleanupHooked) {
    return;
  }
  exitCleanupHooked = true;
  process.once("exit", () => {
    disposeActiveProbeTrees();
  });
}

/**
 * 兜底清掉所有未 `dispose()` 的探针：超时打断 `finally` 时由 `afterEach` / `afterAll` 调用，
 * 进程退出时再调一次。清理失败不覆盖调用方原始错误（各条 `cleanup` 已尽力移除目录）。
 */
export function disposeActiveProbeTrees(): void {
  for (const cleanup of activeProbes.values()) {
    try {
      cleanup();
    } catch {
      /* 兜底清理不抛：调用现场通常正处在超时/断言失败路径，原始错误更重要。 */
    }
  }
}

/**
 * 落盘注入口，只为一条必须能红的性质：`add` 成功后中途抛错时 worktree 登记有没有被注销。
 * 不注入就只能真把磁盘弄坏去测，不可重复；这一格最易悄悄漏（首版 `sep` 写错，拷贝当场抛，
 * 登记就留在仓库上）。
 */
export type ProbeTreeIo = {
  copyFile: (src: string, dst: string) => void;
};

const realIo: ProbeTreeIo = {
  copyFile: (src, dst) => {
    copyFileSync(src, dst);
  },
};

/** 把一份文件拷进克隆（父目录按需建；目标落在克隆外一律抛）。 */
function copyInto(treeDir: string, dst: string, src: string, io: ProbeTreeIo): void {
  /* 分隔符用具名引入的 `sep`：写成 `resolve.sep` 是 undefined（`resolve` 是函数，
   * `sep` 挂在模块对象上），拼出来是「<克隆目录>undefined」⇒ 每次合法拷贝都会被
   * 这道守卫自己拦下。本件第一次跑就是这么红的 —— 守卫方向对，形状错。 */
  const root = treeDir.endsWith(sep) ? treeDir : treeDir + sep;
  if (dst !== treeDir && !dst.startsWith(root)) {
    throw new Error(`拒绝往克隆外写：${dst}（工作树根 ${treeDir}）`);
  }
  mkdirSync(dirname(dst), { recursive: true });
  io.copyFile(src, dst);
}

/**
 * 出一份一次性克隆（HEAD + 当前工作树里脏的那几份）。
 * @param realRoot 真实仓库根（绝对路径）
 * @param options `io` 落盘注入口（见 `ProbeTreeIo`，只服务于「中途抛错要不要注销登记」）；
 *   `sparse` 提供时只检出点名路径（文档引用判据探针用它把成本降下来）
 */
export function createProbeTree(realRoot: string, options: ProbeTreeOptions = {}): ProbeTree {
  const io = options.io ?? realIo;
  const parent = mkdtempSync(join(tmpdir(), "doc-probe-tree-"));
  const dir = join(parent, "tree");
  let registered = false;
  try {
    if (options.sparse) {
      git(realRoot, ["worktree", "add", "--detach", "--no-checkout", dir, "HEAD"]);
      registered = true;
      applySparseCheckout(realRoot, dir, options.sparse);
    } else {
      git(realRoot, ["worktree", "add", "--detach", dir, "HEAD"]);
      registered = true;
    }
  } catch (error) {
    if (registered) {
      try {
        git(realRoot, ["worktree", "remove", "--force", dir]);
      } catch {
        /* 建树中途失败时注销也可能失败：先尽力摘登记，原错误仍按「不退回真实树」抛出。 */
      }
    }
    rmSync(parent, { recursive: true, force: true });
    throw new Error(
      `建一次性工作树克隆失败 —— 本件**不退回真实树**（那等于把隔离关掉而账面照样绿）：${String(
        error instanceof Error ? error.message : error,
      )}`,
      /* cause 留着：这一句要说的是「不退回」这件事，而**为什么**建不出来是 git 的原文，
       * 少了 cause 排查的人只能去手跑一次 worktree add。 */
      { cause: error },
    );
  }
  const carried: Array<string> = [];
  /* `add` 之后到 `return` 之间的任何一步抛错，都必须先把这条登记注销掉再往外抛：
   * 只清 `parent` 目录不够 —— `.git/worktrees/` 里那条登记会留在**仓库**上，
   * 指向一个已经不存在的路径，而它进的是所有人以后每次 `git worktree list`。
   * 现场就是这么撞上的：本件第一版把 `sep` 写成 `resolve.sep`（undefined），
   * 拷贝那一步当场抛 ⇒ 一条登记留在了临时目录上。 */
  try {
    carryWorkingTreeChanges(realRoot, dir, carried, io);
  } catch (error) {
    try {
      git(realRoot, ["worktree", "remove", "--force", dir]);
    } catch {
      /* 注销也失败了：不吞掉原始的那一句（它才是本件要回答的问题），
       * 但要把这条留在哪说清楚，否则人只能自己 `git worktree list` 去撞。 */
      rmSync(parent, { recursive: true, force: true });
      throw new Error(
        `${String(error instanceof Error ? error.message : error)} —— 且克隆注销失败，需要手工执行：git worktree remove --force ${dir}`,
      );
    }
    rmSync(parent, { recursive: true, force: true });
    throw error;
  }
  let disposed = false;
  const cleanup = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    activeProbes.delete(dir);
    /* 先 `worktree remove`（它负责注销 `.git/worktrees/` 那条登记），再删临时目录：
     * 反过来的话登记会留在仓库里，指向一个已经不存在的路径。remove 失败也要把
     * 临时目录摘掉，但不能吞掉 remove 的错 —— 所以 try/finally 而不是 try/catch。 */
    try {
      git(realRoot, ["worktree", "remove", "--force", dir]);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  };
  activeProbes.set(dir, cleanup);
  installExitCleanupHook();
  return {
    dir,
    carried,
    dispose: cleanup,
  };
}

/**
 * 把真实工作树里「与 HEAD 不同」的那几份搬进克隆（未跟踪的也搬，已删除的跟着删）。
 *
 * 单独成函数是为了让上面那段「抛错必须先注销登记」的因果只有一处，而不是散在循环里。
 */
function carryWorkingTreeChanges(
  realRoot: string,
  dir: string,
  carried: Array<string>,
  io: ProbeTreeIo,
): void {
  for (const { xy, path } of parseStatusZ(git(realRoot, ["status", "--porcelain=v1", "-z"]))) {
    const src = resolve(realRoot, path);
    const dst = resolve(dir, path);
    /* 「删了但没 stage」在 porcelain 里是 <空格>D（D 在**第二位**），stage 过的是 D<空格>：
     * 两形都算「这份在工作树里已经没有了」。本件第一版只查了第一位，于是真实树里
     * 删掉的那份在克隆里照样留着 HEAD 那一版 —— 而判据里恰好有一类格判的就是
     * 「这份文档在不在」，两边不一致就会造出一个真实树里不存在的结论。 */
    if (xy.includes("D")) {
      /* 真实树里已经删掉的那份，克隆里得跟着删：判据里恰好有一类格判「这份文档在不在」，
       * 两边不一致就会造出一个真实树里不存在的结论。 */
      rmSync(dst, { force: true });
      carried.push(`D ${path}`);
      continue;
    }
    if (!existsSync(src)) {
      continue;
    }
    if (lstatSync(src).isDirectory()) {
      /* 未跟踪**目录**在 porcelain 里是一条目录记录（不展开）⇒ 自己展开；
       * 不展开就等于「克隆里没有这批新文档」，而那正是探针要判的东西。 */
      for (const file of listFilesRec(src)) {
        const rel = relative(src, file).split(sep).join("/");
        copyInto(dir, join(dir, path, rel), file, io);
      }
      carried.push(`dir ${path}`);
      continue;
    }
    copyInto(dir, dst, src, io);
    carried.push(`${xy} ${path}`);
  }
}
