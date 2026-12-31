"use client";

// 工坊六段的**视图宿主**（#6444 从 `WorkshopStageBody.tsx` 拆出）：六段互斥分支与
// 全屏剧本编辑器的 JSX。纯版面 —— controller 成员原样往下传，自己不取值、不判 IO。

import { StageShell } from "~/components/workshop/StageShell";
import { ConsistencyCheckSection } from "./ConsistencyCheckSection";
import { ScriptStage } from "./ScriptStage";
import {
  StageBoundary,
  StagePrereqHint,
  LazyCharacterDesigner,
  LazyFinalComposer,
  LazyScriptMarkdownEditor,
  LazyShotStudio,
  LazyStoryboardPlanner,
  LazyVideoStudio,
} from "./WorkshopStageChrome";
import type { WorkshopStageViewDeps } from "./workshop-stage-view-types";

/** 角色工具段：纯版面，成员原样取自 stage props。 */
const CharacterStageView = (props: WorkshopStageViewDeps) => {
  const {
    characterExtract,
    characterExtractActions,
    characterPortrait,
    characterPortraitActions,
    characters,
    meta,
    modelSelections,
    openModelAdapters,
    prereq,
    scriptMarkdown,
    setCharacters,
    setModelSelection,
    setTab,
    styles,
  } = props;
  return (
    <>
      <StagePrereqHint prereq={prereq} setTab={setTab} />
      {/* 不再套「角色工具」外层卡片：角色卡自己就是主从双栏，外层再包一层
          只会形成双边框、并把标题层级压成「工具 → 设计」两级。容器形态由
          `StageShell` 一处承重，标题由段内组件自带。 */}
      <StageShell>
        <StageBoundary label="角色工具">
          <LazyCharacterDesigner
            characters={characters}
            extract={{
              session: characterExtract,
              actions: characterExtractActions,
            }}
            onCharactersChange={setCharacters}
            portrait={{
              session: characterPortrait,
              actions: characterPortraitActions,
              modelSelection: modelSelections.portrait ?? { mode: "", model: "" },
              onModelSelectionChange: (next) => {
                setModelSelection("portrait", next);
              },
              onOpenModelAdapters: openModelAdapters,
            }}
            projectType={meta.type}
            scriptMarkdown={scriptMarkdown}
            styles={styles}
            visualBible={meta.visualBible}
          />
        </StageBoundary>
      </StageShell>
    </>
  );
};

/** 视频生成段：纯版面，成员原样取自 stage props。 */
const VideoStageView = (props: WorkshopStageViewDeps) => {
  const {
    activeProjectId,
    cancelShotTask,
    modelSelections,
    openModelAdapters,
    prereq,
    setModelSelection,
    setShots,
    setTab,
    shots,
    showNotice,
  } = props;
  return (
    <>
      <StagePrereqHint prereq={prereq} setTab={setTab} />
      {/* 此前这里是自包一张卡 + 自写标题；生图 stage 立下的「外层不再包卡」
          现在由 `StageShell` 承重，标题走壳的标题位 ——
          VideoStudio 自己没有段级标题，这一格由壳给。 */}
      <StageShell title="视频工具">
        <StageBoundary label="视频工具">
          <LazyVideoStudio
            modelSelection={modelSelections.video ?? { mode: "", model: "" }}
            onCancelShot={(shot) => {
              void cancelShotTask(shot, "video");
            }}
            onModelSelectionChange={(next) => {
              setModelSelection("video", next);
            }}
            onNextStage={() => {
              setTab("render");
            }}
            onNotice={showNotice}
            onOpenModelAdapters={openModelAdapters}
            onPrevStage={() => {
              setTab("shots");
            }}
            onShotsChange={setShots}
            projectId={activeProjectId}
            shots={shots}
          />
          <ConsistencyCheckSection projectId={activeProjectId} />
        </StageBoundary>
      </StageShell>
    </>
  );
};

/**
 * 六个 stage 与剧本编辑器的 JSX 宿主。**纯版面**：controller 成员原样往下传，
 * 自己不取值、不判 IO（视图层零取数，规范 §17）。
 */
