/* ── 映射的运行期应用（`workflow-param-mapping` 的拆分件）──
 *
 * 把作者画的线落到运行时载荷上：`workflowInputs` 三元组、尺寸复合口的取值、
 * 以及「候选列表拿不到」时的 `blocked` 上报。纯函数：只吃入参、只出数据。
 */

import {
  alignMultipleOf,
  aspectLabelForDims,
  megapixelsForSize,
  resolutionTierOf,
  resolutionTierOfLabel,
  sceneFromMode,
  type SizePresetTable,
  type SizeScene,
} from "~/lib/media/size-presets";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ParamEntry } from "./workflow-param-classes";
import { isSizeClass, wiredTargetsForEntry } from "./workflow-param-classes";
import { resolveMapping, type ParamMapping } from "./workflow-param-mapping-model";

export type MappedInput = {
  name: string;
  nodeId: string;
  value: unknown;
};

/** 运行期节点 id：库内 `nodeId` 是「勾选所在视图的节点 id」。
 *
 *  · 顶层勾选：`nodeId` 就是顶层节点 id（`4`），原样下发；
 *  · 子图内部勾选：`nodeId` 是内部节点 id（`1670`），而 comfy-cli 展开子图后
 *    真实节点 id 是宿主 id + 内部 id 的拼接（`4:1670`）——此时用落库的
 *    `hostNodeId` 拼出 `host:inner`。
 *
 *  之所以要把宿主 id 一起存下来，而不是运行期「拿裸 id 去所有子图定义里扫
 *  一遍」：后者在同名内部 id 或子图定义缺失时会静默失效（表现为「改了参数
 *  没生效」），拼出来的 id 才是确定性事实。 */
export function runtimeNodeId(entry: { hostNodeId?: string; nodeId: string }): string {
  /* 已经是拼接形式（旧数据或嵌套场景已带冒号）→ 不重复拼。 */
  if (entry.nodeId.includes(":") || entry.hostNodeId === undefined || entry.hostNodeId === "") {
    return entry.nodeId;
  }
  return `${entry.hostNodeId}:${entry.nodeId}`;
}

/** 把**一个对外值**派生成某个端口自己认的形状（「尺寸」这类一对外参数接多端口时用）。
 *
 *  外部给出的「尺寸」是 `"832x1216"` 这样的像素串；落到工作流的 `width` 上就是
 *  832，落到 `aspect_ratio` 上就得是它自己声明的那个比例标签，落到 `megapixels`
 *  上则是 0.9 这样的百万像素数。各落点形状不同、值也不同 —— 直接照抄像素串会
 *  被 ComfyUI 判成非法选项（表现为「改了没生效」）。
 *
 *  非「尺寸」的口子原样透传（提示词 / 首帧这类值在所有落点上同形）。
 *  端口形状算不出（比例不在候选里等）时返回 `undefined`，调用方按默认值兜底。 */
function sizeAspectValue(
  raw: { options?: unknown; type?: unknown },
  width: number,
  height: number,
): unknown {
  /* 显式 COMBO 且候选缺失（object_info 不可达且两层缓存都没有）时**不猜**：
   * 猜出来的短标签（"16:9"）必然不在端口声明的候选表（"16:9 (Widescreen)"）
   * 里，只会被服务端校验拒收 —— 返回 undefined，由调用方按 `blocked` 拦下
   * 入队。自由文本口（无 COMBO 类型事实）没有候选表可对，沿用短标签。 */
  const options = Array.isArray(raw.options) ? raw.options : [];
  if (raw.type === "COMBO" && options.length === 0) {
    return undefined;
  }
  const label = aspectLabelForDims(width, height, options);
  return label ?? undefined;
}

function sizeResolutionValue(
  raw: { options?: unknown },
  scene: SizeScene,
  width: number,
  height: number,
  table: SizePresetTable | undefined,
): unknown {
  const tier = resolutionTierOf(scene, width, height, table);
  if (!tier) {
    return undefined;
  }
  const options = Array.isArray(raw.options) ? raw.options : [];
  if (options.length === 0) {
    return tier;
  }
  /* 端口声明了自己的候选（`1k` / `1K` / …）→ 挑与档位同名的那个。挑不到就
   *  不写：写一个不在候选里的值只会被 ComfyUI 静默回落到第一个选项。 */
  return options.find(
    (option) => typeof option === "string" && resolutionTierOfLabel(option) === tier,
  );
}

