"use client";

import { Badge } from "~/components/ui/badge";
import { SourceTag } from "~/components/ui/source-tag";
import { StatusDot } from "~/components/ui/status-dot";
import type { ModelTreeEntry, ModelTreeNode } from "./model-test-tree";

/** 该节点子树里正在生成的**不同取值**数（分组节点的「N 生成中」徽标）。 */
export function generatingCount(
  node: ModelTreeNode,
  generatingModels: ReadonlySet<string>,
): number {
  const values = new Set<string>();
  const walk = (current: ModelTreeNode) => {
    if (current.entry !== undefined) {
      if (generatingModels.has(current.entry.value)) {
        values.add(current.entry.value);
      }
      return;
    }
    current.children.forEach(walk);
  };
  walk(node);
  return values.size;
}

/** 「生成中」徽标（相关记录同款形态的省空间版，本轮）：可见只剩一颗呼吸圆点
 *  （分组级再带一个数量），「生成中」三个字收进 `aria-label` 留给读屏 —— 左栏窄，
 *  文字占横向空间。走 `ui/badge` + `ui/status-dot`（§16.2.4 棘轮）。 */
export const GeneratingBadge = ({ className, count }: { className?: string; count?: number }) => {
  return (
    <Badge
      aria-label={count === undefined ? "生成中" : `${count} 个生成中`}
      className={className}
      size="pill-md"
      tone="warning"
    >
      <StatusDot pulse sizeClass="size-1.5" state="busy" />
      {count === undefined ? null : <span className="tabular-nums">{count}</span>}
    </Badge>
  );
};

/** 来源徽标：磁盘 / 官方 / 云端走 SourceTag，远端 / 本地走中性 pill。叶子行与
 *  「单来源已收起」的组头共用一份（模型行右侧直接标来源，不再多挂一层）。 */
export const SourceBadge = ({ source }: { source: ModelTreeEntry["source"] }) =>
  source === "remote" || source === "local" ? (
    <Badge size="pill-md" tone="neutral">
      {source === "remote" ? "远端" : "本地"}
    </Badge>
  ) : (
    <SourceTag source={source} />
  );
