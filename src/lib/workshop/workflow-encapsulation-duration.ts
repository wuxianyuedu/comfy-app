/* ── 工作流库 → 工坊的「对外参数封装」 ──
 *
 * 工坊（镜头生图 / 视频生成）不该把工作流库里的全部参数摊给用户：一个
 * ComfyUI 工作流可能暴露几十个 widget（steps / cfg / sampler / 各种自定义
 * 节点参数），让编剧型用户逐个填是不合理的。ISSUE #145 的口径是：工坊对外
 * 只暴露「提示词 / 尺寸 / 参考图」三样，其余参数一律用工作流图内自带的值
 * （工坊不下发）。
 *
 * 本模块只做一件事：把工坊的对外值翻译成**契约口 id → 值**，交给映射层落到
 * **作者连过线的端口**上（`applyParamMapping`，只认作者画的线）。
 *
 * **落点只认作者连的线**（用户口径：「工坊封装都靠手动连线，不靠名字约定」）：
 * 某个口（提示词 / 首帧 / 尾帧 / 参考图…）落到工作流的哪一行，由工作流库里作者
 * 拖出来的线声明 —— 与「画布节点」页签的就地运行、与封装状态派生
 * （`workshop-encapsulation-status`）走的是同一份映射
 * （`workflow-param-mapping` 的 `buildParamEntries` + `resolveMapping`）。
 *
 * 这里此前另有一套**按名字 / 节点类名猜槽位**的分类（`classifyWorkshopPin` /
 * `classifyVideoPin`）：图片口是首帧还是尾帧看 `LoadImageFirstFrame` 这类类名、
 * 看 pin 名里有没有「首帧」；尺寸落在宽还是高看名字里有没有 `width`。猜错的时候
 * 用户无从察觉 —— 库里的线说连的是这个口，工坊却按名字把值落到别处。整套名字
 * 启发式已删除：**没有线就是未配置**，如实进 `unmatched`。
 *
 * 无 React、无 IO（规范 §17.2 第②层），因此可直接单测。
 */
// #6444 拆件：**时长口与负向词**这一族 —— 端口按帧还是按秒、值怎么对齐端口候选、
// 负向词折成正向补充词。
import type { WorkflowIOEntry, WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import type { WorkshopExposedValues } from "./workflow-encapsulation-types";

/** 该时长端口按「帧」还是按「秒」表达。
 *
 *  这一条**必须**看端口名：两种单位在类型上都是数字，没有别的判据（工坊的契约
 *  只有一个「时长」口，落点由作者连线声明；单位是端口自己的事）。 */
function durationPinUsesFrames(e: WorkflowIOEntry): boolean {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- workflowIO 列来自外部 JSON：缺 name / label 的条目按空串参与匹配，不当作 undefined 抛错。
  const text = `${e.name ?? ""} ${e.label ?? ""}`.toLowerCase();
  if (/duration|seconds?|secs?|秒/.test(text)) {
    return false;
  }
  return /frames?|num_?frames|frame_?count|length|帧数/.test(text);
}

/** 时长值 → 该时长端口**自己声明的**候选（只有 COMBO 端口需要这一步）。
 *
 *  写一个不在候选里的值，ComfyUI 只会静默回落到第一个选项（用户看到的是
 *  「改了时长没生效」）。所以：
 *  1. 端口没声明候选（普通数字口）→ 原样返回；
 *  2. 候选里有逐字命中的 → 用它（回写候选本身的类型，别把 "16" 写进去当字符串）；
 *  3. 候选全是数字但没逐字命中 → 取最接近的一档（时长是连续量，落到相邻档位是
 *     可预期的；直接丢掉反而让用户看到「给了 5 秒却还是默认长度」）；
 *  4. 候选里有非数字项 → 不猜，返回 undefined，调用方退回端口默认值。 */
function matchDurationOption(entry: WorkflowIOEntry, value: number): number | string | undefined {
  const options = Array.isArray(entry.options)
    ? entry.options.filter((option): option is string => typeof option === "string")
    : [];
  if (options.length === 0) {
    return value;
  }
  const wanted = String(value);
  const exact = options.find((option) => option.trim() === wanted);
  if (exact !== undefined) {
    const trimmed = exact.trim();
    const num = Number(trimmed);
    return trimmed !== "" && Number.isFinite(num) ? num : exact;
  }
  let best: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const option of options) {
    const num = Number(option.trim());
    if (option.trim() === "" || !Number.isFinite(num)) {
      return undefined;
    }
    const dist = Math.abs(num - value);
    if (dist < bestDist) {
      best = num;
      bestDist = dist;
    }
  }
  return best ?? undefined;
}

/** 「时长」口这一次要落的值。
 *
 *  单位由**落点端口**声明（见 `durationPinUsesFrames`）；没落点时不折算（值反正
 *  落不下去，`applyParamMapping` 会如实报 unmatched），只挑调用方给的那一个。 */
export function durationValueFor(args: {
  io: WorkflowIOMap;
  resolved: Record<string, string | null>;
  values: WorkshopExposedValues;
}): number | undefined {
  const { io, resolved, values } = args;
  const target = resolved["duration"];
  const port = target !== undefined && target !== null && target !== "" ? io[target] : undefined;
  if (!port) {
    return values.duration ?? values.frames;
  }
  const wantsFrames = durationPinUsesFrames(port);
  const raw = wantsFrames ? (values.frames ?? values.duration) : (values.duration ?? values.frames);
  if (raw === undefined) {
    return undefined;
  }
  const matched = matchDurationOption(port, raw);
  return typeof matched === "number" ? matched : undefined;
}

/** 把负向提示词改写成**正向表述**（逐项「无X」，ISSUE #5042）。
 *
 *  用于不接负向词的模型 / 工作流：负向词没有落点时，把它按中英文顿号 / 逗号
 *  切项、逐项改成「无X」折进正向词，约束仍然生效（「文字，水印」→
 *  「无文字，无水印」）。确定性纯函数：同样的负向词永远得到同样的改写，可单测。
 *  切不出任何项（空白 / 纯分隔符）返回空串，调用方不折。 */
export function negativeAsPositiveText(negative: string): string {
  const items = negative
    .split(/[，,、;；\n]/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
  if (items.length === 0) {
    return "";
  }
  return `无${items.join("，无")}`;
}
