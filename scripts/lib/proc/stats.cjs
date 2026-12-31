/**
 * 工具脚本的子进程与复用读数（跨脚本共享）。
 *
 * 每条进程在退出时把本进程内的读数追加进 `COMFY_PROC_LEDGER`（或 `$LOGD/proc.jsonl`）：
 * 子进程数、git 子进程数、复用快照次数与脚本墙钟。记账失败只吞掉，不影响判决。
 */
const fs = require("node:fs");
const path = require("node:path");

/** @returns {{spawns: number, gitSpawns: number, reused: number, reuseKinds: Record<string, number>, startedAt: number, flushed: boolean}} */
function createState() {
  return {
    spawns: 0,
    gitSpawns: 0,
    reused: 0,
    reuseKinds: {},
    startedAt: Date.now(),
    flushed: false,
  };
}

let currentState = createState();

/** @returns {{spawns: number, gitSpawns: number, reused: number, reuseKinds: Record<string, number>, startedAt: number, flushed: boolean}} */
function state() {
  return currentState;
}

/** @returns {string | null} */
function ledgerFile() {
  const explicit = process.env["COMFY_PROC_LEDGER"];
  if (typeof explicit === "string" && explicit.trim() !== "") {
    return explicit;
  }
  const logd = process.env["LOGD"];
  if (typeof logd === "string" && logd.trim() !== "") {
    return path.join(logd, "proc.jsonl");
  }
  return null;
}

/** @param {string} command */
function isGit(command) {
  const base = path.basename(String(command)).toLowerCase();
  return base === "git" || base === "git.exe";
}

/**
 * 记录一次子进程启动（结果字段可缺，只作为读数）。
 * @param {string} command
 * @param {string[]} [args]
 * @param {{ms?: number, status?: number | null, timedOut?: boolean}} [info]
 */
function noteSpawn(command, args = [], info = {}) {
  const st = state();
  st.spawns += 1;
  if (isGit(command)) {
    st.gitSpawns += 1;
  }
  void args;
  void info;
}

/**
 * 记录一次「本来要再起一个进程 / 再扫一遍全仓，但复用了共享快照」。
 * @param {string} kind
 * @param {number} [count]
 */
function noteReuse(kind, count = 1) {
  if (!Number.isFinite(count) || count <= 0) {
    return;
  }
  const st = state();
  st.reused += count;
  st.reuseKinds[kind] = (st.reuseKinds[kind] ?? 0) + count;
}

/** 把本进程读数追加进账本；无账本路径或已写则跳过。 */
function flush() {
  const st = state();
  if (st.flushed) {
    return;
  }
  const file = ledgerFile();
  if (!file) {
    return;
  }
  st.flushed = true;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const record = {
      pid: process.pid,
      script: process.argv[1] ? path.resolve(process.argv[1]) : "",
      at: new Date().toISOString(),
      ms: Math.max(0, Date.now() - st.startedAt),
      spawns: st.spawns,
      gitSpawns: st.gitSpawns,
      reused: st.reused,
      reuseKinds: st.reuseKinds,
    };
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  } catch {
    // 记账线路不阻断任何工具脚本。
  }
}

process.on("exit", flush);

/**
 * 读取账本并聚合。
 * @param {string} file
 */
function aggregateLedgerFile(file) {
  /** @type {Map<string, {script: string, records: number, ms: number, spawns: number, gitSpawns: number, reused: number}>} */
  const byScript = new Map();
  let records = 0;
  let spawns = 0;
  let gitSpawns = 0;
  let reused = 0;
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return { records: 0, spawns: 0, gitSpawns: 0, reused: 0, scripts: [] };
  }
  if (typeof text !== "string") {
    return { records: 0, spawns: 0, gitSpawns: 0, reused: 0, scripts: [] };
  }
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") {
      continue;
    }
    const nSpawns = Number(parsed.spawns) || 0;
    const nGit = Number(parsed.gitSpawns) || 0;
    const nReused = Number(parsed.reused) || 0;
    const ms = Number(parsed.ms) || 0;
    records += 1;
    spawns += nSpawns;
    gitSpawns += nGit;
    reused += nReused;
    const rawScript = typeof parsed.script === "string" ? parsed.script : "";
    const script = rawScript ? path.basename(rawScript.replaceAll("\\", "/")) : "(unknown)";
    const cur = byScript.get(script) ?? {
      script,
      records: 0,
      ms: 0,
      spawns: 0,
      gitSpawns: 0,
      reused: 0,
    };
    cur.records += 1;
    cur.ms += ms;
    cur.spawns += nSpawns;
    cur.gitSpawns += nGit;
    cur.reused += nReused;
    byScript.set(script, cur);
  }
  const scripts = [...byScript.values()].sort((a, b) => b.ms - a.ms || b.spawns - a.spawns);
  return { records, spawns, gitSpawns, reused, scripts };
}

/** 测试用：清空当前进程读数。 */
function resetForTests() {
  currentState = createState();
}

module.exports = {
  noteSpawn,
  noteReuse,
  flush,
  aggregateLedgerFile,
  ledgerFile,
  resetForTests,
};
