#!/usr/bin/env node
/**
 * 幂等 / 并发判据的**规则本体与识别口径** —— 文件头的判据说明在 `check-idempotency.cjs`。
 *
 * 为什么与入口分家：入口那一侧是「读基线 / 比数 / 点名 / 退出码」的判定链，这一侧是
 * 「认哪些形状」的规则表。两者生命周期不同 —— 改识别口径要抬 `RULE_VERSION` 并重审
 * 基线，改判定链不该动任何一个识别常量。合在一份时它撞了基础设施层 900 行硬闸
 * （§12.6 R5 姊妹档），而拆法就这一条：声明层与机制层分开。
 *
 * 五档的语义、每条判据的边界（为什么 `mkdir(recursive)` 不算闸、为什么 `onClose`
 * 不进 D 档）都在下面每个常量与函数自己的注释里。
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");

/** 扫描面：生产源码。测试文件与 `.d.ts` 不扫（用例会故意构造反模式样例）。 */
const SCAN_ROOTS = ["src"];
const SKIP_DIRS = new Set(["node_modules"]);

/* TypeScript 编译器 API（与其余 AST 判据同源，纯 JS、无原生构建）。聚合档
 * `run-ast-gates` 会注入共享解析产物，所以这一份只在「单跑」时才被用到。 */
const ts = require("typescript");
const { scanTree } = require("./idempotency-scan-parts.cjs");

/** 判据版本：改任何一档的识别口径都必须同步抬这个数（旧基线数字不是同一个量）。 */
const RULE_VERSION = 1;
const BASELINE = path.join(__dirname, ".idempotency-baseline.json");

/** @param {string} rel */
const isTestFile = (rel) => /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.includes("/__tests__/");

/**
 * 逐文件收集全部源码文件的仓库根相对路径。
 *
 * @returns {string[]}
 */
function collectFiles() {
  /** @type {string[]} */
  const out = [];
  /** @param {string} relDir */
  const walk = (relDir) => {
    const abs = path.join(ROOT, relDir);
    if (!fs.existsSync(abs)) {
      return;
    }
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(rel);
        }
        continue;
      }
      if (!/\.(?:ts|tsx)$/.test(entry.name) || entry.name.endsWith(".d.ts")) {
        continue;
      }
      if (isTestFile(rel)) {
        continue;
      }
      out.push(rel);
    }
  };
  for (const root of SCAN_ROOTS) {
    walk(root);
  }
  return out.sort();
}

/**
 * 单条脚本自己的入口：解析一份文件再跑规则。聚合档会注入 `parsed` 复用解析产物。
 *
 * @param {string} rel
 * @param {Map<string, import("typescript").SourceFile>} [parsed]
 */
function scanFor(rel, parsed) {
  const shared = parsed?.get(rel);
  const sf =
    shared ??
    ts.createSourceFile(
      rel,
      fs.readFileSync(path.join(ROOT, rel), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
  const { info, facts } = scanTree(sf);
  /* `lineOf()` 里的文件名在 `scanTree` 内部用 `?` 占位（那里拿不到 rel），
   * 这里统一换回真名 —— 一次性、不穿透到判定层。 */
  /** @param {any[]} list */
  const fix = (list) =>
    list.map((/** @type {any} */ x) => ({ ...x, line: String(x.line).replaceAll("?", rel) }));
  return {
    rel,
    info,
    facts: {
      fsWrites: fix(facts.fsWrites),
      exclusiveWrites: fix(facts.exclusiveWrites),
      atomicPublish: fix(facts.atomicPublish),
      mutexUses: fix(facts.mutexUses),
      probeThenWrite: fix(facts.probeThenWrite),
      selfRetry: fix(facts.selfRetry),
      unguardedAction: fix(facts.unguardedAction),
    },
  };
}

/**
 * @typedef {{name?:string, contentNeutral?:boolean, appendOnly?:boolean, line?:string|number, paramText?:string, writeLine?:string, attr?:string, handler?:string}} Hit
 * @typedef {{fsWrites: Hit[], exclusiveWrites: Hit[], atomicPublish: Hit[], mutexUses: Hit[], probeThenWrite: Hit[], selfRetry: Hit[], unguardedAction: Hit[]}} Facts
 */
/**
 * 把一份文件的扫描事实折成**四档各自的命中清单**。
 *
 * 这一层是**纯函数**（输入事实、输出清单），判定口径因此可以逐条判 —— 见
 * `tests/idempotency-gate.test.ts`。
 *
 * @param {{rel: string, info: any, facts: Facts}} scanned
 */
function classify(scanned) {
  const { rel, info, facts } = scanned;
  /** @type {{A:string[],B:string[],C:string[],D:string[],E:string[]}} */
  const out = { A: [], B: [], C: [], D: [], E: [] };

  /* A 档只判「这个文件里确实有 fs 把新内容写到盘上」的那一格：
   * `writeFile*` / `appendFile*` / `copyFile*`。`mkdir` / `rm` 是**目录生命周期**，
   * 并发下自幂等（见 `ATOMIC_PUBLISH` 上面那段），把它们算进来只会收到一片噪声。 */
  /* 追加型日志（`appendFile*`，没有 `rename` 原子发布）**刻意不算 A 档**，但也不静默
   * 丢掉：它落到 E 档、进基线、只挡新增（见文件头 E 档那一节）。口径是「重复写不改结论，
   * 只多一行」—— 07 §7 已把 append-only 审计日志定为可接受语义，#3819 第一轮也把它
   * 「不立案」。把它们算成硬闸会让这条判据一上线就红八处全部合法日志。 */
  const contentWrites = facts.fsWrites.filter(
    (/** @type {any} */ w) => !w.contentNeutral && !w.appendOnly,
  );
  if (contentWrites.length > 0) {
    const gated = info.mutex || facts.exclusiveWrites.length > 0 || facts.atomicPublish.length > 0;
    if (!gated) {
      const names = [...new Set(contentWrites.map((/** @type {any} */ w) => w.name))].join(" / ");
      out.A.push(
        `${contentWrites[0]?.line ?? ""} · ${contentWrites.length} 处内容写入（${names}），` +
          '模块内既没有 AsyncMutex / KeyedAsyncMutex，也没有 flag: "wx" 或 rename 原子发布',
      );
    }
  }

  const appendOnlyWrites = facts.fsWrites.filter(
    (/** @type {any} */ w) => w.appendOnly && facts.atomicPublish.length === 0 && !info.mutex,
  );
  if (appendOnlyWrites.length > 0) {
    out.E.push(
      `${appendOnlyWrites[0]?.line ?? ""} · ${appendOnlyWrites.length} 处追加型写入（append-only，重复写只多一行）`,
    );
  }

  for (const hit of facts.probeThenWrite) {
    out.B.push(
      `${hit.line} · 存在性探测「${hit.paramText}」与写入「${hit.writeLine}」之间隔着 await`,
    );
  }

  for (const hit of facts.selfRetry) {
    out.C.push(`${hit.line} · ${hit.name}() 在函数体内用 setTimeout 调度自身，未见具名预算`);
  }

  if (rel.startsWith("src/components/")) {
    for (const hit of facts.unguardedAction) {
      out.D.push(`${hit.line} · ${hit.attr}={${hit.handler}} 未见 pending / busy 门`);
    }
  }

  return out;
}

module.exports = {
  BASELINE,
  RULE_VERSION,
  SCAN_ROOTS,
  classify,
  collectFiles,
  scanFor,
  scanTree,
};
