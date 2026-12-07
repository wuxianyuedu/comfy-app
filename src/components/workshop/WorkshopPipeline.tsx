"use client";

// 工坊管线 —— 薄容器（规范 16 §16.2「工具建界面，前端只写逻辑」分层）：
// hooks/use-workshop-pipeline.ts 全部业务逻辑；stage-config.ts 阶段常量与派生
//（纯函数）；Workshop{Header,StageNav,StageBody,Aside}.tsx 纯展示。
// 本文件只做：取 controller → 组合视图 → 挂载弹层。

import { useState } from "react";

import { AgentFab, AgentOverlay } from "~/components/workshop/AgentOverlay";
import { WorkspaceFrame } from "~/components/studio/ViewContainer";
import { Button } from "~/components/ui/button";
import { useDraggablePosition } from "~/components/ui/use-draggable-position";
import { useWorkshopAgent } from "~/components/workshop/hooks/use-workshop-agent";
import { LLMProvider } from "~/components/workshop/LLMContext";
import { useWorkshopPipeline } from "~/components/workshop/hooks/use-workshop-pipeline";
import { WorkshopAside } from "~/components/workshop/WorkshopAside";
import { WorkshopHeader } from "~/components/workshop/WorkshopHeader";
import { WorkshopStageBody } from "~/components/workshop/WorkshopStageBody";
import { WorkshopStageRail } from "~/components/workshop/WorkshopStageRail";
import type { WorkshopAgentToolHandlers } from "~/components/workshop/hooks/use-workshop-agent";
import type { Tab } from "~/components/workshop/stage-config";
import { renderProjectFilm } from "~/lib/film/render-film-client";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { RunControlBar } from "~/components/agent-run/RunControlBar";
import { cn } from "~/lib/utils";

export type WorkshopPipelineProps = {
  /** 隐藏工坊内部的阶段轨道：项目页里六段已是项目左列表的分区，不重复展示。 */
  hideStageRail?: boolean;
  /** 受控模式下阶段变化的上报（项目页据此同步左列表高亮）。 */
  onTabChange?: (tab: Tab) => void;
  /** 受控阶段游标：项目页左侧列表驱动工坊分区时传入（ISSUE #4765）。
   *  不传 = 自治模式（独立 /workshop 路由），阶段状态由工坊自管。 */
  tab?: Tab;
};

/** Agent 入口位置的存储键与默认落点（右下角、让开底部状态栏）。
 *
 * 这两个常量提到组件外：它们是 `useDraggablePosition` 的 effect 依赖，
 * 在渲染里新造对象会让量位置的 effect 每帧重跑。 */
const AGENT_FAB_POSITION_KEY = "comfyapp:agent-fab-position:v1";
const AGENT_FAB_DEFAULT_OFFSET = { right: 24, bottom: 40 };