function sizeMultipleValue(raw: { options?: unknown }, width: number, height: number): unknown {
  /* 倍数：由宽高反推能整除两侧的最大候选（与工坊 `sizeSpecMultiple` 同源）。 */
  const multiple = alignMultipleOf({ width, height });
  const options = Array.isArray(raw.options) ? raw.options : [];
  if (options.length === 0) {
    return multiple;
  }
  return options.find((option) => Number(option) === multiple);
}

function sizeValueForPin(
  io: WorkflowIOMap | null | undefined,
  entry: ParamEntry,
  ioKey: string,
  supplied: unknown,
  opts: {
    /** 场景（图片 / 视频）：`1k` 在两种场景下不是同一组宽高，反解档位要按场景查表。 */
    scene: SizeScene;
    /** 生效的尺寸表（ISSUE #4099）：`size-resolution` 反解档位按它比对 —— 与正向
     *  换算（`sizeSpecToWxH`）同一份表，设置里改过的表才不会在端口上偏档。
     *  缺省 = 编译进包的项目默认快照（与旧行为一致）。 */
    table?: SizePresetTable;
  },
): unknown {
  const { scene, table } = opts;
  if (!isSizeClass(entry.cls)) {
    return supplied;
  }
  const raw = io?.[ioKey];
  if (!raw) {
    return supplied;
  }
  const dims = /^(?<width>\d+)\s*[xX×]\s*(?<height>\d+)$/.exec(String(supplied).trim());
  if (!dims) {
    return supplied;
  }
  const width = Number(dims.groups?.["width"]);
  const height = Number(dims.groups?.["height"]);
  /* 形状由**子口身份**给出：作者连的是「尺寸 · 宽高比」，值就按比例标签派 ——
   * 端口叫什么名字不参与判定。 */
  switch (entry.cls) {
    case "size-width": {
      return width;
    }
    case "size-height": {
      return height;
    }
    case "size-aspect": {
      return sizeAspectValue(raw, width, height);
    }
    case "size-resolution": {
      return sizeResolutionValue(raw, scene, width, height, table);
    }
    case "size-multiple": {
      return sizeMultipleValue(raw, width, height);
    }
    case "size-megapixels": {
      const mp = megapixelsForSize(width, height, raw.defaultValue);
      return mp ?? undefined;
    }
    default: {
      /* 落点不是尺寸类端口（工作流的自定义 pin）：原样透传，由工作流自己解释。 */
      return supplied;
    }
  }
}

/** 尺寸比例口「候选列表拿不到」的上报条目：端口还在、值派不出 —— 拦下入队用。 */
export type BlockedComboInput = { name: string; nodeId: string };

/**
 * 「尺寸比例口的候选列表拿不到」的上报（从主循环里抽出来降嵌套）：
 * 端口还在、值派不出 —— 调用方据此拦下入队（与 `unmatched` 的「值未生效，用图内
 * 默认」语义分开）。只认**显式 COMBO**（`type` 事实保留在库里）：连到自由文本口的
 * 旧连线仍按原样派短标签，不误伤。
 */
function reportBlockedAspectPin(
  raw: { hostNodeId?: string; name: string; nodeId: string; options?: unknown; type?: unknown },
  blocked: Array<BlockedComboInput>,
): void {
  if (raw.type !== "COMBO") {
    return;
  }
  const options = Array.isArray(raw.options) ? raw.options : [];
  if (options.length === 0) {
    blocked.push({ nodeId: runtimeNodeId(raw), name: raw.name });
  }
}

/** 把映射落到运行时载荷：对外值 → `workflowInputs` 三元组。
 *
 *  · 作者画过线的口：用户值只落到那条线指向的端口（线说了算，避免把整节点默认值
 *    硬塞进去盖掉图内其它逻辑）；作者显式断开（`null`）→ 值落不上，如实进
 *    `unmatched`；
 *  · 没画线的口：**不认用户值**（没有落点可落，不替作者猜），只按工作流默认值
 *    兜底 —— 与「未连线的口就用工作流自己的默认值」一致。 */
