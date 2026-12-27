// ── object_info 的磁盘持久缓存 ──────────────────────────────────────────
//
// ComfyUI 的 COMBO 候选唯一权威是 /api/object_info，此前它只有**进程内**的
// 5 分钟正缓存 + 30s 负缓存：ComfyUI 不可达（未启动 / 重启窗口期）时派值侧
// 拿不到候选，`aspect_ratio` 这类 COMBO 口会被写成短标签（"16:9"），被
// comfy-cli 对照服务端校验拒收（表现为「工作流校验未通过」）。
//
// 这里把逐类拉到的节点定义**落盘**，并做两层读：
//   · 编译期基线（`src/lib/comfyui/object-info-baseline.json`，**入库、跟代码走**）
//     —— 让每个新装的用户开箱即得，不必等 ComfyUI 在线重拉一遍（与
//     `size-preset-defaults.json` 同一分工：基线随代码更新，运行期只读）；
//   · 本机缓存（`data/object-info-cache.json`，不入库）—— 在线时随每次成功
//     拉取刷新（write-behind，不阻塞调用方）；读取时本机条目**按新鲜度盖过**
//     基线。基线的更新走 `tools/scripts/object-info-baseline-sync.mjs` 把本机
//     快照合并进去再提交。
// 离线时派值侧回落这两层的并集 —— 候选列表在 ComfyUI 停机窗口期依旧可得，
// 正常派出全标签。
//
// 路径口径与 `~/lib/log/log-paths.ts` 一致：standalone 桌包由启动器注入
// `COMFY_APP_DATA_DIR` 作运行期可写数据根，开发态回退 `process.cwd()`。
//
// §18.4 三选一：本模块是第三类（纯 Node 宿主可加载）——只有 `node:fs` /
// `node:path` 两条 value import，不引 server-only 侧模块（MCP stdio 宿主经
// workflow-run → workflow-detail 会加载到本模块，挂 server-only 会让宿主
// 加载即 throw，与 `size-preset-fs.server.ts` 头注同一口径）。
import { promises as fs } from "node:fs";
import path from "node:path";

import { fireAndForget } from "~/lib/async/async-action";
import { isRecord } from "~/lib/is-record";
import { compareText } from "~/lib/ordered-set";
import type { ObjectInfo, ObjectInfoClassDef } from "~/lib/comfyui/raw";

/** 磁盘缓存文件（应用数据根相对路径）。 */
export const OBJECT_INFO_CACHE_REL_PATH = path.join("data", "object-info-cache.json");

/** 编译期基线（仓库根相对路径，入库跟代码走；运行期只读，见文件头）。 */
export const OBJECT_INFO_BASELINE_REL_PATH = "src/lib/comfyui/object-info-baseline.json";

/** 单条缓存记录（`at` 是最近一次在线确认时间；基线条目恒为 0 = 未在线确认）。
 *  读取侧合并时 `at` 大者胜 —— 本机在线刷新过的条目盖过基线里的旧快照。 */
type CachedClassEntry = { at: number; def: ObjectInfoClassDef };

type ObjectInfoCacheFile = { classes: Record<string, CachedClassEntry> };

/** 基线元信息：播种时的 ComfyUI 版本与生成时间，供缓存查看界面判「这份基线是不是过期了」。 */
export type ObjectInfoBaselineMeta = {
  /** 播种时在线 ComfyUI 的 `system.comfyui_version`；读不到为 null。 */
  comfyuiVersion: string | null;
  /** 基线播种/合并的墙钟时间（毫秒）；老基线没记时为 0。 */
  generatedAt: number;
};

/** 单个类的缓存视图：给查看界面用，带来源与新鲜度，不含完整 def。 */
export type ObjectInfoClassView = {
  /** 最近一次在线确认时间（毫秒）；基线未在线确认为 0。 */
  at: number;
  /** required + optional 里的 COMBO 字段数（候选概览，不下发整份候选）。 */
  comboFieldCount: number;
  name: string;
  /** 节点来自哪个 Python 模块（`def.python_module`）；用于识别第三方节点。 */
  pythonModule: string | null;
  /** 这个类当前生效的定义来自哪一层。 */
  source: "baseline" | "local";
};

/** 三层缓存的可观测快照：编译期基线 / 本机快照 / 运行时内存，各自的类数与时间。
 *  只下发表层统计 + 类清单，`def` 按类单独取（避免一次吐 4.7 MB）。 */
export type ObjectInfoCacheSnapshot = {
  baseline: { classCount: number; meta: ObjectInfoBaselineMeta };
  classes: Array<ObjectInfoClassView>;
  local: { classCount: number; updatedAt: number };
  /** 基线打底、本机按新鲜度盖过之后的实际生效表。 */
  merged: { classCount: number };
};

