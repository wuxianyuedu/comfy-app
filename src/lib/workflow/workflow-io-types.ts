/* ── 共享的工作流对外 IO 类型 ──
 *
 * 「这个自定义工作流接受 / 产出什么」的唯一事实源，
 * 客户端组件（src/components/studio/...）与服务端路由
 *（src/server/api/routers/workflow.ts）**都**导入它。
 * 放在 `src/lib/` 下是为了让服务端不必跨界去引 `components/`。
 */
import { z } from "zod";
import { isPlainRecord } from "~/lib/is-record";
/* 一个暴露出来的引脚，形状与 GET /api/workflows/[id] 返回的一致。 */
export type WorkflowIOEntry = {
  /** 所属节点的 class_type（如 "LoadImage"）—— 富化时从 rawJson / 派生图取。
   *  端口分类的个别例外按它判定（如 LoadImage 的 image COMBO 文件选择器
   *  按图片族对待，见 `pinFamily`，ISSUE #4865）。 */
  classType?: string;
  /** 工作流原件自带的 seed「控件后行为」默认值（富化自 rawJson 的
   *  control_after_generate，已折算成前端四态）。作者显式配置写 seedMode，
   *  模式覆盖写 modeOverrides[mode].seedMode；解析顺序见 resolveEntrySeedMode。 */
  defaultSeedMode?: string;
  defaultValue?: unknown;
  direction: "input" | "output";
  /** 用户自定义的展示顺序。 */
  displayOrder?: number;
  /** 宿主（外层封装）节点 id，**仅在「下钻到子工作流内部」勾选时**写入。
   *
   *  `nodeId` 此时是子图内部节点 id（`1670`），它在顶层画布上不存在；而运行期
   *  comfy-cli 展开子图后的节点 id 是 `4:1670`（宿主 id + 内部 id 用 `:` 拼接）。
   *  两个 id 都存下来，运行期就能确定性地还原拼接形式，不必靠「拿裸 id 去所有
   *  子图定义里扫一遍」的巧合兜底 —— 后者在同名内部 id 或定义缺失时会静默失效
   *  （表现为「改了参数没生效」）。顶层勾选的条目没有本字段。 */
  hostNodeId?: string;
  /** IO 编辑模式里选的**语义**分桶 —— 不是数据类型。
   *  取值为 "param" / "widget" / "output"（自定义种类可自由取值）。 */
  kind: string;
  label?: string | undefined;
  /** 多模式参数覆盖层。键为模式码，值为该模式下的默认值与可见性。
   *  存在 workflowIO 的 JSON 列内，因此新增模式无需改表结构。
   *  键名 `modeOverrides` 刻意与 `WorkflowTemplate.modes`（工作流级模式清单）
   *  区分开 —— 两者都叫 `modes` 时是同一个 JSON 列里的两种含义，读的人分不清，
   *  所以**只有一个名字**（历史列里那个 `modes` 键由 `parseWorkflowIOMap` 归一）。 */
  modeOverrides?: Record<string, WorkflowIOModeOverride> | undefined;
  multiline?: boolean;
  name: string;
  nodeId: string;
  nodeTitle?: string | undefined;
  /** 由 ComfyUI /object_info 解析出的 COMBO 候选项列表。 */
  options?: Array<string>;
  /** 把某个由控件支撑的输入标为必填。 */
  required?: boolean | undefined;
  /** seed 类参数的「控件后行为」（fixed / increment / decrement / random），
   *  与 ComfyUI 的 control_after_generate 对应；仅 seed 类 widget 有意义。 */
  seedMode?: string | undefined;
  /** 本层槽位上**作者写的**业务名（与槽位名不同才有值）。
   *
   *  富化链里它排在通用翻译（`localized`）之后，故不参与显示；但它是判定
   *  「本地存的那串是不是机器生成的槽位名」的第二判据：富化名恰好停在槽位名
   *  （`value_1`）时，只有它还能说明本层确实有作者命名。没有它，同名条目在
   *  写入时会被当成作者命名固化回库，显示名随即退回别名（ISSUE #349）。 */
  slotLabel?: string;
  /** ComfyUI 的数据类型：STRING / INT / FLOAT / BOOLEAN / IMAGE / VIDEO … */
  type?: string | undefined;
};
/** 单个参数在某一个模式下的覆盖项。 */
export type WorkflowIOModeOverride = {
  /** 覆盖该模式下的默认值；undefined = 不覆盖，回退到通用默认值。 */
  defaultValue?: unknown;
  /** 该模式下是否标记为必填；undefined = 不覆盖，回退到条目级 required。 */
  required?: boolean;
  /** 该模式下 seed 类参数的「控件后行为」（fixed / increment / decrement /
   *  random）；undefined = 不覆盖，回退到条目级 seedMode。 */
  seedMode?: string;
  /** 该模式下是否显示此参数；undefined = 显示（默认可见）。 */
  visible?: boolean;
};
/** 方向 × 种类判别联合：合法的 (direction, kind) 组合只有 `input+param`、
 *  `input+widget`、`output+output` 三种；`output+param` 这类非法组合在类型层面
 *  就被排除（`kind` 仍是开放字符串，自定义种类经 `WorkflowIOEntry` 透传，
 *  不进这条判别联合）。 */
