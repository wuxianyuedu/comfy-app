#!/usr/bin/env node
// @ts-nocheck -- 幂等/并发判据的**规则本体**（被 check-idempotency.cjs 与它的自测调用，自己不判成败）
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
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

/** 判据版本：改任何一档的识别口径都必须同步抬这个数（旧基线数字不是同一个量）。 */
const RULE_VERSION = 1;
const BASELINE = path.join(__dirname, ".idempotency-baseline.json");

const isTestFile = (rel) => /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.includes("/__tests__/");

/** A 档认的 `node:fs` 可变写函数名（只收录**改变盘上内容**的那些，不含纯读）。 */
const FS_WRITE_NAMES = new Set([
  "appendFile",
  "appendFileSync",
  "chmod",
  "chmodSync",
  "chown",
  "chownSync",
  "copyFile",
  "copyFileSync",
  "cp",
  "cpSync",
  "link",
  "linkSync",
  "mkdir",
  "mkdirSync",
  "rename",
  "renameSync",
  "rm",
  "rmSync",
  "rmdir",
  "rmdirSync",
  "symlink",
  "symlinkSync",
  "truncate",
  "truncateSync",
  "unlink",
  "unlinkSync",
  "utimes",
  "utimesSync",
  "writeFile",
  "writeFileSync",
  "writev",
  "writevSync",
]);

/** A 档认的进程内并发闸出口（同一个模块里出现即算「有闸」）。 */
const MUTEX_CALLEES = new Set(["AsyncMutex", "KeyedAsyncMutex"]);

/**
 * A 档认的**跨进程**并发闸（`wx` 独占创建 / `rename` 原子发布）。
 *
 * `mkdir(recursive)` 与 `rm(force)` **不在内**：前者在并发下退化为在途替换、后者把
 * 「不在」当成功 —— 两者都让「先探测后动作」的竞态**无害**，于是它们不是「闸」，
 * 而是「这一步不需要闸」。把它们算成闸会让这一档在真实的写路径上恒绿（实测：
 * `src/server/film/tail-frame.ts` 只有一句 `mkdir(recursive)`，第一次跑就被误判成
 * 「已有闸」）。`rename` 在内是因为「写临时文件 → rename 发布」正是原子替换的正解
 * （07 §7.18 那一族）。
 */
const ATOMIC_PUBLISH = new Set(["rename", "renameSync"]);

/** B 档认的存在性探测函数名。 */
const EXISTS_NAMES = new Set(["existsSync"]);

/**
 * D 档：`pending` 门的词形 —— **只认 `pending` 这一族与 `is*ing` / `is*Disabled` 两个
 * 布尔前缀**（同一个调用点里出现任意一个即算「有门」）。
 *
 * 刻意**不认** `disabled` / `loading` 裸词：全仓 `disabled={…}` 遍布所有按钮，把它们
 * 算成「有门」等于这一档恒绿（判据看不见任何东西，还自称在跑 —— §13.5.12 那一族）。
 */
const PENDING_RE =
  /\b(?:pending[\w$]*|is[A-Z][\w$]*(?:ing|Disabled|Busy)|busy|saving|submitting|loading|sending|working)[\w$]*/;

/**
 * D 档：判「这个处理器**大概率会发请求**」的词形。
 *
 * 只认**动词**开头的那一批（`handleCreate` / `submit` / `onConfirm` / `download`…）；
 * `onClose` / `onClick` / `onOpen*` 这类纯视图动作**刻意不在内** —— 它们不写服务端，
 * 把它们计进来会让这一档漏报真缺陷的同时淹没在视图噪声里（实测 240 处里有 200 处是
 * `onClose`）。写法与 `check-passive-view-io` 的「认哪些形状是白名单」同一个口径。
 */
const REQUESTFUL_RE =
  /^(?:handle(?:Create|Confirm|Submit|Save|Delete|Remove|Import|Export|Upload|Retry|Generate|Run|Start|Launch|Apply|Send|Move|Copy|Rename|Add|Sync)|submit(?:Form|Edit|Custom|FolderName|Handler)?|save(?:Handler)?|downloadCurrent|uploadPicker\.open)/;

/**
 * 逐文件收集全部源码文件的仓库根相对路径。
 *
 * @returns {string[]}
 */
