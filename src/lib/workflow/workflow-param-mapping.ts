/* ── 对外参数 → 工作流节点参数的「映射」模型 ──
 *
 * ISSUE #145 把工作流库里的自定义工作流封装成"只对外暴露提示词/尺寸/参考图"。
 * 但对外参数（工坊侧）与工作流内部真正的 pin 之间，需要一个**作者可编辑**的
 * 对应关系：同一个「提示词」对外口可能落在 CLIPTextEncode.text 或自定义节点的
 * prompt 槽；「尺寸」可能是一对 width/height，也可能是一个 resolution_preset。
 *
 * 本模块只做三件纯事（无 React、无 IO，规范 §17.2 第②层）：
 *   1. `buildParamEntries`  把服务端富化的 workflowIO 归并成「按节点分组的对外
 *      参数条目」——同一节点上的多个 pin 是**同一个对外参数**（提示词 = 一个
 *      节点的一个参数），而不是两行；
 *   2. `resolveMapping`     读出**作者画的线**（`paramMap.source.mode:<模式>`）：
 *      某个口落在哪一行，只由这条线决定；
 *   3. `applyParamMapping`  把映射落到运行时载荷上（`workflowInputs` 三元组）。
 *
 * **落点完全依赖作者画线，没有「猜一个默认落点」这回事**（ISSUE #632）：曾经的
 * `autoMapEntries` 按端口名字启发式给每个口挑一行，命中不了就退到「该节点上第一个
 * 标量口」。问题是**猜错的时候用户无从察觉** —— 页面默认显示的落点看着就像作者
 * 自己连的，跑起来值落到别处。作者画的线永远比猜得准，所以猜的那一层整条去掉：
 * 没有线就是**未配置**（如实显示），要么作者连，要么这个口本来就不需要。
 *
 * 落库位置：沿用既有的 `paramMap` JSON 列，`source` 命名空间下**只按模式**存放
 * 作者连过的线，键写作 `source.mode:<模式>`（值 = `{ <entryId>: ioKey | null }`）。
 *
 * 为什么没有「与模式无关的覆盖」：留一个通用层只会让「这条覆盖到底哪个模式在
 * 生效」变成需要推理的问题，两套键空间互相覆盖也正是丢覆盖的历史根因。因此没有
 * 选中模式时**写入是空操作**，每条覆盖都归属一个模式。
 *
 * 本模块**只产出数据**：运行期由 `applyParamMapping` 按作者画的线严格落值（没
 * 有线就不落）。工作流库「画布节点」页签上的三列 React Flow 节点（卡片列 /
 * 宿主卡片 / 输出卡片列）是同一份数据的视图（`workflow-library-param-cards` +
 * `WorkflowLibraryCanvas`）—— 拖线即编辑落点，映射没有第二套界面。
 *
 * 拆包：分类模型与判定 / 展示类纯函数（`ParamClass`、`PinFamily`、
 * `SIZE_CLASSES`、`ParamEntry`、`paramOutputPorts`、`wiredTargetsForEntry`
 * 等 15 个符号）已下沉到 `./workflow-param-classes.ts`（叶子模块）。本文件
 * 只做**映射**（组装 / 存储 / 解析 / 落值 / 布局常量）并把分类符号 re-export
 * 回来；消费者 import 路径不变。
 */

export * from "./workflow-param-classes";
export * from "./workflow-param-mapping-entries";
export * from "./workflow-param-mapping-model";
export * from "./workflow-param-mapping-apply";

/* ── 对外参数卡片的视觉常量（纯派生，无 React / 无 IO） ──
 *
 * 卡片本体 `WorkflowParamCard` 用这里的行高常量。谁都不许自己再写一套字面量：
 * 卡片高度各写一份，线就会连到卡片外面去。
 *
 * **画布几何（节点 id 前缀 / 卡片坐标 / 卡片高度推算）已随编辑器卡片一起删除**：
 * 卡片现在只出现在工作流库详情的「画布节点」页签，位置与三列布局由 React Flow
 * 的节点坐标（`workflow-library-wire-graph` 的 `layoutLibraryNodes`）承担，
 * 这里不需要第二套几何。
 */

/** 卡片头（标题）行高。 */
export const PARAM_NODE_HEADER_H = 26;

/** 输出端口区的行高（视觉上就是一行带类型徽标的端口）。
 *
 *  此前这里还有 `PARAM_NODE_ROW_H` / `PARAM_NODE_PAD_Y` / `PARAM_NODE_DOT_SIZE`
 *  / `PARAM_NODE_DOT_OFFSET` 四个常量，实测全库（含测试）零消费 —— 它们描述
 *  的是「输入列与输出列的卡片列布局」，而那套布局早已随编辑器卡片一起删除
 *  （见本段的文件头注释），只剩输出端口行还在用。按 §12.15 第三条删除：
 *  需要时再引入，代价远低于长期维护一批「看起来在管几何、实际谁都读不到」的
 *  常量。 */
export const PARAM_NODE_OUTPUT_ROW_H = 22;