/** 编译期基线（进程内只读一份）与本机缓存（write-behind）的合并镜像。 */
let cacheMirror: ObjectInfoCacheFile | undefined;
/** 基线 meta（与 `cacheMirror` 同批从基线文件读出）。 */
let baselineMeta: ObjectInfoBaselineMeta = { comfyuiVersion: null, generatedAt: 0 };
/** 基线原始条目（含每类 `at`）：查看界面据此判定生效定义来自哪一层。 */
let baselineClasses: Record<string, CachedClassEntry> = {};
/** 两层读取的单例：persist / read 共用同一次磁盘装载，消除冷启动竞态。 */
let readyPromise: Promise<ObjectInfoCacheFile> | null = null;
/** 本机新增 / 刷新的条目：flush 只写这一份，基线条目不会被打回文件。 */
let localClasses: Record<string, CachedClassEntry> | undefined;
let flushTimer: ReturnType<typeof setTimeout> | undefined;

const dataFile = (): string =>
  path.join(
    /*turbopackIgnore: true*/ process.env["COMFY_APP_DATA_DIR"] ?? process.cwd(),
    OBJECT_INFO_CACHE_REL_PATH,
  );

/** 基线随代码走：正式包里可能没有源码目录，读不到就算了（回落空）。 */
const baselineFile = (): string =>
  path.join(/*turbopackIgnore: true*/ process.cwd(), OBJECT_INFO_BASELINE_REL_PATH);

/* SAFETY: 外层只校验「是对象」，单条 def 由读取点按形态兜底（与 raw.ts 的
 * object_info 形状契约同一策略：坏条目剔除，不让一份坏文件拖垮整张缓存）。 */
/* 未知对象 → 类定义（ObjectInfoClassDef 是带索引签名的开放形状）：逐键拷贝，
 * 不用 `as` —— 严格档禁不安全断言，逐键写入是等价的窄化方式。 */
function toClassDef(value: Record<string, unknown>): ObjectInfoClassDef {
  const out: ObjectInfoClassDef = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = item;
  }
  return out;
}

function normalizeCacheFile(parsed: unknown): ObjectInfoCacheFile {
  const top = isRecord(parsed) ? parsed : undefined;
  const classes = top !== undefined && isRecord(top["classes"]) ? top["classes"] : undefined;
  if (classes === undefined) {
    return { classes: {} };
  }
  const out: Record<string, CachedClassEntry> = {};
  for (const [name, entry] of Object.entries(classes)) {
    if (!isRecord(entry) || !isRecord(entry["def"])) {
      continue;
    }
    out[name] = {
      at: typeof entry["at"] === "number" ? entry["at"] : 0,
      def: toClassDef(entry["def"]),
    };
  }
  return { classes: out };
}

async function readFileOr(file: string): Promise<ObjectInfoCacheFile> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return { classes: {} };
  }
  try {
    return normalizeCacheFile(JSON.parse(raw));
  } catch {
    /* 坏 JSON：按「没有这份」处理 —— 本机缓存坏了下次在线拉取会重写整份。 */
    return { classes: {} };
  }
}

/** 读基线 meta（`{ meta: {...}, classes: {...} }`）：老基线没有 meta 时给零值。 */
async function readBaselineMeta(): Promise<ObjectInfoBaselineMeta> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(baselineFile(), "utf8"));
    if (!isRecord(parsed) || !isRecord(parsed["meta"])) {
      return { comfyuiVersion: null, generatedAt: 0 };
    }
    const meta = parsed["meta"];
    return {
      comfyuiVersion: typeof meta["comfyuiVersion"] === "string" ? meta["comfyuiVersion"] : null,
      generatedAt: typeof meta["generatedAt"] === "number" ? meta["generatedAt"] : 0,
    };
  } catch {
    return { comfyuiVersion: null, generatedAt: 0 };
  }
}

/** 两层一次读完（单例）：基线打底、本机条目按 `at` 盖过；合并结果进程内缓存。 */
async function ready(): Promise<ObjectInfoCacheFile> {
  readyPromise ??= (async () => {
    const [baseline, localFile, meta] = await Promise.all([
      readFileOr(baselineFile()),
      readFileOr(dataFile()),
      readBaselineMeta(),
    ]);
    baselineMeta = meta;
    baselineClasses = baseline.classes;
    localClasses = localFile.classes;
    const merged: Record<string, CachedClassEntry> = { ...baseline.classes };
    for (const [name, entry] of Object.entries(localFile.classes)) {
      const base = merged[name];
      if (!base || entry.at >= base.at) {
        merged[name] = entry;
      }
    }
    cacheMirror = { classes: merged };
    return cacheMirror;
  })();
  return readyPromise;
}

/** write-behind：2s 防抖合并写**本机缓存**（基线只读，不回写）；失败走
 *  `fireAndForget` 的明确通道 —— 缓存写失败不反噬派值链。 */
