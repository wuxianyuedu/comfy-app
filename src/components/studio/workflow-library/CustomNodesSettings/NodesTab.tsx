"use client";

import { RefreshCw } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import type { CustomNodesSettingsController } from "./hooks/use-custom-nodes-settings";
import { NodesDirectorySection, NodesParentBlock } from "./NodesTabParts";
import { ManifestSummary, ParseProgressBanner } from "./SettingsParts";

export const NodesTab = ({ ctrl }: { ctrl: CustomNodesSettingsController }) => {
  const {
    saveErr,
    onParseAll,
    summary,
    loading,
    progress,
    savedPaths,
    parsing,
    totalAcrossParents,
    parentBlocks,
    parentExpansion,
    perPkgParsing,
    onParseAllParent,
    nodeListExpansion,
    manifestByNode,
    nodeCardExpansion,
    onParseSingle,
  } = ctrl;
  return (
    <>
      {/* 节点目录只读展示：由设置的 ComfyUI 路径自动推导，不再支持手动配置 */}
      <NodesDirectorySection
        loading={loading}
        onParseAll={onParseAll}
        parsing={parsing}
        savedPaths={savedPaths}
        saveErr={saveErr}
        totalAcrossParents={totalAcrossParents}
      />

      {/* 实时清单摘要 */}
      {summary && <ManifestSummary summary={summary} />}
      {loading && !summary && <ParseProgressBanner progress={progress} />}

      {/* 按父级分组的可折叠视图。每个顶层目录自成
 一块；块内的子包可经箭头隐藏 / 显示，
 好让用户一次专注一棵源码树。 */}
      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-ink text-sm font-medium">
            可导入的节点包
            {totalAcrossParents.outdated > 0 && (
              <Badge className="ml-2 inline-flex items-center gap-1" size="pill-sm" tone="warning">
                <RefreshCw className="size-4" /> {totalAcrossParents.outdated} 个有更新
              </Badge>
            )}
          </span>
          <span className="text-ink-muted text-xs">
            共 {totalAcrossParents.total} 个子包
            {savedPaths.length > 0
              ? ` · 已加载 ${totalAcrossParents.loaded + totalAcrossParents.outdated}/${totalAcrossParents.total}`
              : ""}
          </span>
        </div>
        {savedPaths.length === 0 && !loading && (
          <div className="border-border bg-bg/50 text-ink-soft rounded-lg border border-dashed p-4 text-center text-xs">
            配置 ComfyUI 安装路径后，会自动发现其下的节点包。
          </div>
        )}
        <div className="flex flex-col gap-2">
          {parentBlocks.map((block) => (
            <NodesParentBlock
              block={block}
              key={block.parent}
              manifestByNode={manifestByNode}
              nodeCardExpansion={nodeCardExpansion}
              nodeListExpansion={nodeListExpansion}
              onParseAllParent={onParseAllParent}
              onParseSingle={onParseSingle}
              parentExpansion={parentExpansion}
              parsing={parsing}
              perPkgParsing={perPkgParsing}
            />
          ))}
        </div>
      </div>
    </>
  );
};