export type IOParamSlot =
  | { direction: "input"; kind: "param" | "widget" }
  | { direction: "output"; kind: "output" };

export type WorkflowIOMap = Record<string, WorkflowIOEntry>;

/* ── 形状契约（外部输入边界，规范 §5.5）──────────────────────────────────
 * workflowIO **列的解析**。schema 放在类型旁边（同一处定义、同一处演进），
 * 消费方（tRPC 路由）只调用 `parseWorkflowIOMap`，不自己复制判据。 */
/** 条目的**身份字段**是硬约束（写入侧一定带这四个）；`.loose()` 是关键 ——
 *  富化字段（label / type / defaultValue / modeOverrides / hostNodeId / slotLabel …）
 *  必须原样留下，剥键会让工作流库列表上的显示名与控件类型整片退化。
 *  形状不符的条目丢弃：换作盲转型（`as unknown as WorkflowIOMap`），坏条目会
 *  一路流到下游某个 `.name` 读取点才炸，报错位置离成因很远。 */
const WorkflowIOEntrySchema = z.looseObject({
  direction: z.union([z.literal("input"), z.literal("output")]),
  kind: z.string(),
  nodeId: z.string(),
  name: z.string(),
});

/** 一条模式覆盖项吗（宽松判据：只校验已知字段的类型，未知字段原样保留）。 */
function isModeOverride(value: unknown): value is WorkflowIOModeOverride {
  if (!isPlainRecord(value)) {
    return false;
  }
  const required = value["required"];
  const seedMode = value["seedMode"];
  const visible = value["visible"];
  return (
    (required === undefined || typeof required === "boolean") &&
    (seedMode === undefined || typeof seedMode === "string") &&
    (visible === undefined || typeof visible === "boolean")
  );
}

/** 形如 `{ <模式码>: WorkflowIOModeOverride }` 的覆盖层吗。 */
function isModeOverrideMap(value: unknown): value is Record<string, WorkflowIOModeOverride> {
  return isPlainRecord(value) && Object.values(value).every(isModeOverride);
}

/** 解析 workflowIO 列（DB JSON 列）；非对象 → 空表，形状不符的**条目**丢弃、
 *  好条目原样保留（#4459：此前 `z.record` 整表一票否决，混进一条坏条目会把
 *  作者的全部 IO 配置静默清空 —— 与上面注释自述的「条目丢弃」口径相悖）。
 *
 *  列里可能留着把模式覆盖层写作 `modes` 键的行（该键与工作流级的
 *  `WorkflowTemplate.modes` 同名、含义完全不同，是同一列里的两种读法）。
 *  这里把这**最后一道列边界**归一到 `modeOverrides`，下游助手
 *（isVisibleInMode / resolveEntryDefault …）与消费方只读那一个名字。
 *  回退只在新键缺失时生效，不覆盖已经用新键落库的数据。 */
export function parseWorkflowIOMap(value: unknown): WorkflowIOMap {
  if (!isPlainRecord(value)) {
    return {};
  }
  const data: WorkflowIOMap = {};
  for (const [key, raw] of Object.entries(value)) {
    const parsed = WorkflowIOEntrySchema.safeParse(raw);
    if (!parsed.success) {
      continue;
    }
    const entry = parsed.data;
    /* SAFETY: 类型断言已复核（looseObject 保留未知键，删旧键 / 落新键都要动它） */
    const rec = entry as Record<string, unknown>;
    /* 旧键先删掉、再按需落新键：留着它等于让同一份覆盖层以两个名字在本列里
     * 往返 —— 下游读哪个都能读通，于是「谁是权威」永远说不清（而 `.loose()`
     * 会让它一路透传回写库）。 */
    const legacy = rec["modes"];
    delete rec["modes"];
    if (entry["modeOverrides"] === undefined && isModeOverrideMap(legacy)) {
      entry["modeOverrides"] = legacy;
    }
    data[key] = entry;
  }
  return data;
}

