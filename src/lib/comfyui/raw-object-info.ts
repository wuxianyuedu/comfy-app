/**
 * ComfyUI `/object_info` 的类型契约与两级缓存（#6471 从 `raw.ts` 拆出）。
 *
 * 全量抓取（`fetchObjectInfo`，5 分钟正缓存 + 30s 负缓存 + 在途去重）与按类
 * 抓取（`fetchObjectInfoClass` / `fetchObjectInfoClasses`，ISSUE #5641）共用同一条
 * HTTP 地基；拼装出的 `ObjectInfo` 与全量响应同形状，下游解析器零改动即可消费。
 * 控件顺序的还原（`resolveWidgetOrder` / `mapWidgetValuesByOrder`）留在 `raw.ts`，
 * 它读这里的 `ObjectInfoClassDef`。
 */

import { z } from "zod";

import { isPlainRecord } from "~/lib/is-record";

import { comfyBase } from "./client";

/**
 * ComfyUI /object_info 的输入定义。
 *
 * ⚠️ 真实结构是 **元组** `[type, options?]`，不是带 `.type` 字段的对象：
 *   "seed":         ["INT",  { default: 0, min: 0, control_after_generate: true }]  // 元组
 *   "model":        ["MODEL", {}]
 *   "sampler_name": [["euler", "euler_ancestral", …], {}]   ← COMBO：首项是候选数组
 * 少数新版（V3 schema）会给对象形式 `{ type: "INT", … }`，这里两种都兼容。
 */
export type ObjectInfoInputSpec = [unknown, Record<string, unknown>?] | Record<string, unknown>;

export type ObjectInfoClassDef = {
  [k: string]: unknown;
  input?: {
    optional?: Record<string, ObjectInfoInputSpec>;
    required?: Record<string, ObjectInfoInputSpec>;
  };
  input_order?: { optional?: Array<string>; required?: Array<string> };
};

/** 一份完整的 `/object_info` 响应：类名 → 类定义。 */
export type ObjectInfo = Record<string, ObjectInfoClassDef>;

/** `/object_info` 响应的**形状契约**（外部 HTTP 边界，规范 §5.5）。
 *
 *  只校验我们真正依赖的那两层：顶层是「类名 → 类定义」的 map，且每个类定义是
 *  对象。类定义**内部**（`input` / `input_order` 里几十种 spec 形态）刻意不深验：
 *
 *   ① 那份响应实测约 4.7MB、几百个类；深验要为每个字段建结果对象，代价按量级
 *      放大，而它已经在 20s 超时边上（见下方注释里的实测 5.2s）；
 *   ② 内部字段的读取点本就按形态兜底（`readInputSpec` / `resolveWidgetOrder`
 *      认元组与对象两种写法），拿不准的 spec 最坏只让某个控件退回文本框，
 *      不会把别的类带崩。
 *
 *  这一层挡住的是**真正的失败形态**：上游没就绪时返回 HTML 错误页 / 空串 /
 *  数组 —— 它们在旧写法 `as ObjectInfo` 下会被当成「一份没有类的定义表」，
 *  表现为所有 COMBO 静默退化成文本框，且没有任何日志。 */
const ObjectInfoEnvelopeSchema = z.record(z.string(), z.looseObject({}));

/* 拉取 ComfyUI 的节点类定义（缓存 5 分钟）。 */
let objectInfoCache: { at: number; data: ObjectInfo } | null = null;
/** 失败负缓存时间戳：ComfyUI 不可达时每次 detail/subgraph 请求都会白等
 *  20s 超时（AbortSignal.timeout）才降级 null，而旧实现失败不写缓存，
 *  导致打开工作流 / 展开子工作流在 ComfyUI 未启动时反复拖慢 20s。
 *  失败后 30s 内直接返回 null，让慢请求只发生一次。 */
