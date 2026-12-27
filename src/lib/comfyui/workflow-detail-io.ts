/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * workflowIO 信息补全 —— 从 workflow-detail.ts 拆出。
 *
 * 存档里只记了「暴露的是哪一个引脚」（`direction` / `kind` / `nodeId` / `name`）。
 * `kind` 是一个**语义**分桶（"param" | "widget" | "output"），**不是** ComfyUI 的
 * 数据类型 —— 因此想渲染控件的消费方（文本域还是数字框、开关还是图片上传）
 * 无从判断该用哪个。
 *
 * 与其让每个消费方各自按 (nodeId, name) 去 join `nodes[].raw_inputs[]` 与
 * `rawNodes[].outputs[]`，不如在这里 join 一次，发出一条自描述记录：
 *
 *   类型（type）           ComfyUI 数据类型 —— "STRING" | "INT" | "FLOAT" |
 *                        "BOOLEAN" | "IMAGE" | "LATENT" …（未知时是 "*"）
 *   默认值（defaultValue） 当前控件值（或 API 图里的字面量），
 *                        动态表单据此预填，而不是显示空白
 *   标签（label）          最佳展示标签（优先级：label > localized > name）
 *   节点标题（nodeTitle）  所属节点的标题，用来区分不同节点上的同名引脚
 *                        （三个采样器上都有 "seed" 的情况）
 *   多行（multiline）      ComfyUI 标为「多行倾向」（提示词量级）的 STRING 输入
 *                        → 渲染文本域，而不是单行输入
 *
 * 消费方：DynamicWorkflowForm（创建面板 + 画布工作流节点），以及画布的自动
 * 派生逻辑（第一个输出的 `type` 决定下游节点是图片节点还是视频节点）。
 */
import { upperToken } from "~/lib/upper-token";
import { asRecord } from "~/lib/comfyui/raw";
import { enrichWorkflowIOEntry } from "./workflow-detail-io-enrich";
import type {
  WorkflowIOEnrichParams,
  WorkflowIOEntry,
  WorkflowIORawEntry,
} from "./workflow-detail-io-types";

export type {
  WorkflowIOEnrichParams,
  WorkflowIOEntry,
  WorkflowIORawEntry,
} from "./workflow-detail-io-types";

/** 保存 IO 映射时把类型 / 默认值**固化**进库（fix 4 的根治）。
 *
 *  离线可用：只用 API graph 的字面量，不查 object_info。图里某个 widget 的当前
 *  值（number / boolean / 字符串）足以推断它的数值类型；字符串值无法区分 STRING 与
 *  COMBO，留给 GET 富化的候选查询 / 名字启发式，这里不替它下结论。已带
 *  type / defaultValue 的条目（client 持久化的富化 map）原样保留，绝不覆盖。
 *  COMBO 候选只能来自 object_info，离线时填不了 —— 留空由表单回落文本控件
 *  （无害：空串会被运行 payload 过滤掉）。
 *
 *  这一步让「ComfyUI 离线保存 IO」的条目下次打开时仍带真类型，不再退化成纯文本、
 *  也不再由名字猜测（猜测只在真·无元数据时兜底）。 */
export function persistEnrichedWorkflowIO(
  graph: Record<string, unknown> | undefined | null,
  workflowIO: Record<string, WorkflowIORawEntry>,
): Record<string, WorkflowIORawEntry> {
  const out: Record<string, WorkflowIORawEntry> = {};
  for (const [ioKey, v] of Object.entries(workflowIO)) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (!v || typeof v !== "object") {
      continue;
    }
    const next: WorkflowIORawEntry = { ...v };
    const node = asRecord(graph?.[String(v.nodeId)]);
    const gv = node ? asRecord(node["inputs"])?.[v.name] : undefined;
    const isScalar =
      typeof gv === "number" ||
      typeof gv === "boolean" ||
      (typeof gv === "string" && gv.length > 0);
    if (isScalar) {
      if (next.defaultValue === undefined) {
        next.defaultValue = gv;
      }
      /* 数值 / 布尔类型无歧义，直接定；字符串可能是 STRING 也可能是 COMBO，
       * 不在这里猜，交给 GET 富化。 */
      const declared = upperToken(v.type);
      if (declared === "" || declared === "*") {
        if (typeof gv === "number") {
          next.type = Number.isInteger(gv) ? "INT" : "FLOAT";
        } else if (typeof gv === "boolean") {
          next.type = "BOOLEAN";
        }
      }
    }
    out[ioKey] = next;
  }
  return out;
}

/** 把存档里的 IO 选择补全成自描述记录（字段语义见模块头注）。
 *  纯函数 —— 只依赖入参。 */

export async function enrichWorkflowIO(
  params: WorkflowIOEnrichParams,
): Promise<Record<string, WorkflowIOEntry>> {
  const workflowIO: Record<string, WorkflowIOEntry> = {};
  for (const [ioKey, v] of Object.entries(params.workflowIORaw)) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (!v || typeof v !== "object") {
      continue;
    }
    /* IMAGEUPLOAD（LoadImage 的「选择文件上传」按钮）不是可下发的 IO 参数：
     * 它是前端上传按钮 —— 真正的文件选择在同节点的 `image` COMBO 部件上，
     * 且 API 图不携带 `upload` 部件（写入它的值会在 API 转换时被整体剥掉）。
     * 富化层不产出该条目；存档里的历史连线由此悬空，回落挂载补位。 */
    if (upperToken(v.type) === "IMAGEUPLOAD") {
      continue;
    }
    const entry = await enrichWorkflowIOEntry(params, v);
    if (entry === null) {
      continue;
    }
    workflowIO[ioKey] = entry;
  }
  return workflowIO;
}
