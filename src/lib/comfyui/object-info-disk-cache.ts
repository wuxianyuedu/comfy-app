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

import { fireAndForget } from "~/lib/async-action";
import { isRecord } from "~/lib/is-record";
import type { ObjectInfo, ObjectInfoClassDef } from "~/lib/comfyui/raw";

/** 磁盘缓存文件（应用数据根相对路径）。 */
export const OBJECT_INFO_CACHE_REL_PATH = path.join("data", "object-info-cache.json");

/** 编译期基线（仓库根相对路径，入库跟代码走；运行期只读，见文件头）。 */
export const OBJECT_INFO_BASELINE_REL_PATH = "src/lib/comfyui/object-info-baseline.json";

/** 单条缓存记录（`at` 是最近一次在线确认时间；基线条目恒为 0 = 未在线确认）。
 *  读取侧合并时 `at` 大者胜 —— 本机在线刷新过的条目盖过基线里的旧快照。 */
type CachedClassEntry = { at: number; def: ObjectInfoClassDef };

type ObjectInfoCacheFile = { classes: Record<string, CachedClassEntry> };

/** 编译期基线（进程内只读一份）与本机缓存（write-behind）的合并镜像。 */
let _mirror: ObjectInfoCacheFile | undefined;
/** 两层读取的单例：persist / read 共用同一次磁盘装载，消除冷启动竞态。 */
let _ready: Promise<ObjectInfoCacheFile> | null = null;
/** 本机新增 / 刷新的条目：flush 只写这一份，基线条目不会被打回文件。 */
let _local: Record<string, CachedClassEntry> | undefined;
let _flushTimer: ReturnType<typeof setTimeout> | undefined;

const dataFile = (): string =>
  path.join(
    /*turbopackIgnore: true*/ process.env.COMFY_APP_DATA_DIR ?? process.cwd(),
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
  const classes = top !== undefined && isRecord(top.classes) ? top.classes : undefined;
  if (classes === undefined) {
    return { classes: {} };
  }
  const out: Record<string, CachedClassEntry> = {};
  for (const [name, entry] of Object.entries(classes)) {
    if (!isRecord(entry) || !isRecord(entry.def)) {
      continue;
    }
    out[name] = {
      at: typeof entry.at === "number" ? entry.at : 0,
      def: toClassDef(entry.def),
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

/** 两层一次读完（单例）：基线打底、本机条目按 `at` 盖过；合并结果进程内缓存。 */
function ready(): Promise<ObjectInfoCacheFile> {
  _ready ??= (async () => {
    const [baseline, localFile] = await Promise.all([
      readFileOr(baselineFile()),
      readFileOr(dataFile()),
    ]);
    _local = localFile.classes;
    const merged: Record<string, CachedClassEntry> = { ...baseline.classes };
    for (const [name, entry] of Object.entries(localFile.classes)) {
      const base = merged[name];
      if (!base || entry.at >= base.at) {
        merged[name] = entry;
      }
    }
    _mirror = { classes: merged };
    return _mirror;
  })();
  return _ready;
}

/** write-behind：2s 防抖合并写**本机缓存**（基线只读，不回写）；失败走
 *  `fireAndForget` 的明确通道 —— 缓存写失败不反噬派值链。 */
function scheduleFlush(): void {
  if (_flushTimer !== undefined) {
    return;
  }
  _flushTimer = setTimeout(() => {
    _flushTimer = undefined;
    const snapshot = _local;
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
  _flushTimer.unref?.();
}

/** 在线拉到节点定义后记入本机缓存（write-behind 刷新，见文件头「定期拉取更新」）。
 *  `defs` 与逐类拉取的返回同形状（`fetchObjectInfoClasses` 拼装物或全量响应）。 */
export function persistObjectInfoClasses(defs: ObjectInfo): void {
  const at = Date.now();
  /* 冷启动也可能（在线拉取常常先于任何缓存读发生）：挂到同一份 ready 上，
   * 合并进装载结果 —— 不覆盖抹掉磁盘上本进程未见过的条目。 */
  fireAndForget(
    ready().then((mirror) => {
      const local = _local ?? {};
      _local = local;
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