let objectInfoFailedAt = 0;
/** 在途去重（ISSUE #3876）：缓存过期瞬间的并发请求（tRPC 批处理正是这个
 *  形态）共享同一次拉取，不再各自发起 20s 上限的 ~4.7MB 全量下载。 */
let objectInfoInflight: Promise<ObjectInfo | null> | null = null;

export async function fetchObjectInfo(): Promise<ObjectInfo | null> {
  if (objectInfoCache && Date.now() - objectInfoCache.at < 5 * 60_000) {
    return Promise.resolve(objectInfoCache.data);
  }
  if (objectInfoFailedAt && Date.now() - objectInfoFailedAt < 30_000) {
    return Promise.resolve(null);
  }
  objectInfoInflight ??= fetchObjectInfoOnce().finally(() => {
    objectInfoInflight = null;
  });
  return objectInfoInflight;
}

/* 按类拉取节点定义（ISSUE #5641）：一张工作流只用到少量 class_type，
 * `fetchObjectInfo()` 却固定下载整个节点目录（实测 ~5MB / 10s），把首次详情打开
 * 拖到十余秒。这里按类请求 `/api/object_info/{class}`（单类实测 ~1KB / 57ms），
 * 并**复用同一条 HTTP/缓存地基**：5 分钟正缓存、30s 失败负缓存、在途去重；
 * 拼装出的 `ObjectInfo` 与全量响应同形状，因此下游解析器零改动即可消费。 */
const objectInfoClassCache = new Map<string, { at: number; def: ObjectInfoClassDef }>();
const objectInfoClassFailedAt = new Map<string, number>();
const objectInfoClassInflight = new Map<string, Promise<ObjectInfoClassDef | null>>();

/** 运行时内存缓存的只读状态（设置页「object_info 缓存」分区用）。
 *  只报统计，不下发完整对象（全量 ~4.7 MB）；时间戳为 0 表示该层从未命中。 */
export function getObjectInfoMemoryCacheStatus(): {
  full: { ageMs: number; at: number; cached: boolean; classCount: number };
  inflight: boolean;
  negativeCache: { active: boolean; failedAt: number };
  perClass: { count: number; newestAt: number; oldestAt: number };
} {
  const now = Date.now();
  const full = objectInfoCache;
  const classTimes = [...objectInfoClassCache.values()].map((e) => e.at);
  return {
    full: {
      cached: full !== null,
      at: full?.at ?? 0,
      classCount: full ? Object.keys(full.data).length : 0,
      ageMs: full ? now - full.at : 0,
    },
    perClass: {
      count: objectInfoClassCache.size,
      oldestAt: classTimes.length ? Math.min(...classTimes) : 0,
      newestAt: classTimes.length ? Math.max(...classTimes) : 0,
    },
    negativeCache: {
      active: objectInfoFailedAt > 0 && now - objectInfoFailedAt < 30_000,
      failedAt: objectInfoFailedAt,
    },
    inflight: objectInfoInflight !== null,
  };
}

export async function fetchObjectInfoClass(classType: string): Promise<ObjectInfoClassDef | null> {
  if (classType === "") {
    return Promise.resolve(null);
  }
  const cached = objectInfoClassCache.get(classType);
  if (cached && Date.now() - cached.at < 5 * 60_000) {
    return Promise.resolve(cached.def);
  }
  const failedAt = objectInfoClassFailedAt.get(classType);
  if (failedAt !== undefined && Date.now() - failedAt < 30_000) {
    return Promise.resolve(null);
  }
  let inflight = objectInfoClassInflight.get(classType);
  if (inflight === undefined) {
    inflight = fetchObjectInfoClassOnce(classType).finally(() => {
      objectInfoClassInflight.delete(classType);
    });
    objectInfoClassInflight.set(classType, inflight);
  }
  return inflight;
}