/** 该参数在指定模式下是否可见。未开启模式（mode 为空）时一律可见。
 *
 *  入参刻意只要求「带 modeOverrides 字段」这一结构子集，这样派生产物
 *  （WorkflowIOEntry & { ioKey, control } 等）也能直接传进来。 */
export function isVisibleInMode(
  entry: { modeOverrides?: Record<string, WorkflowIOModeOverride> | undefined } | undefined | null,
  mode?: string | null,
): boolean {
  if (!entry || typeof entry !== "object") {
    return true;
  }
  /* 模式码落库数据可能出现空串残留，语义同「没有模式语境」 */
  if (mode === undefined || mode === null || mode === "") {
    return true;
  }
  return entry.modeOverrides?.[mode]?.visible ?? true;
}

/** 参数默认值的回退：模式覆盖值 → 工作流图内读出的 defaultValue。
 *
 *  `modeOverrides[mode].defaultValue` 是作者针对**该模式**填的值（模式页签写的覆盖层），
 *  压过图内默认值；未开启模式（mode 为空）时只读图内值 —— 与 `manualTargetFor`
 *  的「没有模式就没有手工线」同构。
 *
 *  历史中间档 `entry.value`（旧「通用页签」写的全局覆盖）**整档删除**：通用页签
 *  早已移除，那一档只剩历史落库数据，且它写的值在模式语境里永远不会被读到
 *  （模式覆盖永远压过它）。落库里的残留不再透传，下一次 PATCH 自然清掉。
 *
 *  `null` 不算覆盖：它表示不出一个「有意义的默认值」，放行只会把 `null` 下发给
 *  ComfyUI；一律回退图内默认值。 */
export function resolveEntryDefault(entry: WorkflowIOEntry, mode?: string | null): unknown {
  /* 模式码落库数据可能出现空串残留，语义同「没有模式语境」 */
  if (mode !== undefined && mode !== null && mode !== "") {
    const modeDefault = entry.modeOverrides?.[mode]?.defaultValue;
    if (modeDefault !== undefined && modeDefault !== null) {
      return modeDefault;
    }
  }
  return entry.defaultValue;
}

/** 参数 required 的两级回退：模式覆盖值 → 条目级 required。
 *
 *  与 resolveEntryDefault 同语义——模式覆盖只写在 modeOverrides[mode].required，
 *  未设置该字段的模式回退到条目级（工作流库/画布等未传 mode 的消费方
 *  仍按旧行为读取 entry.required）。未开启模式（mode 为空）时只读条目级。 */
export function resolveEntryRequired(
  entry: WorkflowIOEntry | undefined | null,
  mode?: string | null,
): boolean | undefined {
  if (!entry || typeof entry !== "object") {
    return undefined;
  }
  /* 模式码落库数据可能出现空串残留，语义同「没有模式语境」 */
  if (mode !== undefined && mode !== null && mode !== "") {
    const modeRequired = entry.modeOverrides?.[mode]?.required;
    if (modeRequired !== undefined) {
      return modeRequired;
    }
  }
  return entry.required;
}

/** 参数 seedMode 的三级回退：模式覆盖值 → 条目级 seedMode（作者显式）→
 *  defaultSeedMode（工作流原图自带的 control_after_generate 默认值）。
 *
 *  与 resolveEntryRequired 同语义，按模式解析「控件后行为」，
 *  undefined = 该参数不是 seed / 没有可用的默认行为。 */
export function resolveEntrySeedMode(
  entry: WorkflowIOEntry | undefined | null,
  mode?: string | null,
): string | undefined {
  if (!entry || typeof entry !== "object") {
    return undefined;
  }
  /* 模式码落库数据可能出现空串残留，语义同「没有模式语境」 */
  if (mode !== undefined && mode !== null && mode !== "") {
    const modeSeed = entry.modeOverrides?.[mode]?.seedMode;
    if (modeSeed !== undefined) {
      return modeSeed;
    }
  }
  return entry.seedMode ?? entry.defaultSeedMode;
}

/** 收集整张 IO 表里出现过的全部模式码（去重、保持稳定顺序）。 */
export function collectModeCodes(io: WorkflowIOMap | null | undefined): Array<string> {
  const seen = new Set<string>();
  for (const entry of Object.values(io ?? {})) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (!entry || typeof entry !== "object") {
      continue;
    }
    for (const code of Object.keys(entry.modeOverrides ?? {})) {
      if (code) {
        seen.add(code);
      }
    }
  }
  return [...seen];
}
