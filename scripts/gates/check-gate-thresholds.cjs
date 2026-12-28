#!/usr/bin/env node
/**
 * check-gate-thresholds.cjs —— 「判据自己的数值」也要有账。
 *
 * 判四件事：① 账 ⇄ 源码数值相等（漂移即红）；② 同组同数；③ 判据文件里未入账的
 * 顶层数值 ⇒ 红（扫描根从磁盘现算，含门禁链脚本与 check-*.cjs）；④ 相对主干变松
 * 未签字（movedFrom + movedIssue）⇒ 红。另外复算覆盖率门槛表（thresholds-*.mjs）
 * 的键与维度：任何下降同样要签字（coverage-threshold-ratchet.cjs）。
 * 用法：node scripts/gates/check-gate-thresholds.cjs [--report|--json]
 * 退出码：0 一致；1 有漂移 / 未入账 / 组内不一致 / 变松未签字；2 账读不到。
 * `analyze()` 与 IO 分开导出，便于喂假值测「方向反了会不会红」。
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const { gateChainPaths } = require("./gate-chain-scripts.cjs");
const {
  analyzeCoverageThresholds,
  loadBaselineCoverageThresholds,
  loadCurrentCoverageThresholds,
  readSignedDrops,
} = require("./coverage-threshold-ratchet.cjs");

/* 仓库根可以被 `--root` 指到另一棵树（ISSUE #5560：`pnpm ship` 的阶段 0 在合并态上
 * 复算这一条）。解析只有一份实现（`gate-root.cjs`），缺值退 2 不许猜。 */
const { resolveGateRoot } = require("./gate-root.cjs");
const { resolveRepoRoot } = require("../lib/git-dir.mjs");

const ROOT = resolveGateRoot(process.argv.slice(2), path.resolve(__dirname, "../..")).root;
const LEDGER_REL = "scripts/gates/.gate-thresholds.json";
/** 自证的下限：账少于这个条数就是提取或账本身坏了，而不是「大家都对齐了」。 */
const MIN_ENTRIES = 15;

/**
 * 「顶层具名数值常量」的开头形状 —— **一处定义、两处消费**（下面的 `CONST_DECL` 扫面，
 * 与 `sourceValue()` 按账上点名的那个常量定点取值）。
 *
 * `export` 是**可选前缀**，不是另一件事：一条阈值只要写在这一层，它承不承重与它被不被
 * 别的文件 import 无关。按可见性划覆盖面 = 教下一个人把阈值藏进 `export const` 后面
 * （ISSUE #2236：本仓自己就先撞上过一次 —— 新常量先写成 `export const`，账一个字都没念它，
 * 改成非导出才进得了面）。
 */
const CONST_HEAD = String.raw`^(?:export\s+)?const\s+`;

/**
 * 顶层具名数值常量：`const NAME = 123;` / `export const NAME = 0.75;` / `10_000`。
 * 数值分隔写法要一起认，否则账上写 10000 会永远「找不到」；多行表达式不算，也不该入账。
 * 单行算术表达式（`const X = 7 * 24 * …`）会读到**表达式头上的那个数** —— 这是既定约定
 * 而不是 bug：账上同以「头数」记（unit 写明源码字面），两侧同一把尺（先例：
 * STAGE_WALL_CLOCK_MS 那条，kind 是 report 只报不拦）。
 */
const CONST_DECL = new RegExp(
  `${CONST_HEAD}([A-Z][A-Z0-9_]{2,})\\s*=\\s*(-?\\d[\\d_]*(?:\\.\\d+)?)(?=[;,\\s])`,
  "gm",
);

/**
 * 把源码里那串数值（可能带 `_` 分隔）归成数字。
 *
 * @param {string} raw
 * @returns {number}
 */
function num(raw) {
  return Number(String(raw).replaceAll("_", ""));
}

/**
 * 「这一档数值往哪边走算变松」—— 逐条查账里的 `strictness`。
 *
 * @param {{strictness?: string}} entry
 * @param {number} from
 * @param {number} to
 * @returns {boolean}
 */