function scheduleFlush(): void {
  if (flushTimer !== undefined) {
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    const snapshot = localClasses;
    if (!snapshot) {
      return;
    }
    fireAndForget(
      fs
        .mkdir(path.dirname(dataFile()), { recursive: true })
        .then(() => fs.writeFile(dataFile(), JSON.stringify({ classes: snapshot }), "utf8")),
      () => {
        /* 落盘失败（目录不可写等）：缓存退化为纯进程内，不影响本次派值。 */
      },
    );
  }, 2000);
  /* Node 下 unref 掉，不让未决的防抖定时器拖住进程退出。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  flushTimer.unref?.();
}

/** 在线拉到节点定义后记入本机缓存（write-behind 刷新，见文件头「定期拉取更新」）。
 *  `defs` 与逐类拉取的返回同形状（`fetchObjectInfoClasses` 拼装物或全量响应）。 */
export function persistObjectInfoClasses(defs: ObjectInfo): void {
  const at = Date.now();
  /* 冷启动也可能（在线拉取常常先于任何缓存读发生）：挂到同一份 ready 上，
   * 合并进装载结果 —— 不覆盖抹掉磁盘上本进程未见过的条目。 */
  fireAndForget(
    ready().then((mirror) => {
      const local = localClasses ?? {};
      localClasses = local;
      for (const [name, def] of Object.entries(defs)) {
        const prev = mirror.classes[name];
        if (prev && prev.at >= at) {
          continue;
        }
        local[name] = { at, def };
        mirror.classes[name] = { at, def };
      }
      scheduleFlush();
    }),
    () => {
      /* 缓存装载失败：这次刷新悬空，派值链不受影响（下一次在线拉取再补）。 */
    },
  );
}

/** 读磁盘缓存里指定类的节点定义（进程内镜像优先）。缺哪个类就缺哪项，
 *  与「在线逐类拉取、一类失败不拖垮整张」的降级口径一致。 */
export async function readCachedObjectInfoClasses(
  classTypes: ReadonlyArray<string>,
): Promise<ObjectInfo | null> {
  const mirror = await ready();
  const out: ObjectInfo = {};
  for (const name of classTypes) {
    const hit = mirror.classes[name];
    if (hit) {
      out[name] = hit.def;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 读磁盘缓存里**全部**类（全量拉取失败时的回落）。 */
export async function readAllCachedObjectInfo(): Promise<ObjectInfo | null> {
  const mirror = await ready();
  const out: ObjectInfo = {};
  for (const [name, hit] of Object.entries(mirror.classes)) {
    out[name] = hit.def;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 数一个类的 COMBO 字段个数（查看界面的候选概览，不下发整份候选）。 */
function countComboFields(def: ObjectInfoClassDef): number {
  let count = 0;
  const inputs = [def.input?.required, def.input?.optional];
  for (const group of inputs) {
    if (!group) {
      continue;
    }
    for (const spec of Object.values(group)) {
      /* COMBO 的两种形态：head 是候选数组，或 spec[0] === "COMBO" / 对象带 options。 */
      if (Array.isArray(spec)) {
        const head: unknown = spec[0];
        if (Array.isArray(head) || head === "COMBO") {
          count += 1;
        }
      } else if (isRecord(spec) && Array.isArray(spec["options"])) {
        count += 1;
      }
    }
  }
  return count;
}

/** 只读快照：三层缓存的类数 / 时间 / 版本 + 生效表的类清单。给查看界面用，
 *  只下发表层统计，不含完整 `def`（按类单独取，避免一次吐几 MB）。 */
export async function getObjectInfoCacheSnapshot(): Promise<ObjectInfoCacheSnapshot> {
  const mirror = await ready();
  let localUpdatedAt = 0;
  for (const entry of Object.values(localClasses ?? {})) {
    if (entry.at > localUpdatedAt) {
      localUpdatedAt = entry.at;
    }
  }
  const classes: Array<ObjectInfoClassView> = Object.entries(mirror.classes)
    .map(([name, entry]) => {
      /* 生效来源：本地条目存在且新鲜度不低于基线 ⇒ local；否则 baseline。
       * 与 ready() 里「`at` 大者胜」的合并口径逐字一致。 */
      const localEntry = localClasses?.[name];
      const baseEntry = baselineClasses[name];
      const source: ObjectInfoClassView["source"] =
        localEntry !== undefined && (baseEntry === undefined || localEntry.at >= baseEntry.at)
          ? "local"
          : "baseline";
      const pyModule = entry.def["python_module"];
      return {
        name,
        at: entry.at,
        source,
        pythonModule: typeof pyModule === "string" ? pyModule : null,
        comboFieldCount: countComboFields(entry.def),
      };
    })
    .sort((left, right) => compareText(left.name, right.name));
  return {
    baseline: {
      classCount: Object.keys(baselineClasses).length,
      meta: { ...baselineMeta },
    },
    local: { classCount: Object.keys(localClasses ?? {}).length, updatedAt: localUpdatedAt },
    merged: { classCount: Object.keys(mirror.classes).length },
    classes,
  };
}

/** 按类名读单个生效定义（查看界面展开 JSON 用）。查不到返回 null。 */
export async function readCachedObjectInfoClass(name: string): Promise<ObjectInfoClassDef | null> {
  const mirror = await ready();
  return mirror.classes[name]?.def ?? null;
}
