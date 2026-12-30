// ── 「模式契约」编辑器的展示配置与派生（规范 17 §17.2 第①层：纯配置）──────
// 契约本身由 `lib/workshop/model-mode-contract` 定义，这里只放**两个入口共用**的
// 展示口径：模式按类别分组、可追加的固定口清单、「该模式当前生效的契约」。
// 独立成模块是因为两处必须说同一套话，各写一份会在改动时静默分叉。

import { upperToken } from "~/lib/upper-token";
import {
  MODE_CONTRACT_INPUT_TYPES,
  configuredModeContracts,
  derivedModeContract,
  modeContractSignature,
  type ModeContract,
  type ModeContractCustomInput,
  type ModeContractCustomKind,
  type ModeContractInputType,
} from "~/lib/workshop/model-mode-contract";
import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";

/** 可参与契约编辑的模式（生成类；与工坊的驱动口径一致）。 */
export const CONTRACT_MODES = ALL_WORKFLOW_TYPES.filter((t) => t.isGenerative);

/** 模式按类别分组 —— 模式清单有二十多个，不分组找不到。
 *
 *  类别取自**工作流类型表**（模式本身带的那一格），不是契约里的一格：输出类别
 *  早已不是可配项（ISSUE #4072），类别由模式码唯一决定。 */
export const CONTRACT_MODE_GROUPS: Array<{
  category: "image" | "video" | "audio";
  label: string;
}> = [
  { category: "image", label: "图像" },
  { category: "video", label: "视频" },
  { category: "audio", label: "音频" },
];

/**
 * 导航树的**一棵树**：父行（模式类别）+ 挂在它下面的模式项。模式的顺序与内容一律从 `CONTRACT_MODES` 派生，不在这里重抄（§12.18）；空组顺手丢掉。
 * 每一组**必须非空**、并集恰好等于 `CONTRACT_MODES` —— 由 `mode-contract-config.test.ts` 双向比对守住（漏项是这张表的失效模式：某个模式从导航上静默消失）。
 */
/** 导航树里的一枚模式项（静态类型表与契约注册表统一起来的最小形状）。 */
export type ContractModeNavItem = {
  category: "image" | "video" | "audio";
  code: string;
  description: string;
  label: string;
};

/** 静态模式项（无注册表输入时的兜底，与 `CONTRACT_MODES` 同源）。 */
const STATIC_MODE_ITEMS: Array<ContractModeNavItem> = CONTRACT_MODES.map((type) => ({
  category: type.category,
  code: type.code,
  description: type.description,
  label: type.label,
}));

export type ContractModeTreeGroup = {
  category: "image" | "video" | "audio";
  label: string;
  /** 挂在这一组下的模式（顺序即渲染顺序）。 */
  modes: Array<ContractModeNavItem>;
};

/** 导航树：传入生效注册表时按契约里的 `label` / `category` 分组展示（含新增、
 *  改名与删除）；不传则回落静态模式表。 */
export function contractModeTree(
  contracts?: ReadonlyArray<ModeContract>,
): Array<ContractModeTreeGroup> {
  const items: Array<ContractModeNavItem> = contracts
    ? contracts.map((contract) => {
        const code = contract.mode.toUpperCase();
        const stat = ALL_WORKFLOW_TYPES.find((t) => t.code === code);
        return {
          category: contract.category ?? stat?.category ?? "image",
          code,
          description: stat?.description ?? "",
          label: contract.label ?? stat?.label ?? code,
        };
      })
    : STATIC_MODE_ITEMS;
  return CONTRACT_MODE_GROUPS.map((group) => ({
    ...group,
    modes: items.filter((item) => item.category === group.category),
  })).filter((group) => group.modes.length > 0);
}

/** 模式码 → 展示名（契约里改过名用契约的，否则取工作流类型表的中文名）。 */
export function contractModeLabel(mode: string, contracts?: ReadonlyArray<ModeContract>): string {
  const found = contracts?.find((c) => c.mode.toUpperCase() === mode.toUpperCase())?.label;
  return found ?? ALL_WORKFLOW_TYPES.find((t) => t.code === mode.toUpperCase())?.label ?? mode;
}