function isLooser(entry, from, to) {
  const s = entry.strictness ?? "larger-is-looser";
  if (s === "larger-is-looser") {
    return to > from;
  }
  if (s === "larger-is-stricter") {
    return to < from;
  }
  if (s === "smaller-is-looser") {
    return to < from;
  }
  return false;
}

/**
 * 账里一条的形状。方向记在 `strictness` 上（缺省按「越大越松」），三档口径见文件头。
 *
 * @typedef {{
 *   file: string, const: string, value: number, unit?: string, kind: string,
 *   strictness?: string, group?: string, movedFrom?: number, movedIssue?: string
 * }} GateThreshold
 */

/**
 * 纯判断：喂账、喂「怎么读源码」、喂主干那份账，回问题清单与读数清单。
 *
 * 参数那一行刻意不折行：折成多行之后，`Map<string, GateThreshold>` 这类**类型续行**会脱离
 * JSDoc 结构行的豁免（上一行的 `{{` 让「整段是一个类型块」判不出来），而「注释一律中文」
 * 那条硬闸是按英文虚词表筛的 —— 旧写法里那个 `any` 恰好在表里，于是类型语法被读成一句英文。
 *
 * @param {{entries: GateThreshold[], readSource: (file: string) => string | null, masterEntries?: ReadonlyMap<string, { value: number }> | null, minEntries?: number, scanFiles?: string[] | null}} input
 * @returns {{problems: string[], notes: string[]}}
 */