export function applyParamMapping(args: {
  entries: ReadonlyArray<ParamEntry>;
  io: WorkflowIOMap | null | undefined;
  mapping: ParamMapping | null | undefined;
  mode?: string | null;
  /** 生效的尺寸表（ISSUE #4099）：`size-resolution` 反解档位按它比对，与正向
   *  换算同源。缺省 = 编译进包的项目默认快照。 */
  table?: SizePresetTable;
  values: Record<string, unknown>;
}): {
  /** 尺寸比例口「候选列表拿不到（COMBO options 缺失）」的落点清单 —— 调用方
   *  据此拦下入队（发一个猜测值必被服务端校验拒收，见 `sizeValueForPin`）。 */
  blocked: Array<BlockedComboInput>;
  inputs: Array<MappedInput>;
  unmatched: Array<string>;
} {
  const { io, entries, mapping, values, mode, table } = args;
  const resolved = resolveMapping(entries, io, mapping, mode);
  const inputs: Array<MappedInput> = [];
  const unmatched: Array<string> = [];
  const blocked: Array<BlockedComboInput> = [];
  const seen = new Set<string>();

  const push = (ioKey: string, value: unknown) => {
    if (value === undefined || seen.has(ioKey)) {
      return;
    }
    const raw = io?.[ioKey];
    if (!raw) {
      return;
    }
    seen.add(ioKey);
    inputs.push({ nodeId: runtimeNodeId(raw), name: raw.name, value });
  };

  /* ①② 同一趟遍历：先看「用户给了值的口」落到哪，再给**没落上的口**按工作流默认值
   *   兜底。分两趟会让「这条口到底该不该兜底」在第二趟重新判一遍，而那个判据与
   *   第一趟的实际结果极易走散 —— 例如落点存在但尺寸形状算不出：第一趟没落上、
   *   第二趟却因为「有落点」跳过兜底，参数两边都不下发（提交给 ComfyUI 的载荷里
   *   凭空少一格）。一趟走完，`suppliedEntries` 是唯一判据。
   *
   *   `values` 有两个来源：工坊侧按**契约 id**（`prompt` / `size`）给值；运行期
   *   表单按 **ioKey** 给值（DynamicWorkflowForm 的行键）。两者都要接住 ——
   *   只认一种就会让另一种静默失效（表现为「改了没生效」）。 */
  const suppliedEntries = new Set<string>();
  for (const entry of entries) {
    const byContract =
      values[entry.id] ??
      /* 尺寸的对外值只有一个（工坊按契约 id `size` 给 `"832x1216"`），四个子口
       * 各自按自己的形态取用它。 */
      (isSizeClass(entry.cls) ? values["size"] : undefined);
    /* 候选按类型收 ⇒ 候选集合是**重叠**的（同族几个口子摆的是同一份候选），只有
     *  **落点那一行**的值才属于这个口子 —— 否则用户在参数面板改了「步数」，会被
     *  当成「尺寸 · 宽」写进宽度那一行。 */
    const target = resolved[entry.id];
    const byPinKeys = target === null || target === undefined ? undefined : values[target];
    const supplied = byContract ?? byPinKeys;
    if (supplied === undefined) {
      continue;
    }
    /* 一个对外参数可能接到**多个端口**（「尺寸」的宽高比 / 像素量由同一块控件
     *  录入，作者把这几条线都连到同一个口上）。这时要把同一个对外值派生成每个
     *  端口各自认的形状，逐个下发 —— 只往其中一条线写，作者连出来的另外两条就
     *  从外部拿不到值（ISSUE #355：「尺寸那三项每一项都需要从外部获取值」）。 */
    const targets = wiredTargetsForEntry({ target });
    let pushed = false;
    for (const pin of targets) {
      const raw = io?.[pin.ioKey];
      if (!raw) {
        continue;
      }
      const perPort = sizeValueForPin(io, entry, pin.ioKey, supplied, {
        scene: sceneFromMode(mode),
        ...(table === undefined ? {} : { table }),
      });
      if (perPort === undefined) {
        /* 比例口的候选列表拿不到：不是「没连线」而是「有落点、派不出值」——
         * 发猜测值必被拒收，如实记进 blocked 让调用方拦下入队（与 unmatched 的
         * 「值未生效，用图内默认」语义分开）。只认**显式 COMBO**（`type` 事实
         * 保留在库里）：连到自由文本口的旧连线仍按原样派短标签，不误伤。 */
        reportBlockedAspectPin(raw, blocked);
        continue;
      }
      push(pin.ioKey, perPort);
      pushed = true;
    }
    /* 有落点但**没落上**（端口已消失 / 尺寸形状算不出）也要如实记 —— 否则用户
     * 改了值、任务跑出来还是旧值，而界面上没有任何地方说「这个口没接上」。 */
    if (pushed) {
      suppliedEntries.add(entry.id);
    } else {
      unmatched.push(entry.id);
    }
  }

  /* 不兜底候选：候选是**按类型**收来的（同族几个口子摆的是同一份候选：宽 / 高 /
   *  比例 / 像素量与步数 / CFG 混在一起），逐个下发它们的工作流默认值会把作者
   *  没连过的口一起写进载荷。连线的意义就是声明落点 —— 没连就是「未配置」，
   *  工作流图内自带的默认值照旧生效。 */
  return { inputs, unmatched, blocked };
}
