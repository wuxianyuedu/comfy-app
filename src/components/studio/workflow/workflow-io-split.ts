// #6444 拆件：工作流 IO 的**标签与拆分**（ioKey 读取 / 同 pin 判定 / 展示标签 / 拆表）。
// 依赖控件推断层，方向单一。
import { isPlainRecord } from "~/lib/is-record";
import type { WorkflowIOEntry, WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ControlKind } from "./workflow-io-controls";
import { controlForEntry, hasDeclaredType } from "./workflow-io-controls-infer";

export function readIoKey(entry: unknown): string | undefined {
  if (!isPlainRecord(entry)) {
    return undefined;
  }
  const value = entry["ioKey"];
  return typeof value === "string" ? value : undefined;
}

/** 两条记录是不是同一个 pin —— 撞名判定必须先排除「条目自己」。不能只看对象身份：同一行渲染时会按当前模式派生拷贝（`{...entry, seedMode}`，见 DynamicWorkflowFormView 的 renderRow；GroupedControls 折叠态的行也是现造的拷贝），身份比较会把每一行判成「与自撞名 → 回退 name」，显示名掉回 `value_1`（ISSUE #349 的根因）。
 *  判据按可靠度递降：对象身份 → `ioKey` →「节点 + 方向 + 槽位名」三元组（三元组就是 ioKey 的拼法，任何一份拷贝都认得出来）。
 */
export function isSamePin(a: WorkflowIOEntry, b: WorkflowIOEntry): boolean {
  if (a === b) {
    return true;
  }
  const aKey = readIoKey(a);
  const bKey = readIoKey(b);
  if (aKey !== undefined && bKey !== undefined) {
    return aKey === bKey;
  }
  return a.nodeId === b.nodeId && a.direction === b.direction && a.name === b.name;
}

/** 名字是不是 ComfyUI 给子工作流槽位自动编号出的机器别名（`value_1` / 裸序号）。
 *
 *  与 workflow-editor/io-exposure 的 isWrapperAliasName 同形，但在共享层就地
 *  实现：它只回答「撞名时能不能拿这个名字当区分标记」，不需要知道宿主类名。 */
export function isMachineAliasName(name: string | undefined): boolean {
  const slot = name?.trim();
  if (slot === undefined || slot === "") {
    return false;
  }
  return /^value_\d+$/.test(slot) || /^\d+$/.test(slot);
}

/** 某个暴露 pin 的最优显示标签：画布 IO 编辑器优先用 `label`，让作者看到 `positive_prompt` / `negative_prompt` 而不是光秃秃的 ComfyUI 键（`text` / `text_1`）。传入 `allEntries` 时，标签相同的条目退到消歧后缀，视觉上仍分得开（两个都叫「图像」的 pin → `inputImage` / `outputImage`）。
 *  两条硬性约束（ISSUE #349）：①「条目自己」不算撞名 —— 同一 pin 渲染时有派生拷贝（叠加 seedMode / required、折叠态现造的行），身份必须认得出，否则每行都跟自己撞名、名字掉回原始 pin 名；② 区分标记**绝不用机器别名** —— 封装槽位的 `name` 是 ComfyUI 自动编号的 `value_1`，用它当显示名正是用户报的「名字变回 value_1」，改用宿主节点标题区分；连标题都没有时保留作者命名，宁可两行同名也不显示平台编号产物。
 *  不传 `allEntries` 时仍是全应用早已依赖的 `label || name` 行为，既有调用方不受影响。
 */
export function ioLabel(e: WorkflowIOEntry, allEntries?: ReadonlyArray<WorkflowIOEntry>): string {
  const candidate = e.label?.trim() ?? e.name;
  if (allEntries && allEntries.length > 1) {
    for (const entry of allEntries) {
      if (isSamePin(entry, e)) {
        continue;
      }
      const other = entry.label?.trim() ?? entry.name;
      if (other !== candidate) {
        continue;
      }
      /* 撞名：换一个能区分的标记。机器别名（封装槽位 `value_N` / 裸序号）是
       *  平台编号产物，不是给用户看的名字，宁可退回宿主标题也不显示它。 */
      if (!isMachineAliasName(e.name)) {
        return e.name;
      }
      const title = e.nodeTitle?.trim();
      if (title !== undefined && title !== "" && title !== candidate) {
        return `${candidate} · ${title}`;
      }
      return candidate;
    }
  }
  return candidate;
}

/** 用户口径：参数行的顺序**由消费方自己定** —— 每行都是独立块，按存在哪些 IO pin 动态显示/隐藏，**不强制排序**。这里依赖 IO 映射的自然插入顺序（`Object.entries` 的顺序），与用户在 IO 编辑模式里看到的顺序一致；输出按标签字母序排，只作为「多个输出插入位置相同」时的稳定断开器。
 *  设计出处：§"动态更新" in Ardot 714503087315759 ——「每一块都是可以动态根据是否有对应的参数需要显示来动态更新的，参数可多可少，但是样式就是这样」；每行样式由设计固定，顺序不固定。
 */