function analyze({
  entries,
  readSource,
  masterEntries = null,
  minEntries = MIN_ENTRIES,
  scanFiles = null,
}) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];

  /**
   * @param {string} file
   * @param {string} name
   * @returns {{value: number, missing?: undefined} | {value?: undefined, missing: string}}
   */
  const sourceValue = (file, name) => {
    const text = readSource(file);
    if (text === null) {
      return { missing: "文件不存在" };
    }
    /* 前缀取上面那一条 `CONST_HEAD` —— 扫面与定点取值必须是同一把尺子，否则会出现
       「这份文件被扫到了，但账上那条按老形状找不到」这种自相矛盾的红。 */
    const re = new RegExp(
      `${CONST_HEAD}${name}\\s*=\\s*(-?\\d[\\d_]*(?:\\.\\d+)?)(?=[;,\\s])`,
      "m",
    );
    const raw = re.exec(text)?.[1];
    return raw === undefined ? { missing: "源码里找不到该常量声明" } : { value: num(raw) };
  };

  const located = entries.filter((e) => sourceValue(e.file, e.const).value !== undefined);

  // 自证：提取本身要真的抓到东西（正则写漂 ⇒ 两侧都空集 ⇒ 恒绿）。
  if (entries.length < minEntries) {
    problems.push(
      `账里只有 ${entries.length} 条（下限 ${minEntries}）⇒ 要么账被清空，要么判据文件被搬走：` +
        "这一格不能按「全部一致」念。",
    );
  } else if (located.length !== entries.length) {
    problems.push(
      `账里 ${entries.length} 条只有 ${located.length} 条在源码里定位得到 —— ` +
        "改名 / 搬文件会让这条判据静默放过它本来要守的那些数。",
    );
  }

  // 1) 账 ⇄ 源码
  for (const e of entries) {
    const got = sourceValue(e.file, e.const);
    if (got.value === undefined) {
      problems.push(`${e.file} :: ${e.const} —— ${got.missing}（账上记的是 ${e.value}）`);
      continue;
    }
    if (got.value === e.value) {
      continue;
    }
    const line = `${e.file} :: ${e.const} 源码 ${got.value} ≠ 账 ${e.value}${e.unit ? `（${e.unit}）` : ""}`;
    if (e.kind === "report") {
      notes.push(`${line} —— 这一条是 report（不是松紧量），只报不拦`);
      continue;
    }
    const looser = isLooser(e, e.value, got.value);
    problems.push(
      `${line} ⇒ 源码与账不同步。这次是**${looser ? "变松（放宽判据）" : "变严"}**：${
        looser
          ? `要放宽就把账一起改成 ${got.value} 并写 movedFrom / movedIssue —— 让它在 diff 里显形，而不是只动源码`
          : "收紧也要同批改账，否则下一次有人「顺手复原」就没人看得出来"
      }`,
    );
  }

  // 2) 同组同数
  /** @type {Map<string, Array<{at: string, value: number}>>} */
  const groups = new Map();
  for (const e of entries) {
    if (!e.group) {
      continue;
    }
    const got = sourceValue(e.file, e.const);
    if (got.value === undefined) {
      continue;
    }
    const list = groups.get(e.group) ?? [];
    list.push({ at: `${e.file}::${e.const}`, value: got.value });
    groups.set(e.group, list);
  }
  for (const [g, list] of groups) {
    const vals = [...new Set(list.map((x) => x.value))];
    if (vals.length > 1) {
      problems.push(
        `组 ${g} 要求同数，实测 ${list.map((x) => `${x.at}=${x.value}`).join(" / ")}` +
          " —— 只改一把尺子 = 半边失效（两个判据会互相说对方错了）。",
      );
    }
  }

  // 3) 未入账的顶层数值 —— 输入面是**磁盘上的判据文件**，不是账上点名的那些
  //    （ISSUE #2188：从账里推面 ⇒ 整份没进账的文件根本不进循环）。
  const ledgerFiles = [...new Set(entries.map((e) => e.file))];
  const filesToScan = [...new Set([...(scanFiles ?? ledgerFiles), ...ledgerFiles])];
  for (const f of filesToScan) {
    const text = readSource(f);
    if (text === null) {
      continue;
    }
    /** @type {string[]} */
    const names = [];
    for (const m of text.matchAll(CONST_DECL)) {
      const name = m[1];
      if (name === undefined) {
        continue;
      }
      names.push(name);
    }
    if (names.length === 0) {
      continue;
    }
    const inLedger = new Set(entries.filter((e) => e.file === f).map((e) => e.const));
    /* 整份没进账 ⇒ 这一格里它一个字都不被判。单列一句而不是并入下面那条：
       话术要点名「这份文件从没被这本账看过」，否则读者只会以为自己漏登记了一个数。
       只报数名、不报数值 —— 数值在账里才对读者可见。 */
    if (inLedger.size === 0) {
      problems.push(
        `${f} 里扫到 ${names.length} 个顶层具名数值（${names.join(" / ")}），` +
          "而账里**一条都没有** ⇒ 这份文件整体不在本判据的覆盖面内。出路仍是那两条：" +
          '是承重的入账（threshold / floor），不是承重的也以 "kind": "report" 入账' +
          "—— 入账这个动作本身就是那次判断。",
      );
      continue;
    }
    for (const name of names) {
      if (!inLedger.has(name)) {
        problems.push(
          `${f} 里有顶层数值 ${name} 而账上没有 —— 是承重的就入账（threshold / floor），` +
            '不是承重的也以 "kind": "report" 入账：入账这个动作本身就是那次判断。',
        );
      }
    }
  }

  // 4) 相对主干变松要签字
  if (masterEntries) {
    for (const e of entries) {
      const prev = masterEntries.get(`${e.file}#${e.const}`);
      if (!prev || e.kind === "report" || e.value === prev.value) {
        continue;
      }
      if (!isLooser(e, prev.value, e.value)) {
        continue;
      }
      const signed =
        Number(e.movedFrom) === prev.value && /^#\d{2,}$/.test(String(e.movedIssue ?? ""));
      if (!signed) {
        problems.push(
          `${e.file}#${e.const} 相对主干是**放宽**（${prev.value} → ${e.value}），` +
            `但账上没有签字 —— 写 "movedFrom": ${
              prev.value
            }, "movedIssue": "#<issue号>" 再来（放宽判据要有一份说清为什么的单子，不是改个数字）。`,
        );
      }
    }
  } else {
    notes.push("主干上还没有这本账 ⇒ 「相对主干放宽要签字」那一判本轮无从比较（不是「已通过」）。");
  }

  return { problems, notes };
}