export const WorkshopStageViews = (props: WorkshopStageViewDeps) => {
  const {
    activeProjectId,
    cancelShotTask,
    characters,
    episodeTargetDurationSec,
    closeScriptEditor,
    generateShot,
    generating,
    goToFilm,
    isScriptEditorOpen,
    markRendered,
    meta,
    modelSelections,
    openModelAdapters,
    openScriptEditor,
    prereq,
    rendered,
    saveScriptEditor,
    scenes,
    scriptDropZone,
    scriptMarkdown,
    scriptPicker,
    scriptPreviewHtml,
    setCharacters,
    setMeta,
    setModelSelection,
    setScriptMarkdown,
    setShots,
    setTab,
    shotProgress,
    shots,
    showNotice,
    storyboardExtract,
    storyboardExtractActions,
    styles,
    tab,
  } = props;
  return (
    /* 段容器也吃满：`StageFrame` 之下到各段之间若退成内容高度，
       段内「贴到窗口底部」的区块就只剩内容高度可用（ISSUE #6218）。 */
    <div className="flex min-h-0 flex-1 flex-col">
      {tab === "script" && (
        <StageShell>
          <ScriptStage
            characters={characters}
            meta={meta}
            openScriptEditor={openScriptEditor}
            scenes={scenes}
            scriptDropZone={scriptDropZone}
            scriptMarkdown={scriptMarkdown}
            scriptPicker={scriptPicker}
            scriptPreviewHtml={scriptPreviewHtml}
            setMeta={setMeta}
            setScriptMarkdown={setScriptMarkdown}
          />
        </StageShell>
      )}
      {/* ── Tab: Character ── */}
      {tab === "character" && <CharacterStageView {...props} />}

      {/* ── Tab: Storyboard ── */}
      {tab === "storyboard" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          {/* 分镜自己就是主从双栏；「下一阶段」收进阶段头部，不再悬浮在卡片之间。 */}
          <StageShell>
            <StageBoundary label="分镜工具">
              <LazyStoryboardPlanner
                characters={characters}
                extract={{
                  session: storyboardExtract,
                  actions: storyboardExtractActions,
                }}
                generating={generating}
                meta={meta}
                onCharactersChange={setCharacters}
                onGenerate={generateShot}
                onShotsChange={setShots}
                progressByShot={shotProgress}
                scenes={scenes}
                scriptMarkdown={scriptMarkdown}
                shots={shots}
                styles={styles}
              />
            </StageBoundary>
          </StageShell>
        </>
      )}

      {/* ── Tab: Shot images (镜头生图) ── */}
      {tab === "shots" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          {/* 生图阶段自带「工具栏 + 镜头板 + 检查器」；外层不再包卡、不再写第二份计数
              （统计在工具栏里与主操作同区）。 */}
          <StageShell>
            <StageBoundary label="生图工具">
              <LazyShotStudio
                characters={characters}
                episodeTargetDurationSec={episodeTargetDurationSec}
                meta={meta}
                modelSelection={modelSelections.shot ?? { mode: "", model: "" }}
                onCancelShot={(shot) => {
                  void cancelShotTask(shot, "image");
                }}
                onModelSelectionChange={(next) => {
                  setModelSelection("shot", next);
                }}
                onNextStage={() => {
                  setTab("video");
                }}
                onNotice={showNotice}
                onOpenModelAdapters={openModelAdapters}
                onPrevStage={() => {
                  setTab("storyboard");
                }}
                onShotsChange={setShots}
                projectId={activeProjectId}
                scenes={scenes}
                shots={shots}
                styles={styles}
              />
            </StageBoundary>
          </StageShell>
        </>
      )}

      {/* ── Tab: Video generation (视频生成) ── */}
      {tab === "video" && <VideoStageView {...props} />}

      {/* ── Tab: Final composition (成片合成) ── */}
      {tab === "render" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          {/* 成片此前有卡无题（靠「忘了写」与视频对齐）；现在同样走壳、不包卡，
              标题补进壳的标题位 —— FinalComposer 没有段级标题，这一格由壳给。 */}
          <StageShell title="成片合成">
            <StageBoundary label="成片合成">
              <LazyFinalComposer
                onComposeFilm={goToFilm}
                onGoStoryboard={() => {
                  setTab("storyboard");
                }}
                onGoVideo={() => {
                  setTab("video");
                }}
                onRendered={markRendered}
                onShotsChange={setShots}
                rendered={rendered}
                shots={shots}
                title={meta.title || "未命名项目"}
              />
            </StageBoundary>
          </StageShell>
        </>
      )}

      {/* 全屏 markdown 剧本编辑器 */}
      {isScriptEditorOpen && (
        <StageBoundary label="剧本编辑器">
          <LazyScriptMarkdownEditor
            onCancel={closeScriptEditor}
            onChange={setScriptMarkdown}
            onSave={saveScriptEditor}
            title={meta.title || "编辑剧本"}
            value={scriptMarkdown}
          />
        </StageBoundary>
      )}
    </div>
  );
};
