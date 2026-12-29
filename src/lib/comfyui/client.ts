// 本机 ComfyUI 实例的薄 REST 封装。
// 注意：ComfyUI 的所有接口都挂在 /api/ 下。
//
// base URL 每次调用都从应用设置里现解析（因此设置页改完即时生效），
// 设置缺失时回落 COMFYUI_BASE 环境变量，再回落本机地址。
//
// 地址解析顺序（ISSUE #449）：
//   ① 配置了 comfyuiPath → **先问进程事实**：按路径找到实例进程，读它实际
//      监听的端口（见 `instance-port.ts`）。端口是「进程监听出来的」，不是
//      「逐个试出来的」——这一跳同时回答「在不在跑」与「在哪个端口」。
//   ② 拿不到进程事实（没配路径 / 没命中 / 查询失败）→ 才退回端口探测：
//      配置端口 → 就近偏移 +1..+PROBE_RANGE（ComfyUI 端口被占时会自增）→
//      ComfyUI 窗口端口，取第一个应答的。
//   ③ 命中即缓存（会话粘性）；没命中**不缓存**（实例随时可能起来）。
//
// 日志口径：探测全落空**不是**「ComfyUI 没在运行」的结论——本模块只认识
// 「配置地址 + 就近偏移 + 窗口地址」这一批地址，实例落在别的端口时同样落空
// （真正的运行判据是 `comfyui/status.ts` 的进程级快照）。因此这种情况记一条
// **warn** 汇总（含问过哪些地址），并按地址清单静默一段时间，避免运行期
// 每次提交 / 上传都把同一句话刷进面板。
//
// 多实例场景：comfyuiPath 配置了实例根目录后，resolveComfyBase 会先在 OS
// 进程列表确认「该路径的实例进程是否真的在运行」，再通过 PID→监听端口
// 定位实际端口。端口上有别的 ComfyUI 响应 ≠ 配置路径的实例在运行。

import { clamp } from "~/lib/clamp";
import { isRecord } from "~/lib/is-record";
import { queryNvidiaVram } from "./gpu-vram";

import { comfyBase, resolveComfyBase } from "./client-base";

/* 拆件（#6471）后本文件是**入口**：地址解析 / 探测与日志节流各自成模块，这里原样
 * 转出（`<宿主>` 的路径与出口名零改动），再留 REST 动作与 `/system_stats` 那一族。 */
export * from "./client-base";
export * from "./client-log-throttle";

export async function getHistory(promptId: string): Promise<Record<string, unknown>> {
  /* promptId 来自 ComfyUI / comfy-cli 回传的 prompt_id，只按**路径段**编码后再拼 URL
   * （与 `getModels` 的 folder 同一口径）。裸拼会让 `../`、`?` 改写请求路径 ——
   * CodeQL #12（js/request-forgery）报的就是这一格。host 仍是用户配置的 ComfyUI
   * 地址（这是本应用的用途，不是攻击面），要收的只是这段路径。 */
  const res = await fetch(`${comfyBase()}/api/history/${encodeURIComponent(promptId)}`, {
    // 本地 ComfyUI 正常秒回；此超时只兜「连上却不返回」的病态挂死，给足余量。
    signal: AbortSignal.timeout(15_000),
  });
  const raw: unknown = await res.json();
  return isRecord(raw) ? raw : {};
}

/** `getView` 的失败带着 ComfyUI 回的状态码。
 *
 *  为什么要有这个类：调用方得分清「文件不存在」（该回 404）与「上游答了别的东西」
 *  （该回 502）、「连不上」（该回 503 + 可分支的 hint），而这三件事在只有一个
 *  `Error("getView failed: 404")` 的时候只能靠**读消息**猜 —— 消息改了，判决就错。
 *  消息本身保持原样，`executor-finalize` 那类只管「拿不到就抛」的调用方零感知。 */
export class ComfyViewError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ComfyViewError";
    this.status = status;
  }
}

