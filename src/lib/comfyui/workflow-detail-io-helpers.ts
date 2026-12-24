import type { RawInputEntry, RawNodeMeta } from "~/lib/comfyui/workflow-detail-raw";

/** 把存档里的 nodeId 对齐到实际存在的键形态（短 id / UUID 前缀匹配）。 */
export function resolveCanonicalNodeId(
  full: string,
  rawInputsById: Record<string, Array<RawInputEntry>>,
  rawNodeMeta: Array<RawNodeMeta>,
  graph: Record<string, unknown>,
): string {
  return (() => {
    const metaById: Record<string, boolean> = Object.fromEntries(
      rawNodeMeta.map((meta) => [meta.id, true]),
    );
    const dicts: Array<Record<string, unknown>> = [rawInputsById, metaById, graph];
    for (const dict of dicts) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
      if (!dict) {
        continue;
      }
      if (Object.hasOwn(dict, full)) {
        return full;
      }
    }
    /* 兜底：把 `9b9009e4` 与 `9b9009e4-2d3d-…` 对上。要求前缀之后紧跟
     * 一个词边界字符（`-`），这样 `9b9009e4` 永远不会
     * 因此不会与 `9b9009e44` 相撞。 */
    for (const dict of dicts) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
      if (!dict) {
        continue;
      }
      const hit = Object.keys(dict).find(
        (key) =>
          key.length > full.length && key.startsWith(full) && key.charAt(full.length) === "-",
      );
      if (hit !== undefined) {
        return hit;
      }
    }
    return full;
  })();
}

/** 在顶层 / 子图内部两套输入元数据里定位存档条目对应的原始输入。 */
export function findRawInputEntry(
  v: { name: string },
  canonicalNodeId: string,
  rawInputsById: Record<string, Array<RawInputEntry>>,
  innerInputsById: Record<string, Array<RawInputEntry>> | undefined,
): RawInputEntry | undefined {
  const inputEntries = rawInputsById[canonicalNodeId] ?? [];
  const ri =
    inputEntries.find((raw) => raw.name === v.name) ??
    /* 键漂移：修复前某些路径把**画布上的显示名**写进了 `name`，于是存下来的
     *  条目变成 `4::widget::1` / `4::widget::Seed` —— 它既不是 ComfyUI 的槽位
     *  名，也不在包装层槽位表里，按名字回查必然落空，类型退化成 `*`、显示名
     *  退化成那串脏值（「名字变成 1」）。
     *
     *  判据收敛成「同一节点上恰好只有一个暴露槽位与这个脏名字同名」才认：
     *  多插槽节点（KSampler 的 seed / steps / cfg…）绝不会被误认，宁可这一条
     *  少一个名字，也不把别的槽位的 label 安到它头上。
     *
     *  比对时把作者业务名也纳入（`proxyField.label` / 本层 `label`）——
     *  漂移进去的常常正是勾选那一刻的画布显示名（= 作者业务名）。 */
    inputEntries.find((raw) => {
      if (!raw.widget) {
        return false;
      }
      /* 候选名字集合：真实槽位名 + 内部字段名 + 本层作者名 + 内部作者名。
       *  「恰好只有一个暴露槽位认领这个名字」才认 —— 多插槽节点上同名者
       *  不止一行时宁可放过，也不把别的槽位的 label 安到这一行。 */
      const names = [raw.name, raw.proxyField?.field, raw.label, raw.proxyField?.label];
      if (!names.includes(v.name)) {
        return false;
      }
      return (
        inputEntries.filter((other) => {
          if (!other.widget) {
            return false;
          }
          return [
            other.name,
            other.proxyField?.field,
            other.label,
            other.proxyField?.label,
          ].includes(v.name);
        }).length === 1
      );
    }) ??
    inputEntries.find((raw) => raw.proxyField?.field === v.name) ??
    /* 勾选点落在子图内层视图（下钻后的画布）时，落库 nodeId 是内部节点，
     *  顶层 rawInputsById 里没有它 —— 退回子图内部节点的索引，否则类型
     *  退化成 `*`、显示名退化成 pin 名。 */
    innerInputsById?.[canonicalNodeId]?.find((raw) => raw.name === v.name);

  return ri;
}