function collectFiles() {
  const out = [];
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

/** 一个节点的起始行号（`?` 由调用方换成文件名，见 `scanFor` 的 `fix`）。 */
/**
 * 命名导入里「本地名 → 原函数名」的 fs 写函数（`writeFile` / `appendFile` …）。
 *
 * 两种导入写法在这里塌成同一份读数：`import { writeFile as wf } from "node:fs"`
 * 记 `{ name: "writeFile", local: "wf" }`，不带别名时 local 与原名相同。
 *
 * @param {import("typescript").NamedImports} bindings
 * @param {{ fsWrite: Array<{ name: string, local: string }>, fsWriteAlias: string | null }} info
 */
function collectFsWriteBindings(bindings, info) {
  for (const el of bindings.elements) {
    const orig = (el.propertyName ?? el.name).text;
    if (!FS_WRITE_NAMES.has(orig)) {
      continue;
    }
    info.fsWrite.push({ name: orig, local: el.name.text });
    info.fsWriteAlias ??= el.name.text;
  }
}

function lineOf(sf, node) {
  return `?:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
}

/** 把一段节点的源码压成一行读数（给输出用，不带换行）。 */
function oneLine(text, max = 96) {
  const flat = String(text ?? "")
    .replaceAll(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * 一份文件的 import 面：`node:fs` 的局部名、以及有没有引 `async-mutex`。
 *
 * @param {import("typescript").SourceFile} sf
 */
function readImports(sf) {
  const info = { fsWrite: [], fsWriteAlias: null, fsNamespace: null, mutex: false };
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st)) {
      continue;
    }
    const spec = st.moduleSpecifier.text;
    if (spec === "node:fs" || spec === "node:fs/promises") {
      const clause = st.importClause;
      /* `import fs from "node:fs"`（默认导入）与 `import * as fs from "node:fs"`
       * （命名空间）在这里落到同一个字段：两种写法在调用点的形态都是 `fs.writeFile(...)`。 */
      if (clause?.name) {
        info.fsNamespace = clause.name.text;
      }
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        collectFsWriteBindings(bindings, info);
      }
      continue;
    }
    if (spec === "~/lib/async-mutex") {
      info.mutex = true;
    }
  }
  return info;
}

/** 一次遍历里顺带收集的事实（各档共用，别为每条规则各走一遍树）。 */
function scanTree(sf) {
  const facts = {
    /** A 档：写调用点 + `wx` 独占创建的调用点 + `rename` 原子发布点。 */
    fsWrites: [],
    exclusiveWrites: [],
    atomicPublish: [],
    mutexUses: [],
    /** B 档：`{line, paramText, writeLine}`。 */
    probeThenWrite: [],
    /** C 档：`{line, name}`。 */
    selfRetry: [],
    /** D 档：`{line, attr, handler}`。 */
    unguardedAction: [],
  };
  const info = readImports(sf);

  /* 本文件里声明的「待发门」标识符（D 档的门之一）：`const gate = useBusyAction()` /
   * `const [pending, setPending] = useState(false)` 这类 —— 它们在**同文件**里声明，
   * 判据能看到，于是可以追「这个处理器体里到底用没用它」。 */
  const pendingGateDecls = new Set();
  const pendingSink = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      PENDING_RE.test(node.name.text)
    ) {
      pendingGateDecls.add(node.name.text);
    }
    /* `const { run, pending } = useBusyAction()` 与 `const { pending } = useItemAction(…)`
     * 是**解构**形态：那个门根本不在变量名里，而在 `use*Action` 的返回值上。
     * 这一条不认的话，本仓最主流的防重入口会被判红（实测 `ModelTestUsageReadout` 的
     * `save` 正是这一形）。 */
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      /(?:BusyAction|ItemAction|PendingAction)/.test(node.initializer.expression.getText(sf))
    ) {
      for (const el of node.name.elements) {
        if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) {
          pendingGateDecls.add(el.name.text);
        }
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name)) {
      for (const el of node.name.elements) {
        if (ts.isBindingElement(el) && ts.isIdentifier(el.name) && PENDING_RE.test(el.name.text)) {
          pendingGateDecls.add(el.name.text);
        }
      }
    }
    ts.forEachChild(node, pendingSink);
  };
  pendingSink(sf);

  /* 本文件里被 `useCallback(…)` / `useMemo(…)` 包起来的具名处理器（D 档的门之一）。 */
  const guardedHandlers = new Set();
  const guardedSink = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer)
    ) {
      const callee = node.initializer.expression.getText(sf);
      if (callee === "useCallback" || callee === "useMemo") {
        guardedHandlers.add(node.name.text);
      }
    }
    ts.forEachChild(node, guardedSink);
  };
  guardedSink(sf);

  /* 本组件的 props 里有没有 `pending` 一族的收口参数（D 档的上下文门，见下面 `visit` 里那段）。 */
  let hasPendingProp = false;
  const PROPS_GATE_RE =
    /^(?:pending|busy|is[A-Z][\w$]*(?:ing|Disabled|Busy)|saving|submitting|loading|sending)/;
  const propsSink = (node) => {
    if (
      ts.isPropertySignature(node) &&
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
      node.name &&
      PROPS_GATE_RE.test(node.name.getText(sf).replaceAll(/["']/g, ""))
    ) {
      hasPendingProp = true;
    }
    if (
      ts.isBindingElement(node) &&
      ts.isIdentifier(node.name) &&
      PENDING_RE.test(node.name.text)
    ) {
      hasPendingProp = true;
    }
    ts.forEachChild(node, propsSink);
  };
  propsSink(sf);

  /* 本文件声明过的「具名预算」常数（C 档识别「有界」的一半，见 `recordSelfRetry`）。 */
  const budgetConstants = new Set();
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) {
      continue;
    }
    for (const decl of st.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) {
        continue;
      }
      if (/^(?:MAX_[A-Z0-9_]*|[A-Z0-9_]+_(?:MAX|ATTEMPTS|RETRIES))$/.test(decl.name.text)) {
        budgetConstants.add(decl.name.text);
      }
    }
  }

  /** 一个调用表达式是不是「某个 fs 可写函数」：命名空间形态 `fs.writeFile` 或解构别名形态。 */
  const fsWriteOf = (call) => {
    const text = call.expression.getText(sf);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (info.fsNamespace) {
      const prefix = `${info.fsNamespace}.`;
      if (text.startsWith(prefix) && FS_WRITE_NAMES.has(text.slice(prefix.length))) {
        return text.slice(prefix.length);
      }
    }
    for (const w of info.fsWrite) {
      if (text === w.local) {
        return w.name;
      }
    }
    return null;
  };

  /** 调用实参里有没有 `flag: "wx"`（独占创建＝跨进程的并发闸）。 */
  const hasExclusiveFlag = (call) =>
    call.arguments.some(
      (arg) =>
        ts.isObjectLiteralExpression(arg) &&
        arg.properties.some(
          (prop) =>
            ts.isPropertyAssignment(prop) &&
            prop.name.getText(sf) === "flag" &&
            ts.isStringLiteral(prop.initializer) &&
            ["wx", "wx+", "ax", "ax+"].includes(prop.initializer.text),
        ),
    );

  /** 表达式里有没有 `new AsyncMutex()` / `new KeyedAsyncMutex()` 与 `.run(`。 */
  const recordMutex = (node) => {
    if (ts.isNewExpression(node) && MUTEX_CALLEES.has(node.expression.getText(sf))) {
      facts.mutexUses.push(node);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "run"
    ) {
      facts.mutexUses.push(node);
    }
  };

  /**
   * B 档：`if (existsSync(x)) { … }` 的 then 支里有没有「隔着 await 的写」。
   *
   * 逐语句扫 then 支，判据是**顺序**而不是缩进：先见到 `await`，之后再见到写，
   * 且中间没有把它接住的判断。这一形就是「探测 → 让出事件循环 → 再写」，
   * 两次并发调用都会通过探测（#6062 的现场：`overwrite` 支先 `existsSync`、
   * `await importFromLocalPath`、再 `await repository.update`）。
   */
  const recordProbeThenWrite = (ifNode) => {
    const condText = ifNode.expression.getText(sf);
    if (![...EXISTS_NAMES].some((n) => condText.includes(n))) {
      return;
    }
    const body = ifNode.thenStatement;
    if (!body || !ts.isBlock(body)) {
      return;
    }
    /* **一句 `await writeFile(…)` 同时是「让出」与「写」** —— 判据要看的是「这条写
     * 前面已经有别的语句让出过事件循环」。所以先把每条语句分类成 `{awaits, writes}`，
     * 再判顺序；把「见到 await 就 continue」写成唯一读法会漏掉 `await writeFile` 本身
     * 这一形（本判据第一版就是这么漏的）。 */
    let waited = false;
    for (const st of body.statements) {
      const text = st.getText(sf);
      const awaits = /\bawait\b/.test(text);
      const writes =
        /\b(?:writeFile|writeFileSync|rename|renameSync|copyFile|copyFileSync|mkdir|mkdirSync)\s*\(/.test(
          text,
        );
      if (writes && waited) {
        facts.probeThenWrite.push({
          line: lineOf(sf, ifNode),
          paramText: oneLine(condText, 60),
          writeLine: oneLine(text, 60),
        });
        return;
      }
      if (awaits) {
        waited = true;
      }
    }
  };

  /**
   * C 档：函数体里出现 `setTimeout`，且函数体里又出现自己的名字。
   *
   * **「有界」的两种合法形状都放过**（08 §8.10 ① 要求次数有界**或**挂在墙钟预算上）：
   *   · 具名常数：同一个文件里声明过 `MAX_*` / `*_MAX` / `*_ATTEMPTS` / `*_RETRIES`
   *     （`INITIAL_SYNC_MAX_ATTEMPTS = 3` 这种），并且**用到了**它；
   *   · 墙钟预算：函数体里出现 `deadline` / `Date.now()` / `remaining` / `budget`。
   * 两者都不满足才是「手写的无限重试」。
   */
  const DEADLINE_RE = /\b(?:deadline|Date\.now\(\)|remaining|budget|timeoutAt|expiresAt)\b/;
  const recordSelfRetry = (fnNode) => {
    const selfName = fnNode.name && ts.isIdentifier(fnNode.name) ? fnNode.name.text : null;
    const body = fnNode.body;
    if (!selfName || !body) {
      return;
    }
    const bodyText = body.getText(sf);
    if (!/\b(?:setTimeout|setInterval)\s*\(/.test(bodyText)) {
      return;
    }
    const selfRe = new RegExp(`\\b${selfName}\\s*\\(`);
    if (!selfRe.test(bodyText)) {
      return;
    }
    if (budgetConstants.size > 0 && [...budgetConstants].some((name) => bodyText.includes(name))) {
      return;
    }
    if (DEADLINE_RE.test(bodyText)) {
      return;
    }
    /* 第三种合法形状：**可停的轮询**。函数体里自己 `clearTimeout` / `clearInterval`
     * 再重排（`chain = setTimeout(...)` 前先 cancel 掉上一个），以及 `stop()` /
     * `dispose()` 这类显式停止入口 —— 无限次在这里不是缺陷，而是「常驻消费进程内
     * 标记」（08 §8.10 ① 明确允许的那一类；样板 `~/lib/poll-timer` 的
     * `arm()`：`stop()` 能把它摘掉、每拍也先 cancel 上一拍）。
     * 判据只要求「**可停**」这个形态在场，不判停得对不对（那要数据流）。 */
    const hostText = (fnNode.hostBody ?? body).getText(sf);
    if (/\bclearTimeout\s*\(|\bclearInterval\s*\(/.test(hostText)) {
      return;
    }
    facts.selfRetry.push({ line: lineOf(sf, fnNode.node ?? fnNode), name: selfName });
  };

  /**
   * 一个具名处理器的**实现体**（同文件内的 `const x = () => {}` / `function x() {}`）。
   * 找到就返回它的源码文本，供 D 档判「门在不在里面」。
   */
  const handlerBodies = new Map();
  const bodySink = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = node.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        handlerBodies.set(node.name.text, init.body.getText(sf));
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name && ts.isIdentifier(node.name) && node.body) {
      handlerBodies.set(node.name.text, node.body.getText(sf));
    }
    ts.forEachChild(node, bodySink);
  };
  bodySink(sf);

  const visit = (node) => {
    recordMutex(node);

    if (ts.isCallExpression(node)) {
      const writeName = fsWriteOf(node);
      if (writeName) {
        const contentNeutral = [
          "mkdir",
          "mkdirSync",
          "rm",
          "rmSync",
          "rmdir",
          "rmdirSync",
          "unlink",
          "unlinkSync",
        ].includes(writeName);
        const appendOnly = ["appendFile", "appendFileSync"].includes(writeName);
        facts.fsWrites.push({
          line: lineOf(sf, node),
          name: writeName,
          contentNeutral,
          appendOnly,
        });
        if (hasExclusiveFlag(node)) {
          facts.exclusiveWrites.push({ line: lineOf(sf, node), name: writeName });
        }
        if (ATOMIC_PUBLISH.has(writeName)) {
          facts.atomicPublish.push({ line: lineOf(sf, node), name: writeName });
        }
      }
    }

    if (ts.isIfStatement(node)) {
      recordProbeThenWrite(node);
    }

    if (ts.isFunctionDeclaration(node)) {
      recordSelfRetry(node);
    }
    if (
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
      ts.isVariableDeclaration(node.parent) &&
      ts.isIdentifier(node.parent.name)
    ) {
      recordSelfRetry({
        name: node.parent.name,
        body: node.body,
        node,
        hostBody:
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
          ts.isVariableDeclaration(node.parent) && node.parent.parent.parent
            ? node.parent.parent.parent
            : node,
      });
    }

    /* D 档：JSX 属性 `onClick={ident}` / `onConfirm={ident}`（也认 `onClick={() => …}`
     * 里直接调一个标识符）。判据只看「挂上去的是不是一个会发请求的标识符」，与
     * `check-click-keyboard` 认 `simpleKeyHandler` 的口径同一类。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
    if (ts.isJsxAttribute(node) && node.name && ts.isIdentifier(node.name)) {
      const attr = node.name.text;
      /* 调用点 = 挂着这个属性的那枚元素 / 组件。D 档只判**动作容器**：
       * `<Button>`（本仓 `~/components/ui/button` 的基元）与 `<ConfirmDialog>` 一类的
       * 确认弹窗 —— 前者是用户点下去就发请求的地方，后者是 #6060 的现场
       *（弹窗收 ids、`onConfirm` 直接下发，没有 `pending` 门）。其他组件上的
       * `onClick={onExport}` 只是**转发**给子组件，UI/逻辑分离本来就要求视图不持有
       * 动作语义，把它计进来是误报（实测 53 处里 40+ 处属于这一类）。 */
      const attrNode = node.parent;
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
      const opener = attrNode && ts.isJsxAttributes(attrNode) ? attrNode.parent : null;
      const owner = opener && ts.isJsxOpeningElement(opener) ? opener.tagName.getText(sf) : "";
      const actionContainer =
        /^(?:Button|IconButton|ConfirmDialog|ConfirmAction|PromptDialog|.*Confirm(?:Dialog|Modal|Sheet)?)$/.test(
          owner,
        );
      if (actionContainer && (attr === "onClick" || attr === "onConfirm" || attr === "onSubmit")) {
        const init = node.initializer;
        const handler = init && ts.isJsxExpression(init) ? init.expression : null;
        if (handler) {
          const text = handler.getText(sf);
          const bare =
            text.match(/^(?:void\s+)?(?<callee>[A-Za-z_$][\w$]*)\s*\(?/) ??
            text.match(/^\(\s*\)\s*=>\s*(?:void\s+)?(?<callee>[A-Za-z_$][\w$]*)/);
          const name = bare?.groups?.callee;
          /* 门的三种合法形状（任一在场即算「有门」）：
           *   ① 元素自己或**同一 JSX 子树的祖先**里有 `pending` / `saving` 一族
           *     （`disabled={saving}` 与 `onClick={handleSave}` 常常不在同一枚元素上，
           *      它们守的是同一个动作）；
           *   ② 本组件的 props 里有那个收口参数（门在调用方那一侧，§17.3.1）；
           *   ③ 处理器本身是 **`useCallback` 包起来的**（`const handleConfirm = useCallback(…,
           *     [deps])`）：本仓的防重入闸统一收在 memo 化处理器里
           *     （`useCallback` / `useBusyAction` / `useItemAction`），裸写的箭头函数才是
           *     一次点击下发一次的形态。
           * **刻意不认**「处理器体里调的那个 hook 是否真防重入」——那要跨模块追
           * `useBusyAction` / `pending` 的声明，静态判不准，追了会误报一片。 */
          const elementText = opener?.parent ? opener.parent.getText(sf) : handler.getText(sf);
          const isGuardedHandler = name !== undefined && guardedHandlers.has(name);
          /* ④ 处理器体里**真的读过**本文件声明的那个门（`if (gate.busy) return` /
           * `pending && return`）。这一条是 D 档唯一「追进函数体」的一处，能追是因为
           * 声明与读取都在同一个文件里（跨文件的声明静态追不准，见上一段）。 */
          const bodyText = name === undefined ? "" : (handlerBodies.get(name) ?? "");
          /* 门名里的最后一个 `$`（`ident$` 这类）要转义，其余都是标识符字符，不必处理。
           * 转义序列写成常量：`String.raw` 里的 `${` 会与模板占位符打架。 */
          const DOLLAR = String.raw`\$`;
          const guardedInBody = [...pendingGateDecls].some((gate) =>
            new RegExp(`\\b${gate.replaceAll("$", DOLLAR)}\\b`).test(bodyText),
          );
          if (
            name &&
            REQUESTFUL_RE.test(name) &&
            !PENDING_RE.test(elementText) &&
            !hasPendingProp &&
            !isGuardedHandler &&
            !guardedInBody
          ) {
            facts.unguardedAction.push({
              line: lineOf(sf, node),
              attr,
              handler: oneLine(text, 50),
            });
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(sf);

  return { info, facts };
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
  const fix = (list) => list.map((x) => ({ ...x, line: String(x.line).replaceAll("?", rel) }));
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
 * 把一份文件的扫描事实折成**四档各自的命中清单**。
 *
 * 这一层是**纯函数**（输入事实、输出清单），判定口径因此可以逐条判 —— 见
 * `tests/idempotency-gate.test.ts`。
 *
 * @param {{rel: string, info: any, facts: any}} scanned
 */
function classify(scanned) {
  const { rel, info, facts } = scanned;
  const out = { A: [], B: [], C: [], D: [], E: [] };

  /* A 档只判「这个文件里确实有 fs 把新内容写到盘上」的那一格：
   * `writeFile*` / `appendFile*` / `copyFile*`。`mkdir` / `rm` 是**目录生命周期**，
   * 并发下自幂等（见 `ATOMIC_PUBLISH` 上面那段），把它们算进来只会收到一片噪声。 */
  /* 追加型日志（`appendFile*`，没有 `rename` 原子发布）**刻意不算 A 档**，但也不静默
   * 丢掉：它落到 E 档、进基线、只挡新增（见文件头 E 档那一节）。口径是「重复写不改结论，
   * 只多一行」—— 07 §7 已把 append-only 审计日志定为可接受语义，#3819 第一轮也把它
   * 「不立案」。把它们算成硬闸会让这条判据一上线就红八处全部合法日志。 */
  const contentWrites = facts.fsWrites.filter((w) => !w.contentNeutral && !w.appendOnly);
  if (contentWrites.length > 0) {
    const gated = info.mutex || facts.exclusiveWrites.length > 0 || facts.atomicPublish.length > 0;
    if (!gated) {
      const names = [...new Set(contentWrites.map((w) => w.name))].join(" / ");
      out.A.push(
        `${contentWrites[0].line} · ${contentWrites.length} 处内容写入（${names}），` +
          '模块内既没有 AsyncMutex / KeyedAsyncMutex，也没有 flag: "wx" 或 rename 原子发布',
      );
    }
  }

  const appendOnlyWrites = facts.fsWrites.filter(
    (w) => w.appendOnly && facts.atomicPublish.length === 0 && !info.mutex,
  );
  if (appendOnlyWrites.length > 0) {
    out.E.push(
      `${appendOnlyWrites[0].line} · ${appendOnlyWrites.length} 处追加型写入（append-only，重复写只多一行）`,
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
