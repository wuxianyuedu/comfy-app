// ── 执行快照的图内默认值读取 ──
// 端口没传值时工作流实际用的图内值在这里读；派生主文件只管参数表的行列编排。

import { isRecord } from "~/lib/is-record";
import { rawGraphWidgetValue } from "~/lib/comfyui/raw-overrides";
import type { WorkflowIOEntry } from "~/lib/workflow/workflow-io-types";

import type { TaskDetail } from "./history-types";

/** 从执行快照的图里读端口落点的**实际值**：端口没传值时，工作流用的是图内节点上
 *  配置的默认值（如 minimax 的 aspect_ratio / megapixels / seed）—— 这些值一定存在
 * （当时的产品反馈：显示「未提供」会让人以为参数没配）。
 *
 *  快照有两种形状（与 `graph-node-class.ts` / `executed-model.ts` 的双格式识别
 *  同一组事实）：
 *   · **API 图**：`{ nodeId: { inputs: { name: value } } }` —— 按键直取；
 *   · **RAW（UI 格式原件，comfy-cli 路径落库的那种）**：`{ nodes: [...],
 *     definitions: { subgraphs: [...] } }`，控件值在 `widgets_values` 下标里。
 *  子图引脚的运行期节点 id 是 `宿主id:内部id`，两个候选都试。 */
export function graphDefaultOf(detail: TaskDetail | null, entry: WorkflowIOEntry): unknown {
  const snapshot = detail?.workflowSnapshot;
  if (!isRecord(snapshot)) {
    return undefined;
  }
  const workflow = isRecord(snapshot["workflow"]) ? snapshot["workflow"] : undefined;
  if (workflow === undefined) {
    return undefined;
  }
  const candidates =
    entry.hostNodeId === undefined
      ? [entry.nodeId]
      : [`${entry.hostNodeId}:${entry.nodeId}`, entry.nodeId];
  for (const nodeId of candidates) {
    const node = isRecord(workflow[nodeId]) ? workflow[nodeId] : undefined;
    const inputs = isRecord(node?.["inputs"]) ? node["inputs"] : undefined;
    if (inputs !== undefined && Object.hasOwn(inputs, entry.name)) {
      return inputs[entry.name];
    }
  }
  /* RAW（UI 格式）：按同一套节点定位（含子图宿主链）+ 控件槽位序读图内值。 */
  return rawGraphWidgetValue(workflow, candidates[0] ?? entry.nodeId, entry.name);
}
