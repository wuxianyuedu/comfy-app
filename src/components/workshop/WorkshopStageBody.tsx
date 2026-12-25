"use client";

// 工坊中间列：按当前阶段分发内容。纯展示 + 事件上抛，数据来自 controller。
// 各 stage 的重型子组件按 stage 懒加载（热更新重编范围不再横跨整条工坊链路）。
// 代价：`import()` 在 dev server 重建后可能撞上「分块已被换掉」而 reject，
// 冒到路由级边界会让整屏一起崩（ISSUE #1900 同族），故每段套 `<StageBoundary>`
// 局部隔离 + 给「重新加载页面」出口。

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Icon } from "~/components/ui/icon";
import { useScriptImport } from "~/components/workshop/hooks/use-script-import";
import type { WorkshopPipelineController } from "~/components/workshop/hooks/use-workshop-pipeline";
import { DraftIntegrityHint } from "~/components/workshop/DraftIntegrityHint";
import { StageFrame } from "~/components/workshop/StageFrame";
import { STAGE_DEFS } from "~/components/workshop/stage-config";
import { useMarkdownHtml } from "~/components/workshop/hooks/use-markdown-html";
import { WorkshopStageViews } from "./WorkshopStageViews";

type WorkshopStageBodyProps = {
  controller: WorkshopPipelineController;
};