export async function getView(filename: string, subfolder: string, type: string): Promise<Buffer> {
  const url = new URL(`${comfyBase()}/api/view`);

  url.searchParams.set("filename", filename);

  url.searchParams.set("subfolder", subfolder);

  url.searchParams.set("type", type);

  const res = await fetch(url.toString(), {
    // 取图/视频字节，大图或视频可能慢；给足余量，只挡真正的无限悬挂。
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok) {
    throw new ComfyViewError(res.status, `getView failed: ${res.status}`);
  }

  return Buffer.from(await res.arrayBuffer());
}

/** 整个数组都是字符串才算合法（有一个坏元素就整体回落，保持「空列表」语义）。 */
function isStringList(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

// 返回某个模型目录在磁盘上的真实文件名列表。
export async function listModels(folder: string): Promise<Array<string>> {
  try {
    const res = await fetch(`${comfyBase()}/api/models/${encodeURIComponent(folder)}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return [];
    }
    const raw: unknown = await res.json();
    return isStringList(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * ComfyUI 自己认得的模型目录清单（`GET /api/models`）。
 *
 * 这是「模型按什么规则被发现」的权威答案：一套在跑的安装会暴露约 86 个目录
 * （checkpoints、loras、ultralytics_bbox、sams、gguf …）。模型库配置界面列出
 * 它们，用户从真实目录里挑，而不是自己猜目录名。
 *
 * ComfyUI 连不上时返回 `[]` —— 调用方据此显示空目录列表（只允许从真实目录配置）。
 */
export async function listModelFolders(): Promise<Array<string>> {
  try {
    const res = await fetch(`${comfyBase()}/api/models`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      return [];
    }
    const raw: unknown = await res.json();
    return Array.isArray(raw)
      ? raw.filter((datum): datum is string => typeof datum === "string" && datum.length > 0)
      : [];
  } catch {
    return [];
  }
}

export async function uploadImage(
  buffer: Buffer,
  filename: string,
  type = "input",
): Promise<{ name?: string }> {
  const base = await resolveComfyBase();
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(buffer)]), filename);
  form.append("type", type);
  const res = await fetch(`${base}/api/upload/image`, {
    method: "POST",
    body: form,
    // 上传参考图/大文件到本地 ComfyUI，给足余量，只挡病态挂死。
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(`ComfyUI 上传失败 (${res.status}): ${await res.text().catch(() => "")}`);
  }
  const raw: unknown = await res.json();
  return isRecord(raw) && typeof raw["name"] === "string" ? { name: raw["name"] } : {};
}

/** 让 ComfyUI 中断**当前正在执行的这一轮**（全局停、不带 prompt 参数——所以
 *  「该不该发」的判据在调用方：只有握着该任务在飞执行的那一侧才发，见
 *  `enqueue.cancelTask` 与 `executor-host.mjs` 的 `reconcileCancelled`）。
 *  非 2xx 必须抛：调用方要靠它区分「中断请求发出去了」与「ComfyUI 没接」，
 *  静默成功会让取消继续出图时没有任何可查的痕迹（规范硬规则 4）。 */
export async function interrupt(): Promise<void> {
  const base = await resolveComfyBase();
  const res = await fetch(`${base}/api/interrupt`, {
    method: "POST",
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`POST /api/interrupt -> ${res.status}`);
  }
}

/** 让 ComfyUI 卸载已加载的模型，并可连带释放执行缓存（ISSUE #4637）。
 *
 *  对应 ComfyUI 自己菜单里的两个动作：`unload_models` 卸载显存里的权重；
 *  `freeMemory=true` 连执行缓存 / 非图像内存一起释放（更彻底，下一次出图要
 *  重新加载）。端点是 `POST /free`，挂在**根路径**（与 `/system_stats` /
 *  `/queue` 同族，不在 `/api/` 下）。
 *
 *  返回 `{ ok, detail }` 信封而非抛错：卸载失败是可预期的常态档（实例刚好
 *  退出 / 端口变了），调用方（`setting.comfyFree`）把文案直接交给界面，
 *  不需要调用侧再包一层 try。 */
export async function freeComfyMemory(opts: {
  freeMemory: boolean;
  unloadModels: boolean;
}): Promise<{ detail: string; ok: boolean }> {
  const base = await resolveComfyBase();
  try {
    const res = await fetch(`${base}/free`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        unload_models: opts.unloadModels,
        free_memory: opts.freeMemory,
      }),
      // 卸载通常秒回；超时只兜「连上却不返回」的病态挂死。
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, detail: `ComfyUI 拒绝了卸载请求（HTTP ${res.status}）` };
    }
    return {
      ok: true,
      detail: opts.freeMemory ? "已卸载模型并释放执行缓存" : "已卸载模型",
    };
  } catch (error) {
    return {
      ok: false,
      detail: `卸载请求发不出去：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/* ── /system_stats ──────────────────────────────────────────────────────
 * ComfyUI 系统状态：返回 GPU（devices）与系统内存（system）容量与占用，
 * 底部状态栏据此显示显存/内存占用；进程离线时返回 null（调用方降级展示）。 */
/** 折叠成状态栏关心的聚合视图，保留原始字段便于扩展 */
export type ComfySystemStats = {
  /** GPU 型号（取第一块可用 GPU）；无 GPU 时为 undefined */
  gpuName?: string | undefined;
  online: boolean;
  /** 系统内存总量（字节） */
  ramTotal: number;
  /** 系统内存占用（字节） */
  ramUsed: number;
  /** nvidia-smi 物理专用显存总量（字节）；不适用/查询失败为 undefined */
  smiVramTotal?: number | undefined;
  /** nvidia-smi 物理专用显存占用（字节）；不适用/查询失败为 undefined */
  smiVramUsed?: number | undefined;
  /** 显存剩余可用（字节）：ComfyUI 上报的 vram_free 原值 */
  vramFree: number;
  /** 显存总量（字节） */
  vramTotal: number;
  /** 显存占用（字节）：vram_total - vram_free 推导 */
  vramUsed: number;
};

/** 从 `/system_stats.devices` 中挑出真正在用的 GPU。
 *  ComfyUI 的 devices 首项未必是 GPU——CPU/纯 CPU 后端会把 type="cpu" 设备排前，
 *  其 vram_* 恒为 0，直接取 devices[0] 会让显存占用恒读成 0%。这里先过滤出
 *  显存容量 >0 的 GPU，取不到才回退到首项（调用方据此判定纯 CPU 并隐藏占用条）。 */
type ComfyDevice = {
  name?: string;
  type?: string;
  vram_free?: number;
  vram_total?: number;
  vram_used?: number;
};

/** 单块设备的形状收窄：可选字段出现时必须是对应类型。 */
function isComfyDevice(value: unknown): value is ComfyDevice {
  if (!isRecord(value)) {
    return false;
  }
  return (
    (value["name"] === undefined || typeof value["name"] === "string") &&
    (value["type"] === undefined || typeof value["type"] === "string") &&
    (value["vram_free"] === undefined || typeof value["vram_free"] === "number") &&
    (value["vram_total"] === undefined || typeof value["vram_total"] === "number") &&
    (value["vram_used"] === undefined || typeof value["vram_used"] === "number")
  );
}

function pickGpu(devices: Array<ComfyDevice> | undefined): ComfyDevice | undefined {
  if (!Array.isArray(devices) || devices.length === 0) {
    return undefined;
  }
  return devices.find((d) => d.type !== "cpu" && (d.vram_total ?? 0) > 0) ?? devices[0];
}

/** 拉取 ComfyUI `/system_stats` 并折叠成状态栏需要的聚合字段。
 *  服务不可达 / 解析失败时返回 null，由调用方决定降级展示。
 *  显存双口径：vram_free 是「还有多少可用」，已用 = vram_total - vram_free
 *  （ComfyUI CUDA 逻辑口径，与内存侧 ram_total - ram_free 推导一致）。nvidia-smi
 *  额外上报物理专用显存（smiVram*，取本机首块 GPU），供与任务管理器对照。
 *  上游个别后端不填充 vram_used（恒 0），不作为占用来源。 */
export async function getSystemStats(): Promise<ComfySystemStats | null> {
  try {
    const res = await fetch(`${comfyBase()}/system_stats`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      return null;
    }
    const raw: unknown = await res.json();
    const data: Record<string, unknown> = isRecord(raw) ? raw : {};
    const devices: Array<ComfyDevice> = Array.isArray(data["devices"])
      ? data["devices"].filter(isComfyDevice)
      : [];
    const system: Record<string, unknown> = isRecord(data["system"]) ? data["system"] : {};
    const dev = pickGpu(devices);
    const vramTotal = dev?.vram_total ?? 0;
    const vramFree = clamp(dev?.vram_free ?? vramTotal, 0, vramTotal);
    const vramUsed = vramTotal - vramFree;
    const ramTotal = typeof system["ram_total"] === "number" ? system["ram_total"] : 0;
    const ramFree = typeof system["ram_free"] === "number" ? system["ram_free"] : 0;
    // 并行查 nvidia-smi 物理专用显存：nvidia-smi 反映本机物理 GPU，与
    // ComfyUI 的 CUDA 逻辑口径并列展示供对照。查询失败 / 非 NVIDIA 卡
    // 返回 null，不影响 ComfyUI 主数据与在线状态。
    const smi = await queryNvidiaVram();
    return {
      online: true,
      gpuName: dev?.name ?? (dev?.type === "cpu" ? "CPU" : undefined),
      vramUsed,
      vramFree,
      vramTotal,
      smiVramUsed: smi?.usedMiB === undefined ? undefined : smi.usedMiB * 1024 * 1024,
      smiVramTotal: smi?.totalMiB === undefined ? undefined : smi.totalMiB * 1024 * 1024,
      ramUsed: ramTotal > 0 ? Math.max(0, ramTotal - ramFree) : 0,
      ramTotal,
    };
  } catch {
    return null;
  }
}

/** 拉取 ComfyUI `/queue` 的**原始快照**（`queue_running` / `queue_pending`）。
 *
 *  与 `getSystemStats` 同口径：服务不可达时返回 null，由调用方降级展示。
 *
 *  **不在这里解析**：`/queue` 条目的形态随版本变（元组 `[n, prompt_id, …]` 或
 *  第三方构建的 `{prompt_id}` 对象），解析只写了一处 ——
 *  `~/lib/comfyui/trace` 的 `queueTraceSummary`（reaper 的对账用的就是它）。
 *  两处各解一遍必然分叉，而「队列里有几个任务」正是状态栏要报的数。 */
export async function getComfyQueue(): Promise<unknown> {
  try {
    const res = await fetch(`${comfyBase()}/queue`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      return null;
    }
    return await res.json();
  } catch {
    return null;
  }
}