/**
 * 真实 IO 的那几件：读源码、读本机账、读主干账、从磁盘现算「哪些文件算判据」。
 *
 * @param {string} file 相对仓库根的判据文件
 * @returns {string | null} 读不到（文件不在）时返回 null，由调用方念成「定位不到」
 */
/**
 * 这份账目**在这一轮的对象树上压根没有**（ISSUE #6069）。
 *
 * 现场：账里登记一份新判据的 `RULE_VERSION`，本地这棵树上源码在、判得绿；而
 * `pnpm ship` 阶段 0 的合并态复算（`ship-merge-state.mjs`）把账从合并树取出来、
 * **铺在基线树上跑判据** —— 基线侧还没有那份新文件，于是判据报「文件不存在（账上
 * 记的是 N）」，人回本地怎么跑都复现不出来（实测：本地 `✓ 63 条`，合并态快照 `✗ 2 处`）。
 *
 * 口径与 `check-ts-nocheck-ledger.cjs` 的 `absentInTree()` 同一条：区分「账陈旧」与
 * 「这一棵树还没收到这份文件」要看那个路径**在 git 里存不存在**，不是看 `fs` 读不读得到
 * —— 合并态快照里 `fs` 看到的是铺出来的那一层。仓库外 / 非 git 目录（临时夹具）里
 * `git` 会失败，那一支回落老口径（照判「文件不存在」），因为夹具里没有第二棵树。
 *
 * @param {string} file 仓库根相对路径
 * @returns {boolean} true = 这份账目在这一轮的对象树上缺席（不是它陈旧）
 */
/**
 * 这棵树**自带版控身份**吗（`git rev-parse --show-toplevel` 答得出来）。
 *
 * 不用 `fs.existsSync(path.join(root, ".git"))`：那是硬拼 `.git` 路径，而
 * `scripts/lib/git-dir.mjs` 是「`.git` 可能是文件、可能被 `GIT_DIR` 挪走」的唯一实现
 * （`check-git-dir-literal-scan` 就是用来拦这种硬拼的）。结果缓存一次 —— 这条判据
 * 每轮要给每条账目问一遍，而 `git rev-parse` 是子进程。
 *
 * @returns {boolean}
 */
let gitCheckoutCache = /** @type {boolean | null} */ (null);
function isGitCheckout() {
  if (gitCheckoutCache === null) {
    gitCheckoutCache = resolveRepoRoot(ROOT) !== null;
  }
  return gitCheckoutCache;
}