/** 把 IO 映射拆分并排序成 UI 真正需要的三个桶：连线输入（`kind === "param"`）是「只认类型」的端口、不可编辑，只能从别的节点输出接过来；widget 输入（`kind === "widget"`）带可编辑值（下拉/数字/布尔/多行字符串）。
 *  输出在画布上与连线输入同组，因为两者都是「I/O 端点」—— 工作流与外界对接的地方；widget 输入则是作者在跑之前调的参数。
 *  `inputs` 保留成 wireInputs + widgetInputs 的扁平拼接，让还没区分这两组的消费方继续能用。
 */
export function splitWorkflowIO(io: WorkflowIOMap | undefined | null): {
  /** 向后兼容的扁平化：[wireInputs, widgetInputs]，顺序稳定。 */
  inputs: Array<
    WorkflowIOEntry & {
      control: ControlKind;
      controlInferred?: boolean;
      ioKey: string;
    }
  >;
  outputs: Array<WorkflowIOEntry & { ioKey: string }>;
  /** 带 widget 值的输入（下拉 / 数字 / 布尔 / 多行字符串等）——
   *  用户不连线也能直接编辑。 */
  widgetInputs: Array<
    WorkflowIOEntry & {
      control: ControlKind;
      controlInferred?: boolean;
      ioKey: string;
    }
  >;
  /** 没有 widget 的输入 —— 必须从别的节点输出接过来。ComfyUI 里这类是
   *  「只认类型」的端口（positive_prompt、MODEL、CLIP 等），
   *  渲染成只读芯片。 */
  wireInputs: Array<
    WorkflowIOEntry & {
      control: ControlKind;
      controlInferred?: boolean;
      ioKey: string;
    }
  >;
} {
  const wireInputs: Array<
    WorkflowIOEntry & {
      control: ControlKind;
      ioKey: string;
    }
  > = [];
  const widgetInputs: Array<
    WorkflowIOEntry & {
      control: ControlKind;
      ioKey: string;
    }
  > = [];
  const outputs: Array<WorkflowIOEntry & { ioKey: string }> = [];
  for (const [ioKey, entry] of Object.entries(io ?? {})) {
    const entryPresent = Boolean(entry);
    if (!entryPresent || typeof entry !== "object") {
      continue;
    }
    if (entry.direction === "output") {
      outputs.push({ ...entry, ioKey });
    } else {
      const enriched = {
        ...entry,
        ioKey,
        control: controlForEntry(entry),
        /* 控件种类是推断出来的（条目没有声明类型）就打标：defaultInputValues
         * 据此不给它造默认值，分组 / 渲染照常。 */
        controlInferred: !hasDeclaredType(entry),
      };
      /* `kind === "widget"` 是用户勾选节点可编辑参数时，画布侧开关写下的信号。
       *  其余情况（kind !== "widget"）一律当作只走连线 ——
       *  与画布渲染一致：那些行会渲染 🔌 芯片。
       *  `controlForEntry` → "link".  存储自新格式起即正确区分
       *  widget / param,客户端直接按 kind 分流,无需任何旧数据特判。 */
      if (entry.kind === "widget") {
        widgetInputs.push(enriched);
      } else {
        wireInputs.push(enriched);
      }
    }
  }
  /* 应用用户设定的 displayOrder：缺失（undefined）按 +Infinity 处理，不动自然插入顺序（没有顺序的既有工作流渲染结果与从前一样）；稳定排序保住同 displayOrder 项的相对次序（刚勾上的项与手动排过位的项并排时）。
   *  三组（wire / widget / output）各自独立排序 —— 画布侧 IO 预览始终「连线 + widget 输入在上、输出在下」，用户只在组内调序，这正是预览面板的设计意图。 */
  const byDisplayOrder = (itemA: { displayOrder?: number }, itemB: { displayOrder?: number }) => {
    const ao = itemA.displayOrder;
    const bo = itemB.displayOrder;
    if (ao === bo) {
      return 0;
    }
    if (ao === undefined) {
      return 1;
    }
    if (bo === undefined) {
      return -1;
    }
    return ao - bo;
  };
  wireInputs.sort(byDisplayOrder);
  widgetInputs.sort(byDisplayOrder);
  outputs.sort(byDisplayOrder);
  return {
    wireInputs,
    widgetInputs,
    inputs: [...wireInputs, ...widgetInputs],
    outputs,
  };
}

/** 输出条目在 **comfy-cli 展开后的图**里的节点 id（部分执行 `--output-node-ids`
 *  的目标 id）。顶层节点就是 `nodeId`；子图内部条目（勾了「下钻」、带
 *  `hostNodeId`）在展开后的 id 是「宿主 id : 内部 id」的拼接形式 —— 与
 *  `workflow-io-types.ts` 里 `hostNodeId` 注释记录的运行期事实同源。 */
