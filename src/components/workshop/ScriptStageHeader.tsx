"use client";

// 剧本阶段头部：正文 / 历史版本切换、字数与场景徽标、评审与编辑入口（拆出，
// 保持 ScriptStage 函数在视图热点上限内）。
import { Button } from "~/components/ui/button";
import { ScriptReviewButton } from "~/components/workshop/ScriptReviewButton";

export type ScriptStageTab = "content" | "history";

export type ScriptStageHeaderProps = {
  onOpenEditor: () => void;
  onScriptRevised: (markdown: string) => void;
  onTabChange: (tab: ScriptStageTab) => void;
  /** 项目类型：传给评审入口，动画项目按动漫专属量表展示维度名。 */
  projectType?: string | undefined;
  scenesCount: number;
  scriptChars: number;
  scriptTab: ScriptStageTab;
};

export const ScriptStageHeader = ({
  onOpenEditor,
  onScriptRevised,
  onTabChange,
  projectType,
  scenesCount,
  scriptChars,
  scriptTab,
}: ScriptStageHeaderProps) => {
  return (
    <div className="border-border flex flex-wrap items-center gap-2 border-b px-5 py-3">
      <div aria-label="剧本视图" className="flex items-center gap-1" role="tablist">
        <Button
          aria-selected={scriptTab === "content"}
          className={`h-auto rounded-lg px-2.5 py-1 text-sm font-medium ${
            scriptTab === "content"
              ? "bg-subtle text-ink hover:bg-subtle"
              : "text-ink-muted hover:text-ink"
          }`}
          onClick={() => {
            onTabChange("content");
          }}
          role="tab"
          type="button"
          variant="ghost"
        >
          剧本内容
        </Button>
        <Button
          aria-selected={scriptTab === "history"}
          className={`h-auto rounded-lg px-2.5 py-1 text-sm font-medium ${
            scriptTab === "history"
              ? "bg-subtle text-ink hover:bg-subtle"
              : "text-ink-muted hover:text-ink"
          }`}
          onClick={() => {
            onTabChange("history");
          }}
          role="tab"
          type="button"
          variant="ghost"
        >
          历史版本
        </Button>
      </div>
      {scriptTab === "content" && (
        <>
          <span className="text-ink-muted bg-subtle text-2xs rounded-full px-2.5 py-0.5 tabular-nums">
            约 {scriptChars} 字
          </span>
          {scenesCount > 0 && (
            <span className="text-ink-muted bg-subtle text-2xs rounded-full px-2.5 py-0.5">
              场景 {scenesCount}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {/* 剧本评审闭环入口（FR-QA-07 ④）：改写成功把新剧本喂回编辑器。 */}
            <ScriptReviewButton onScriptRevised={onScriptRevised} projectType={projectType} />
            {/* 品牌渐变每屏只一处：与空态的「新建剧本」处在互斥分支上。 */}
            <Button className="px-4" onClick={onOpenEditor} type="button" variant="primary-solid">
              编辑剧本
            </Button>
          </div>
        </>
      )}
    </div>
  );
};