/* 一次 `git ls-files -z` 取全树集合，换掉逐条 `--error-unmatch`（判据语义不变）。 */
let treeFilesCache = /** @type {Set<string> | false | null} */ (null);
function treeFiles() {
  if (treeFilesCache === null) {
    const r = spawnSync("git", ["-c", "core.quotePath=false", "ls-files", "-z"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    treeFilesCache =
      r.error || r.status !== 0 ? false : new Set(r.stdout.split("\0").filter((x) => x !== ""));
  }
  return treeFilesCache;
}

/** @param {string} file 仓库根相对路径 */
function absentInTree(file) {
  /* 夹具 / 非检出没有「另一棵树」，回落老口径（同 check-ts-nocheck-ledger.cjs）。 */
  if (!isGitCheckout()) {
    return false;
  }
  const files = treeFiles();
  return files === false ? false : !files.has(file.replaceAll("\\", "/"));
}

/**
 * 读一份判据源码；这一轮的对象树上没有它时返回 `null`。
 *
 * @param {string} file
 */
function realReadSource(file) {
  const abs = path.join(ROOT, file);
  try {
    return fs.readFileSync(abs, "utf8");
  } catch {
    /* 缺席与「读不到」是两件事：前者是这一棵树还没有这份账目（进 `absentInTree` 那一档，
     * 不算陈旧），后者才是真故障 —— 但它会在 `analyze` 里以「文件不存在」显形。 */
    return null;
  }
}

/**
 * 扫描根 —— 「门禁链里被按名字调起的判定脚本」∪ `scripts/check-*.cjs` 名字族兜底，
 * **从磁盘现算**（ISSUE #2383）。
 *
 * 这一行就是 ISSUE #2188 的全部内容：旧写法的输入面是「账上点名的文件」，于是**整份没进账
 * 的判据文件根本不进循环**，它那几个顶层数值一个字都不被判 —— 而这条判据的本职恰恰是
 * 「新建判据的那一笔要显形」。#2157 那批新建 `check-tracked-secrets.cjs` 时，四个下限是
 * 作者**自己记得**去入账的；没记得的话，这一格当场也是绿的（同 #2156 文件头那一型的第二次
 * 出现，对象换成了它自己）。
 *
 * #2383 补的那一半：`check-*.cjs` 名字族之外，**凡是门禁链按名字调起的判据**（`shell-gate.mjs`
 * / `storybook-check.mjs` 这些名字不叫 check- 的，#1444 残活 A / #1451）数值同样要有人守。
 * 链的现算**只有一份实现**（`gate-chain-scripts.cjs`，与 `check-gate-executors.cjs` 共用）
 * —— 两处各算一份必然漂（§12.12），漂的形态就是「这条判据有执行者、它的数值却没人看」。
 *
 * 链外的两类**刻意不进**，边界写在账的 `$notCovered` 里：
 *   · 只在平台档（`.cnb.yml`）调起的 `ci-*.mjs` —— 门禁链口径刻意不读 `.cnb.yml`
 *     （AGENTS 硬规则 7），与 `check-gate-executors.cjs` 同一条边界；
 *   · 编排器与流程件（`quality-gate.mjs` / `ship-*.mjs`）—— 它们不是判据，
 *     没有自己「什么算违规」的数值。
 *
 * @returns {string[]} 相对仓库根的路径
 */
function scanJudgeFiles() {
  const chain = gateChainPaths();
  /* 判据在 scripts/gates/（#3930）；根目录那一层保留同扫，防将来有判据落回平铺位。 */
  const checkFamily = [path.join(ROOT, "scripts"), path.join(ROOT, "scripts", "gates")].flatMap(
    (dir) =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && /^check-.*\.cjs$/.test(e.name))
        .map((e) => path.relative(ROOT, path.join(dir, e.name)).split(path.sep).join("/")),
  );
  const coverageDir = path.join(ROOT, "scripts", "gates", "coverage");
  const coverageFiles = fs.existsSync(coverageDir)
    ? fs
        .readdirSync(coverageDir)
        .filter((name) => /^thresholds-.*\.mjs$/.test(name))
        .map((name) => `scripts/gates/coverage/${name}`)
    : [];
  return [...new Set([...chain, ...checkFamily, ...coverageFiles])];
}

/**
 * 读账目。返回元素的字段形状在这里收口：`check-gate-thresholds.cjs` 是 `.cjs`，而主
 * `tsconfig.json` 的 `allowJs`+`checkJs` 会沿 import 图把它纳入类型面（§13.5.14.1），
 * 所以 `entries` 的形态必须显式写下来，否则下游 `filter((e) => …)` 的 `e` 是隐式 any。
 *
 * @returns {GateThreshold[]}
 */
function readLedger() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, LEDGER_REL), "utf8")).entries;
}

/**
 * 主干上那本账（相对放宽的基准）。取不到（首次落地 / 无 origin/master）返回 null，
 * 由 `analyze()` 念成「这一轮无从比较」而不是「这一轮一致」。
 *
 * @returns {Map<string, GateThreshold> | null}
 */