export function WorkshopPipeline({ tab, onTabChange, hideStageRail }: WorkshopPipelineProps) {
  const controller = useWorkshopPipeline(
    tab === undefined ? undefined : { controlledTab: tab, onControlledTabChange: onTabChange },
  );

  /* 剧本阶段聚焦（ISSUE #5395）：参考 Arc Studio / Final Draft 的 Focus Mode ——
   * 当前阶段只留写作所需面板。纯视觉开关，不写草稿、不改阶段状态；其他阶段
   * 恒为全量，随时可切回去访问被隐藏的全局块。 */
  const [showFullInScript, setShowFullInScript] = useState(false);
  const focused = controller.tab === "script" && !showFullInScript;

  // Agent 指挥助手：把 controller 的数据读写能力注入给 Agent hook。
  const agentHandlers: WorkshopAgentToolHandlers = {
    getDraft: () => ({
      meta: controller.meta,
      scriptMarkdown: controller.scriptMarkdown,
      scenes: controller.scenes,
      characters: controller.characters,
      shots: controller.shots,
    }),
    getMeta: () => controller.meta,
    setMeta: (patch) => {
      controller.setMeta((prev) => ({ ...prev, ...patch }));
    },
    setScriptMarkdown: (markdown) => {
      controller.setScriptMarkdown(markdown);
    },
    getScriptMarkdown: () => controller.scriptMarkdown,
    getCharacters: () => controller.characters,
    setCharacters: (characters) => {
      controller.setCharacters(characters);
    },
    getShots: () => controller.shots,
    setShots: (shots) => {
      controller.setShots(shots);
    },
    // Phase 5：Agent 用当前项目镜头一键成片（走服务端成片管线，含逐镜视频 + 合成 + 回写）。
    renderFilm: () =>
      renderProjectFilm({
        projectId: getActiveId(),
        videoWorkflowId: controller.videoWorkflowId || undefined,
        imageWorkflowId: controller.workflowId || undefined,
      }),
  };
  const agentController = useWorkshopAgent(agentHandlers);

  /* Agent 入口的位置：可拖动 + 跨会话记住（`ui/use-draggable-position`）。
   * 浮层展开后跟着同一份偏移走，所以位置只在 hook 里存一次 —— 常量对象
   * 提出来，避免每次渲染新造一个把它变成 effect 的依赖。 */
  const agentFab = useDraggablePosition<HTMLButtonElement>({
    storageKey: AGENT_FAB_POSITION_KEY,
    defaultOffset: AGENT_FAB_DEFAULT_OFFSET,
    onClick: agentController.openAgent,
  });

  return (
    <LLMProvider>
      <WorkspaceFrame className="bg-bg text-ink">
        {/* 整屏**一条**纵向滚动条收在这里。原先根上是 `min-h-screen`（在壳里等于
            又开一个视口高），调用点再包一层 `h-full overflow-y-auto` —— 两条滚动条
            叠着，内容一高就各滚各的。外框吃满父级、这一层自己滚，滚动条只剩一条。 */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-6">
          <WorkshopHeader
            health={controller.health}
            progressPct={controller.progressPct}
            title={controller.meta.title}
          />

          {controller.tab === "script" && (
            <div className="flex justify-end px-6 pt-4">
              <Button
                onClick={() => {
                  setShowFullInScript((prev) => !prev);
                }}
                size="sm"
                variant="ghost"
              >
                {showFullInScript ? "聚焦剧本" : "显示完整视图"}
              </Button>
            </div>
          )}

          {!focused && <RunControlBar />}

          {/* 三列：阶段轨道（固定列，不随内容挤压）+ 内容 + 右侧检查/素材。
            轨道原先是 grid 之上的一条全宽横条；现在它进网格作第一列，
            宽度取 --spacing-stage-rail 一档，不在此处重复写字面量。
            项目页内嵌（hideStageRail）时轨道由项目页左列表承担，收成两列。 */}
          <div
            className={cn(
              /* `min-h-0 flex-1`：内容区吃满滚动层的剩余高度（滚动层是 flex 列），
                 三列里的阶段内容才拿得到「到底还剩多少高度」—— 段内那些贴到窗口
                 底部的区块靠它定位（ISSUE #6218）。 */
              "grid min-h-0 flex-1 grid-cols-1 gap-5 p-6",
              hideStageRail
                ? focused
                  ? "lg:grid-cols-[1fr]"
                  : "lg:grid-cols-[1fr_308px]"
                : focused
                  ? "lg:grid-cols-[var(--spacing-stage-rail)_1fr]"
                  : "lg:grid-cols-[var(--spacing-stage-rail)_1fr_308px]",
            )}
          >
            {!hideStageRail && (
              <WorkshopStageRail
                onTabChange={controller.setTab}
                stageRatios={controller.stageRatios}
                tab={controller.tab}
                viewContext={controller.viewContext}
              />
            )}
            <WorkshopStageBody controller={controller} />
            {!focused && (
              <WorkshopAside
                apiChannels={controller.apiChannels}
                characterCount={controller.characters.length}
                clipDoneCount={controller.clipDoneCount}
                imageDoneCount={controller.imageDoneCount}
                missing={controller.missing}
                modelSelections={controller.modelSelections}
                onGoScript={() => {
                  controller.setTab("script");
                }}
                onGoToStage={controller.setTab}
              />
            )}
          </div>
        </div>
      </WorkspaceFrame>

      {/* Agent 指挥助手：入口与浮层共用同一份位置偏移（拖到哪、浮层就从哪展开）。
          浮层打开时不再渲染入口 —— 入口那一枚图标的位置由浮层自己接着表达。 */}
      {!agentController.open && (
        <AgentFab
          dragging={agentFab.dragging}
          elementRef={agentFab.elementCallbackRef}
          handleProps={agentFab.handleProps}
          offset={agentFab.offset}
          onOpen={agentController.openAgent}
        />
      )}
      <AgentOverlay
        anchor={agentFab.offset ?? AGENT_FAB_DEFAULT_OFFSET}
        controller={agentController}
      />
    </LLMProvider>
  );
}