/** 成品配置的**静态快照**（编译进包的那份）—— 服务端读数到达前的兜底。
 *
 *  服务端下发的是**现读**的项目默认基线（写完即生效的那份，#3634）；这份静态
 *  快照只在「读数还没到」这一小段时间里顶一下，读数到了就以它为准。 */
const STATIC_CONFIGURED: ReadonlyArray<ModeContract> = configuredModeContracts();
const STATIC_BY_MODE: ReadonlyMap<string, ModeContract> = new Map(
  STATIC_CONFIGURED.map((contract) => [contract.mode, contract]),
);

/** 某模式当前生效的契约：本机覆盖里有就用它，没有就按成品配置（项目默认显式覆盖）。
 *  「改过/没改过」的判据收在这一处（两个入口的徽标、编辑器初值、封装视图都读它）。
 *  `stored` 是**生效注册表**（服务端合好的：成品配置 + 本机覆盖），
 *  `configured` 是**成品配置基准**（判「已改」用；缺省 = 静态快照）。 */
export function effectiveModeContract(
  mode: string,
  stored: ReadonlyArray<ModeContract>,
  configured?: ReadonlyArray<ModeContract>,
): { contract: ModeContract; customized: boolean } {
  const code = upperToken(mode);
  const base = configured && configured.length > 0 ? configured : STATIC_CONFIGURED;
  const inBase = base.find((c) => c.mode === code) ?? STATIC_BY_MODE.get(code);
  const fallback = inBase ?? derivedModeContract(code);
  const found = stored.find((c) => c.mode === code);
  /* 用户新增、尚未写回项目基线的模式：基线里没有它，生效值就是它的真身。 */
  if (found && inBase === undefined) {
    return { contract: found, customized: true };
  }
  if (found && modeContractSignature(found) !== modeContractSignature(fallback)) {
    return { contract: found, customized: true };
  }
  /* 「已改」判的是**内容**（与本模式成品配置深比较），不是「覆盖文件里有没有
   * 这一条」（ISSUE #3396 反馈 1 的现场：旧版保存把整份注册表写进覆盖，用户
   * 只改了一个模式、二十多个原样入库，徽标全部点亮）。内容相同的覆盖条目按
   * 没改过处理 —— 生效值回落成品配置本身，两条本来就一模一样。 */
  return { contract: fallback, customized: false };
}

/** 某模式是否已被用户改过（「已改」徽标）。 */
export function isModeContractCustomized(
  mode: string,
  stored: ReadonlyArray<ModeContract>,
  configured?: ReadonlyArray<ModeContract>,
): boolean {
  return effectiveModeContract(mode, stored, configured).customized;
}

/** 契约里还没有的固定口（供「＋ 添加口」按钮清单）。
 *
 *  参考图不在其中：它不设数量上限，由 `nextReferenceImageId` 逐个追加序号槽。 */
export function addableContractInputs(inputs: ReadonlyArray<string>): Array<ModeContractInputType> {
  return MODE_CONTRACT_INPUT_TYPES.filter(
    (t) => t.type !== "reference-image" && !inputs.includes(t.type),
  ).map((t) => t.type);
}

/** 自定义口的简单类型清单（作者新增自定义参数时选的那一项）。
 *
 *  「简单类型」的边界：只到「用什么控件录入 / 接哪一族端口」为止 —— 文本、图片、
 *  数字。更细的形状（尺寸的组合控件、时长的秒/帧单位）都带语义，需要配套的换算
 *  规则，不是一次配置能说清的，所以不开放给作者自选。 */