async function fetchObjectInfoClassOnce(classType: string): Promise<ObjectInfoClassDef | null> {
  try {
    const res = await fetch(`${comfyBase()}/api/object_info/${encodeURIComponent(classType)}`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      objectInfoClassFailedAt.set(classType, Date.now());
      return null;
    }
    const parsed = z.looseObject({}).safeParse(await res.json());
    if (!parsed.success) {
      objectInfoClassFailedAt.set(classType, Date.now());
      return null;
    }
    /* 按类端点与全量同形状：返回的是「类名 → 类定义」**信封**
     * （实测 `/api/object_info/KSampler` → `{"KSampler": {...}}`）。这里解出
     * 裸定义再入缓存 —— 此前把整个信封当类定义存，下游 `oi[classType].input`
     * 永远取不到，按类路径的 COMBO 候选静默解析失败（表现为派值落成短标签、
     * 被 comfy-cli 校验拒收）。 */
    const envelope = isPlainRecord(parsed.data) ? parsed.data : undefined;
    const rawDef = envelope?.[classType];
    if (!isPlainRecord(rawDef)) {
      objectInfoClassFailedAt.set(classType, Date.now());
      return null;
    }
    /* 未知对象 → 类定义：逐键拷贝（开放形状），不用 `as` —— 严格档禁不安全断言。 */
    const def: ObjectInfoClassDef = {};
    for (const [key, item] of Object.entries(rawDef)) {
      def[key] = item;
    }
    objectInfoClassCache.set(classType, { at: Date.now(), def });
    return def;
  } catch {
    objectInfoClassFailedAt.set(classType, Date.now());
    return null;
  }
}

/**
 * 按工作流实际涉及的节点类拼出一份 `ObjectInfo`（与全量响应同形状）。
 * 逐类并发 + 在途去重；某一类拿不到就缺一项（调用点按缺失降级），不让一类失败
 * 拖垮整张工作流。空类集合直接返回空表，不触发任何请求。
 */
export async function fetchObjectInfoClasses(
  classTypes: ReadonlyArray<string>,
): Promise<ObjectInfo | null> {
  const unique = [...new Set(classTypes.filter((name) => name !== ""))];
  if (unique.length === 0) {
    return {};
  }
  const defs = await Promise.all(unique.map((name) => fetchObjectInfoClass(name)));
  const info: ObjectInfo = {};
  unique.forEach((name, index) => {
    const def = defs[index];
    if (def !== null && def !== undefined) {
      info[name] = def;
    }
  });
  return Object.keys(info).length > 0 ? info : null;
}

async function fetchObjectInfoOnce(): Promise<ObjectInfo | null> {
  try {
    const res = await fetch(`${comfyBase()}/api/object_info`, {
      /* ComfyUI 序列化完整 object_info（~4.7MB）在
       * Node 的 undici fetch 下实测需 ~5.2s 才返回，旧值 2500ms 必然超时返
       * null，导致所有依赖 object_info 的 COMBO 选项解析静默失败（下拉退化
       * 成文本框）。放宽到 20s；object_info 有 5 分钟缓存，慢请求仅 5 分钟
       * 发生一次，放宽不影响常态响应。 */
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      /* 非 2xx 与网络失败同口径进负缓存（ISSUE #3876）：ComfyUI 启动窗口期
       * 的 503 也会被 30s 防抖挡住，紧随的每个请求不再各自白等。 */
      objectInfoFailedAt = Date.now();
      return null;
    }
    const parsed = ObjectInfoEnvelopeSchema.safeParse(await res.json());
    if (!parsed.success) {
      /* 形状不可用 ⇒ 与「拿不到」同一条降级路径（含负缓存），不让坏响应
       * 变成「一份没有类的定义表」这种看不出成因的空表。 */
      objectInfoFailedAt = Date.now();
      return null;
    }
    /* SAFETY: 类型断言已复核 */
    const data = parsed.data as ObjectInfo;
    objectInfoCache = { at: Date.now(), data };
    return data;
  } catch {
    objectInfoFailedAt = Date.now();
    return null;
  }
}
