// 把本机攒下的 object_info 快照（data/object-info-cache.json）合并进**编译期
// 基线**（src/lib/comfyui/object-info-baseline.json，入库跟代码走）—— 让每个
// 新装的用户开箱即得 COMBO 候选，不必等 ComfyUI 在线重拉（与
// size-preset-defaults.json 同一分工口径）。
//
// 用法：node tools/scripts/object-info-baseline-sync.mjs [--dry] [--version <v>]
//   --version  显式指定本次播种的 ComfyUI 版本（缺省读本机在线 /system_stats）。
// 合并规则：同一类两侧都有时 `at`（最近在线确认时间）大者胜。
// 基线只保留消费方真正读取的 def 字段（input / input_order / python_module /
// name），其余字段在写入时裁掉，避免完整 object_info 信封的无用体积入库。
// 同名类的 COMBO 候选集合发生**实质变化**时打印冲突提示：不同机器装了不同
// 自定义节点包时，同名类的候选会互相覆盖，提示让人确认而不是静默吞掉。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const REPO_ROOT = process.cwd();
const LOCAL = path.join(REPO_ROOT, "data", "object-info-cache.json");
const BASELINE = path.join(REPO_ROOT, "src/lib/comfyui/object-info-baseline.json");
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const versionIdx = args.indexOf("--version");
let explicitVersion;
if (versionIdx === -1) {
  explicitVersion = undefined;
} else {
  explicitVersion = args[versionIdx + 1];
}

const KEEP_DEF_KEYS = new Set(["input", "input_order", "python_module", "name"]);

/** @typedef {{at?: number | undefined, def?: Record<string, unknown> | undefined}} CachedEntry */
/** @typedef {{meta?: {comfyuiVersion?: string|null, generatedAt?: number}, classes?: Record<string, CachedEntry>}} CacheFile */

/** @param {string} file @returns {Promise<CacheFile>} */
const read = async (file) => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return {};
  }
};

/** @param {Record<string, unknown>} def */
const slimDef = (def) => {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of Object.keys(def)) {
    if (KEEP_DEF_KEYS.has(key)) {
      out[key] = def[key];
    }
  }
  return out;
};

/**
 * 普通对象守卫（排除 null / 数组）。
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** 把列表里的字符串项收进候选集合。
 * @param {Array<unknown>} list
 * @param {Set<string>} out
 */
const addStringValues = (list, out) => {
  for (const v of list) {
    if (typeof v === "string") {
      out.add(v);
    }
  }
};

/** 取一个 def 里的 COMBO 候选集合（用于冲突对比）。 @param {Record<string, unknown>} def */
const comboCandidates = (def) => {
  /** @type {Set<string>} */
  const out = new Set();
  if (!isRecord(def["input"])) {
    return out;
  }
  for (const group of Object.values(def["input"])) {
    if (!isRecord(group)) {
      continue;
    }
    for (const spec of Object.values(group)) {
      if (Array.isArray(spec)) {
        const head = spec[0];
        const list = Array.isArray(head)
          ? head
          : isRecord(spec[1])
            ? spec[1]["options"]
            : undefined;
        if (Array.isArray(list)) {
          addStringValues(list, out);
        }
      }
    }
  }
  return out;
};

/**
 * 两个候选集合是否有实质差异（忽略顺序，比对称差）。
 * @param {Set<string>} a
 * @param {Set<string>} b
 */
const candidatesDiffer = (a, b) => {
  if (a.size !== b.size) {
    return true;
  }
  for (const v of a) {
    if (!b.has(v)) {
      return true;
    }
  }
  return false;
};

/** 读本机在线 ComfyUI 版本；读不到返回 null。 @returns {Promise<string|null>} */
const probeVersion = async () => {
  if (explicitVersion) {
    return explicitVersion;
  }
  try {
    const res = await fetch("http://127.0.0.1:8188/system_stats", {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      return null;
    }
    const data = await res.json();
    const version = data?.system?.comfyui_version;
    return typeof version === "string" && version.length > 0 ? version : null;
  } catch {
    return null;
  }
};

const local = await read(LOCAL);
const baseline = await read(BASELINE);
const merged = { ...baseline.classes };
let added = 0;
let updated = 0;
const conflicts = [];
for (const [name, entry] of Object.entries(local.classes ?? {})) {
  const prev = merged[name];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  const prevEntry = prev === undefined ? undefined : prev;
  if (prevEntry === undefined || (entry.at ?? 0) >= (prevEntry.at ?? 0)) {
    if (prevEntry === undefined) {
      added += 1;
    } else {
      updated += 1;
      /* 同名类候选集合变了 ⇒ 很可能是不同机器装了不同自定义节点包。 */
      const before = comboCandidates(prevEntry.def ?? {});
      const after = comboCandidates(entry.def ?? {});
      if (before.size > 0 && candidatesDiffer(before, after)) {
        conflicts.push(name);
      }
    }
    merged[name] = { at: entry.at, def: slimDef(entry.def ?? {}) };
  }
}

const kept = Object.keys(merged).length;
console.log(
  `本机 ${Object.keys(local.classes ?? {}).length} 类 · 基线 ${Object.keys(baseline.classes ?? {}).length} 类 → 合并 ${kept} 类（新增 ${added}、更新 ${updated}）`,
);
if (conflicts.length > 0) {
  console.log(`⚠ 同名类候选发生实质变化，请确认不是不同节点包互相覆盖：${conflicts.join("、")}`);
}
if (dry) {
  console.log("--dry：未写文件");
} else {
  /* 写盘那一半放在 `else` 里而不是「`process.exit(0)` 之后」：后者会截断尚未 flush 的
   * stdout（`no-process-exit`），而这里没有「必须立刻掐断」的理由。 */
  const version = await probeVersion();
  const out = {
    meta: {
      comfyuiVersion: version,
      generatedAt: Date.now(),
    },
    classes: merged,
  };
  await mkdir(path.dirname(BASELINE), { recursive: true });
  await writeFile(
    BASELINE,
    `${JSON.stringify(out, null, 2)}
`,
    "utf8",
  );
  console.log(
    `已写入 ${path.relative(REPO_ROOT, BASELINE)}（播种版本 ${version ?? "未知"}，提交进仓库即可让全员开箱即得）`,
  );
}