export const CUSTOM_INPUT_KINDS: ReadonlyArray<{
  hint: string;
  kind: ModeContractCustomKind;
  label: string;
}> = [
  { kind: "text", label: "文本", hint: "单行文本，可落到工作流的文本行" },
  { kind: "image", label: "图片", hint: "选本地图片上传，可落到图片行" },
  { kind: "number", label: "数字", hint: "数值输入，可落到数值 / 选项行" },
];

/** 自定义口类型 → 展示名。 */
export function customInputKindLabel(kind: ModeContractCustomKind): string {
  return CUSTOM_INPUT_KINDS.find((item) => item.kind === kind)?.label ?? kind;
}

/** 契约口的**类型说明**（ISSUE #3762：变量名悬停可见类型；ISSUE #3778：
 *  类型一行、描述另起一行，类型值用英文 —— 与口 id 同一语言，不再中译一层的
 *  「文本 / 数字」）。
 *
 *  `size` 是复合口，描述里展开它的两类等价组成（与编辑器「口径说明」同源，
 *  不另抄一份规则）；自定义口的类型就是作者选的简单类型（kind 本身是英文词），
 *  描述取该类型的常驻说明。返回**结构**而不是拼好的一整句：分两行渲染由视图
 *  负责，这里只管内容。 */
const LORA_NAME_DESCRIPTION = "角色 LoRA 名称";
const LORA_STRENGTH_DESCRIPTION = "LoRA 强度（0~2）";

export function contractInputTypeInfo(
  id: string,
  customInputs: ReadonlyArray<ModeContractCustomInput>,
): { description: string; type: string } {
  const custom = customInputs.find((def) => def.id === id);
  if (custom) {
    return {
      description:
        CUSTOM_INPUT_KINDS.find((item) => item.kind === custom.kind)?.hint ?? "自定义参数",
      type: custom.kind,
    };
  }
  if (/^lora-name(?:-\d+)?$/.test(id)) {
    return { description: LORA_NAME_DESCRIPTION, type: "text" };
  }
  if (/^lora-strength(?:-\d+)?$/.test(id)) {
    return { description: LORA_STRENGTH_DESCRIPTION, type: "number" };
  }
  switch (id) {
    case "prompt": {
      return { description: "生成内容的描述", type: "text" };
    }
    case "negative": {
      return { description: "不想出现的内容，可留空", type: "text" };
    }
    case "size": {
      return {
        description:
          "两类等价写法任选：比例 + 分辨率（1k/2k/4k），" +
          "或 比例 + 百万像素（1M/2M/4M）+ 倍数（8/16/32/64）；选分辨率时按场景尺寸表换算",
        type: "size",
      };
    }
    case "seed": {
      return { description: "抽卡种子，同一种子同一结果", type: "number" };
    }
    case "duration": {
      return { description: "视频时长（秒）", type: "number" };
    }
    case "reference-image": {
      return { description: "参考图（可多个，按序号槽追加）", type: "image" };
    }
    case "first-frame": {
      return { description: "视频首帧", type: "image" };
    }
    case "last-frame": {
      return { description: "视频尾帧", type: "image" };
    }
    default: {
      return { description: "统一输入口", type: "" };
    }
  }
}

/** **全部预制口** + 「本契约是否已经用了它」—— 「浏览全部参数」用。
 *
 *  与 `addableContractInputs` 的分工：那个给「＋ 添加」按钮清单（只列还没加的），
 *  这个给一张**完整**的参数表（已加的也在，标出来），否则用户看不到「一共能有
 *  哪些口」——只看得见剩下的那几个，读起来像「这套系统只支持这些参数」。 */
export function contractInputCatalog(
  inputs: ReadonlyArray<string>,
): Array<{ added: boolean; count: number; label: string; type: ModeContractInputType }> {
  return MODE_CONTRACT_INPUT_TYPES.map((item) => {
    const count =
      item.type === "reference-image"
        ? inputs.filter((id) => id.startsWith("reference-image")).length
        : inputs.filter((id) => id === item.type).length;
    return {
      type: item.type,
      label: item.label,
      added: count > 0,
      count,
    };
  });
}