function masterLedger() {
  try {
    const out = execFileSync("git", ["show", `origin/master:${LEDGER_REL}`], {
      cwd: ROOT,
      encoding: "utf8",
      // stderr 不转发：主干上还没有这本账时 git 会打一行 fatal，那是实现细节不是结论。
      stdio: ["ignore", "pipe", "ignore"],
    });
    /** @type {GateThreshold[]} */
    const list = JSON.parse(out).entries ?? [];
    /** @type {Map<string, GateThreshold>} */
    const map = new Map();
    for (const e of list) {
      map.set(`${e.file}#${e.const}`, e);
    }
    return map;
  } catch {
    return null;
  }
}

function main(argv = process.argv.slice(2)) {
  const args = new Set(argv);
  const REPORT_ONLY = args.has("--report");
  const AS_JSON = args.has("--json");
  if (!fs.existsSync(path.join(ROOT, LEDGER_REL))) {
    process.stdout.write(
      `[gate-thresholds] 读不到账 ${LEDGER_REL} ⇒ 这一格没有结论（不是「一致」）\n`,
    );
    return 2;
  }
  let entries;
  try {
    entries = readLedger();
  } catch (error) {
    process.stdout.write(
      `[gate-thresholds] 账解析失败：${error instanceof Error ? error.message : String(error)} ⇒ 不构成结论\n`,
    );
    return 2;
  }
  /* 账里那些「这一轮的对象树还没有它的源文件」的条目先摘掉：它们不是陈旧，是这份
   * 快照还没收到那一侧（见 `absentInTree`）。摘掉的条数进读数，不静默。 */
  const absent = entries.filter((e) => absentInTree(e.file));
  const liveEntries = entries.filter((e) => !absentInTree(e.file));
  const { problems, notes } = analyze({
    entries: liveEntries,
    readSource: realReadSource,
    masterEntries: masterLedger(),
    scanFiles: scanJudgeFiles(),
  });
  try {
    const current = loadCurrentCoverageThresholds(ROOT).thresholds;
    const baseline = loadBaselineCoverageThresholds(ROOT);
    const coverage = analyzeCoverageThresholds({
      current,
      baseline: baseline === null ? null : baseline.thresholds,
      signedDrops: readSignedDrops(ROOT),
    });
    problems.push(...coverage.problems);
    notes.push(...coverage.notes);
  } catch (error) {
    process.stdout.write(
      `[gate-thresholds] 覆盖率门槛读数失败：${error instanceof Error ? error.message : String(error)} ⇒ 不构成结论\n`,
    );
    return 2;
  }
  if (absent.length > 0) {
    process.stdout.write(
      `[gate-thresholds] ${absent.length} 条账目的源文件不在这棵树上（合并态快照 / 稀疏检出，不算陈旧）：` +
        `${absent.map((e) => e.file).join("、")}\n`,
    );
  }
  for (const n of notes) {
    process.stdout.write(`[gate-thresholds] ⚠ ${n}\n`);
  }
  if (AS_JSON) {
    process.stdout.write(
      `${JSON.stringify({ entries: entries.length, problems, notes }, null, 2)}\n`,
    );
    return problems.length && !REPORT_ONLY ? 1 : 0;
  }
  if (problems.length === 0) {
    process.stdout.write(
      `[gate-thresholds] ✓ ${entries.length} 条承重数值与账一致（含组内同数与未入账检查）。\n`,
    );
    return 0;
  }
  process.stdout.write(`[gate-thresholds] ✗ ${problems.length} 处判据自身的数值与账不一致：\n`);
  for (const p of problems) {
    process.stdout.write(`  · ${p}\n`);
  }
  process.stdout.write(
    `\n账：${LEDGER_REL}（方向逐条记 —— threshold 阻断阈值、floor 防静默失效的地板、report 只报不拦）\n`,
  );
  return REPORT_ONLY ? 0 : 1;
}

module.exports = { analyze, isLooser, num, main, MIN_ENTRIES, scanJudgeFiles };

if (require.main === module) {
  process.exit(main());
}