export const WorkshopStageBody = ({ controller }: WorkshopStageBodyProps) => {
  const {
    /* 任务归属：这一屏的生成要落到哪个项目（镜头号在每条生成路径上现取） */
    activeProjectId,
    episodeTargetDurationSec,
    tab,
    setTab,
    stageIndex,
    stageTitle,
    stageDesc,
    prereq,
    meta,
    setMeta,
    scriptMarkdown,
    setScriptMarkdown,
    scenes,
    characters,
    setCharacters,
    shots,
    setShots,
    styles,
    modelSelections,
    setModelSelection,
    imageDoneCount,
    clipDoneCount,
    generating,
    shotProgress,
    characterExtract,
    characterExtractActions,
    storyboardExtract,
    storyboardExtractActions,
    characterPortrait,
    characterPortraitActions,
    isScriptEditorOpen,
    notice,
    integrity,
    serverChanged,
    serverChangedSummary,
    adoptServerProduction,
    dismissServerChanged,
    rendered,
    generateShot,
    openScriptEditor,
    closeScriptEditor,
    saveScriptEditor,
    openModelAdapters,
    markRendered,
    goToFilm,
    dismissNotice,
    showNotice,
    cancelShotTask,
  } = controller;

  /* 本地剧本文件导入（#4827）：「导入剧本」按钮与拖拽投放区两个入口共用的
   * 漏斗，收在子 hook（§12.13 函数长度）。 */
  const { scriptPicker, scriptDropZone } = useScriptImport({ setScriptMarkdown, showNotice });

  /* 剧本预览的 HTML 按需渲染：`marked` + `dompurify` 只在这一屏真的显示剧本时
   * 才下载（规范 §12.19 —— 静态 import 会把两者拖进入口的静态图）。 */
  const scriptPreviewHtml = useMarkdownHtml(scriptMarkdown);

  /* 段级主操作：分镜拆完后直接进「镜头生图」。放在阶段头部右端，与阶段胶囊同排。 */
  const stageActions =
    tab === "storyboard" ? (
      <Button
        className="h-auto rounded-lg px-4 py-2"
        onClick={() => {
          setTab("shots");
        }}
        size="sm"
        type="button"
        variant="primary-solid"
      >
        下一阶段 →
      </Button>
    ) : undefined;

  return (
    <StageFrame
      actions={stageActions}
      description={stageDesc}
      hint={
        <>
          {notice !== null && notice !== "" && (
            <div className="border-destructive/30 bg-destructive/10 text-destructive mb-4 flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs">
              <Icon className="shrink-0" name="info" size={13} />
              <span className="flex-1">{notice}</span>
              <Button
                className="hover:bg-destructive/15"
                onClick={dismissNotice}
                size="xs"
                type="button"
                variant="ghost"
              >
                关闭
              </Button>
            </div>
          )}

          {/* 另一个检出保存过内容时常驻这一条（ISSUE #5251）：采纳是显式动作，
           * 不自动覆盖用户正在编辑的草稿；忽略只是收起提示，不写库。
           * 版式上收成一行状态条：差异明细默认折叠，避免一条提示吃掉半屏。 */}
          {serverChanged && (
            <div
              className="border-warning/30 bg-warning/10 text-warning-strong mb-3 rounded-xl border px-3 py-2 text-xs"
              data-component="server-changed-hint"
            >
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <Icon className="shrink-0" name="info" size={13} />
                <span className="min-w-0 flex-1">
                  另一个检出已更新了服务端内容，当前草稿可能基于旧版本。
                </span>
                <Button onClick={adoptServerProduction} size="xs" type="button" variant="outline">
                  采纳服务端内容
                </Button>
                <Button onClick={dismissServerChanged} size="xs" type="button" variant="ghost">
                  忽略
                </Button>
              </div>
              {/* 采纳前给出可读差异，避免盲选（ISSUE #5530）；只展示统计，不自动采纳。 */}
              {serverChangedSummary.length > 0 && (
                <Disclosure
                  className="text-warning-strong/90 text-2xs mt-1 ml-5"
                  marker="caret"
                  trigger={`差异明细（${serverChangedSummary.length} 项）`}
                >
                  <ul
                    className="mt-1 ml-4 flex list-disc flex-col gap-0.5"
                    data-component="server-changed-summary"
                  >
                    {serverChangedSummary.map((row) => (
                      <li key={row}>{row}</li>
                    ))}
                  </ul>
                </Disclosure>
              )}
            </div>
          )}

          {/* 草稿里有「读不懂但仍要留着」的元素时常驻这一条（台账 F13″）：
           *  它不进 `notice` 那条通道 —— 那条是「刚发生了什么事」（新提示整条替换旧提示、
           *  可关闭），而这是**数据的当前状态**，关掉就等于把脏数据藏回地毯下。 */}
          <DraftIntegrityHint issues={integrity} onGoTo={setTab} />
        </>
      }
      step={
        <span className="text-ink-muted bg-subtle text-2xs shrink-0 rounded-full px-3 py-1">
          阶段 {stageIndex} / {STAGE_DEFS.length}
        </span>
      }
      title={stageTitle}
    >
      {/* 六个 stage 与剧本编辑器的版面在 `WorkshopStageViews` 里，
          这里只把 controller 的成员原样递下去（§12.13 函数长度闸）。 */}
      <WorkshopStageViews
        activeProjectId={activeProjectId}
        cancelShotTask={cancelShotTask}
        characterExtract={characterExtract}
        characterExtractActions={characterExtractActions}
        characterPortrait={characterPortrait}
        characterPortraitActions={characterPortraitActions}
        characters={characters}
        clipDoneCount={clipDoneCount}
        closeScriptEditor={closeScriptEditor}
        episodeTargetDurationSec={episodeTargetDurationSec}
        generateShot={generateShot}
        generating={generating}
        goToFilm={goToFilm}
        imageDoneCount={imageDoneCount}
        isScriptEditorOpen={isScriptEditorOpen}
        markRendered={markRendered}
        meta={meta}
        modelSelections={modelSelections}
        openModelAdapters={openModelAdapters}
        openScriptEditor={openScriptEditor}
        prereq={prereq}
        rendered={rendered}
        saveScriptEditor={saveScriptEditor}
        scenes={scenes}
        scriptDropZone={scriptDropZone}
        scriptMarkdown={scriptMarkdown}
        scriptPicker={scriptPicker}
        scriptPreviewHtml={scriptPreviewHtml}
        setCharacters={setCharacters}
        setMeta={setMeta}
        setModelSelection={setModelSelection}
        setScriptMarkdown={setScriptMarkdown}
        setShots={setShots}
        setTab={setTab}
        shotProgress={shotProgress}
        shots={shots}
        showNotice={showNotice}
        storyboardExtract={storyboardExtract}
        storyboardExtractActions={storyboardExtractActions}
        styles={styles}
        tab={tab}
      />
    </StageFrame>
  );
};

/* 拆出去的两件原样再导出：`~/components/workshop/WorkshopStageBody` 的导入面零改动。 */
export type { WorkshopStageViewDeps } from "./workshop-stage-view-types";
export { WorkshopStageViews } from "./WorkshopStageViews";
