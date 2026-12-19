/**
 * RAW 详情构建器的「逐节点输入元数据」路径（`workflow-detail-raw` 的拆分件）。
 *
 * 本件承担 `buildRawInputs` 与它私有依赖的
 * `LOAD_IMAGE_NODE_TYPES` 常量 + 5 个 helper（`proxyKey`、
 * `collectProxyWidgetPairs`、`isUuidLikeClassType`、`isWrapperAliasSlot`、
 * `subgraphAuthorLabelsByUid`）。原文件保留另三个 build* 出口
 * （`buildRawNodeMeta`、`buildNodeTypeMap`、`buildInnerNodeInputs`、
 * `buildRawView`），并从本模块 re-export `buildRawInputs`；消费者 import
 * 路径不变。
 *
 * `buildRawInputs` 是全库最大的函数（约 470 行，`check-function-length`
 * 的拆分候选之首），单拎出来同时缓解文件与函数两条棘轮。共享 interface 下沉到
 * `./workflow-detail-raw-types.ts` 叶子模块，本模块只从那里 `import type`——
 * §12.7 的 `check-circular-deps` **不看 `import type` 是不是类型层**、只要
 * AST 上有 import 关系就算边，因此只有让类型走独立的叶子模块才能真正
 * 断开循环，不是靠 `import type` 的擦除语义。
 */
import { fetchWidgetOrderTable, type RawWorkflow } from "~/lib/comfyui/raw";
import type { RawInputEntry } from "./workflow-detail-raw-types";
import { entriesForNode } from "./workflow-detail-raw-node-entries";
import { enrichSubgraphProxyWidgets, subgraphAuthorLabelsByUid } from "./workflow-detail-raw-proxy";

/**
 * 从 RAW（UI 格式）json 里构建逐节点的输入元数据（`rawInputsById`）与
 * ComfyUI 的精确外框尺寸（`sizeById`）。
 *
 * 基础解析器走每个原始节点的 `inputs[]` 数组，并盖上：
 *   - `isConnection`，取自 `inp.link`
 *   - `widget: { name }`，给暴露了内部 widget 值的输入
 *   - `widgetValue`，从 `widgets_values[k]` 取值，配一个递进的 widget 计数器
 *     （seed / noise_seed 会捆两个槽：本身的值 + 隐含的
 *     `control_after_generate` 伙伴）
 *   - `multiline`，给 `inferIsMultiline` 标出的 STRING 输入
 *   - LoadImage 一族节点上的一条合成 `preview` 条目
 *
 * 随后，子图封装节点暴露出来的 widget 值会从 `properties.proxyWidgets`
 * 富化得到 —— 封装节点自己的 `widgets_values[]` 是空的，真正的值存在内部节点
 * 的数组里。COMBO 候选值经 /api/object_info 解析（每个解析器只取一次，带缓存），
 * 盖上 `comboOptions`。
 */
export async function buildRawInputs(
  raw: RawWorkflow | null,
  comboOptionsForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<Array<string> | undefined>,
  /** 某 class 某字段是否声明了 `{"multiline": true}`（object_info 的事实）。
   *  查不到返回 `undefined` —— 多行判定退到「值很长」那条数据判据，不猜名字。 */
  multilineForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<boolean | undefined>,
  /** 工作流实际涉及的 class_type 集合（ISSUE #5641）：给了就按类拉取控件顺序，
   *  不再为一张小工作流下载整个 object_info；缺省走全量入口。 */
  classTypes?: ReadonlyArray<string>,
): Promise<{
  rawInputsById: Record<string, Array<RawInputEntry>>;
  sizeById: Record<string, [number, number]>;
}> {
  /* 给每个图节点建 `rawInputs` 查找表。原始 UI 格式里，每个节点在磁盘记录上
   * 带一个 `inputs` 数组，每项形如
   *   { name, localized_name, label?, type, link }（字段名照旧）
   * `localized_name` 是简体中文显示标签（ComfyUI 逐节点保存的），
   * `type` 是 ComfyUI 的数据类型字符串，连线与 widget 值都用它。
   * 工作流只以 API JSON 导入时，这张表是空的。 */
  const rawInputsById: Record<string, Array<RawInputEntry>> = {};
  /* ComfyUI / litegraph 节点的 `size`（[w, h]）—— 透传出去，画布便能按
   *  ComfyUI 的精确尺寸画出每个节点框（用户期望卡片与导入的配置一致，
   * 包括那些内部留白很大的超尺寸框）。API 格式的 `tpl.graph` 把 `size` 丢了，
   * 因此这里按 id 从 `raw.nodes`（它还带着）里捞回来。 */
  const sizeById: Record<string, [number, number]> = {};
  /* 控件顺序表（classType → 控件名数组，含 control_after_generate
   * 哨兵槽）。惰性拉取 —— 只有真的遇到「inputs[] 没覆盖到的控件值」时才请求
   * object_info，避免每个工作流都白跑一次；ComfyUI 未启动时 30s 负缓存生效，
   * 拿不到表也只是退回旧逻辑，不会拖慢。 */
  let widgetOrderTable: Record<string, Array<string>> | null = null;
  const ensureWidgetOrderTable = async (): Promise<Record<string, Array<string>>> => {
    widgetOrderTable ??= await fetchWidgetOrderTable(classTypes);
    return widgetOrderTable;
  };
  /* 子图边界 pin 的作者名（wrapper 槽位别名 → 作者业务名），供 wrapper 分支
   *  回填 —— 见 subgraphAuthorLabelsByUid 的说明。 */
  const subgraphAuthorLabels = subgraphAuthorLabelsByUid(raw);
  if (raw && Array.isArray(raw.nodes)) {
    for (const rn of raw.nodes) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
      if (!rn) {
        continue;
      }
      /* 给**每个**原始节点都记 `size`，与该节点有没有 `inputs` 数组无关。
       * 有些 litegraph 导出（以及部分测试夹具）会在仍有 `size` 的节点上省略
       * `inputs`；把 size 挂在 `inputs` 上判，会把这些尺寸误丢。
       * （下面那一趟 rawInputsById 仍然需要 `inputs`，
       * 所以这里单独走一遍。）
       *  guard below.) */
      const rnSize = Array.isArray(rn.size) && rn.size.length >= 2 ? rn.size : undefined;
      if (rnSize) {
        sizeById[String(rn.id)] = [Number(rnSize[0]) || 0, Number(rnSize[1]) || 0];
      }
      if (!Array.isArray(rn.inputs)) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      const list = await entriesForNode({
        ensureWidgetOrderTable,
        multilineForClassField,
        rn,
        subgraphAuthorLabels,
      });
      rawInputsById[String(rn.id)] = list;
    }
  }
  /* 第二阶段：子图封装节点的 proxyWidgets 富化（独立函数，见其说明）。 */
  await enrichSubgraphProxyWidgets({
    raw,
    rawInputsById,
    comboOptionsForClassField,
    multilineForClassField,
  });

  return { rawInputsById, sizeById };
}
