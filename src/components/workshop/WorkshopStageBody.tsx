"use client";

// 工坊中间列：按当前阶段分发内容。纯展示 + 事件上抛，数据来自 controller。
// 各 stage 的重型子组件按 stage 懒加载（热更新重编范围不再横跨整条工坊链路）。
// 代价：`import()` 在 dev server 重建后可能撞上「分块已被换掉」而 reject，
// 冒到路由级边界会让整屏一起崩（ISSUE #1900 同族），故每段套 `<StageBoundary>`
// 局部隔离 + 给「重新加载页面」出口。

import React from "react";
import { Button } from "~/components/ui/button";
import { FilePicker } from "~/components/ui/file-picker";
import { useScriptImport } from "~/components/workshop/hooks/use-script-import";
import { Skeleton } from "~/components/ui/skeleton";
import { Icon } from "~/components/ui/icon";
import { ErrorBoundary } from "~/components/ui/error-boundary";
import { useLazyChunkFallback } from "~/components/ui/use-lazy-chunk-fallback";
import type { WorkshopPipelineController } from "~/components/workshop/hooks/use-workshop-pipeline";
import { SCROLLBAR_VISIBLE_CLASSES } from "~/components/workshop/ScriptMarkdownEditor.parts";
import { ScriptReviewButton } from "~/components/workshop/ScriptReviewButton";
import { StageHint } from "~/components/workshop/StageHint";
import { DraftIntegrityHint } from "~/components/workshop/DraftIntegrityHint";
import { StageFrame } from "~/components/workshop/StageFrame";
import { STAGE_DEFS } from "~/components/workshop/stage-config";
import { useMarkdownHtml } from "~/components/workshop/hooks/use-markdown-html";

// ── 各 stage 组件按需懒加载（named-export → default 包装）──
const LazyCharacterDesigner = React.lazy(() =>
  import("~/components/workshop/CharacterDesigner").then((m) => ({
    default: m.CharacterDesigner,
  })),
);
const LazyScriptGenerator = React.lazy(() =>
  import("~/components/workshop/ScriptGenerator").then((m) => ({
    default: m.ScriptGenerator,
  })),
);
const LazyScriptMarkdownEditor = React.lazy(() =>
  import("~/components/workshop/ScriptMarkdownEditor").then((m) => ({
    default: m.ScriptMarkdownEditor,
  })),
);
const LazyStoryboardPlanner = React.lazy(() =>
  import("~/components/workshop/StoryboardPlanner").then((m) => ({
    default: m.StoryboardPlanner,
  })),
);
const LazyShotStudio = React.lazy(() =>
  import("~/components/workshop/ShotStudio").then((m) => ({
    default: m.ShotStudio,
  })),
);
const LazyVideoStudio = React.lazy(() =>
  import("~/components/workshop/VideoStudio").then((m) => ({
    default: m.VideoStudio,
  })),
);
const LazyFinalComposer = React.lazy(() =>
  import("~/components/workshop/FinalComposer").then((m) => ({
    default: m.FinalComposer,
  })),
);

/** 懒加载占位：保留版面高度，避免 stage 切换瞬间塌陷。 */
function StageFallback() {
  return <Skeleton className="border-border bg-surface min-h-65 rounded-2xl border p-5" />;
}

/**
 * 一段 stage 的懒加载外壳：局部边界 + 「分块没加载上」的用户出口。
 * 边界必须落在**每一段各自**身上：套在外面时任何一段的 `import()` 失败都会把
 * 另外五段连同标题与轨道一起打成错误页。`label` 是用户能认出的段名。
 */
function StageBoundary({ label, children }: { children: React.ReactNode; label: string }) {
  const fallback = useLazyChunkFallback(label);
  return (
    <ErrorBoundary fallback={fallback}>
      <React.Suspense fallback={<StageFallback />}>{children}</React.Suspense>
    </ErrorBoundary>
  );
}

type WorkshopStageBodyProps = {
  controller: WorkshopPipelineController;
};

/** 前置阶段未就绪的提示：五个 stage 入口共用同一块，收在这里（§12.13 函数长度闸）。 */
function StagePrereqHint({
  prereq,
  setTab,
}: {
  prereq: WorkshopPipelineController["prereq"];
  setTab: WorkshopPipelineController["setTab"];
}) {
  if (!prereq) {
    return null;
  }
  return (
    <StageHint
      onGo={() => {
        setTab(prereq.go);
      }}
      text={prereq.text}
    />
  );
}

/**
 * 剧本阶段那一段：草稿有内容就展示、没有就给「新建 / 导入」入口（含拖拽投放区）。
 * 切出来的是**版面**这一层，数据与动作全由宿主的 controller 透传（§12.13 函数长度闸）。
 */
function ScriptStage({
  meta,
  setMeta,
  scriptMarkdown,
  setScriptMarkdown,
  scenes,
  scriptPreviewHtml,
  scriptPicker,
  scriptDropZone,
  openScriptEditor,
}: Pick<
  WorkshopStageViewProps,
  | "meta"
  | "setMeta"
  | "scriptMarkdown"
  | "setScriptMarkdown"
  | "scenes"
  | "scriptPreviewHtml"
  | "scriptPicker"
  | "scriptDropZone"
  | "openScriptEditor"
>) {
  return (
    <>
      <div
        className={[
          scriptDropZone.active ? "outline-info/60 outline-2 -outline-offset-2" : "",
        ].join(" ")}
        onDragEnter={scriptDropZone.onDragEnter}
        onDragLeave={scriptDropZone.onDragLeave}
        onDragOver={scriptDropZone.onDragOver}
        onDrop={scriptDropZone.onDrop}
      >
        {/* 拖拽进行中的提示条（#4827）：随文档流插在内容上方 —— 沿工作流库列表
         * 投放区的既有形状（outline 高亮 + 提示条），不造绝对定位覆盖层：
         * 那是 overlay-z 刻度（§16.2.5）与空态卡判据（P75）都要管的形状，
         * 投放区也用不着（drop 直接落在本页内容上）。 */}
        {scriptDropZone.active && (
          <p className="border-info/30 bg-info/10 text-info-strong mb-4 rounded-xl border px-3 py-1.5 text-center text-xs">
            松开导入剧本（.md / .txt）
          </p>
        )}
        {/* 品牌渐变每屏只一处：下面「编辑剧本 / 新建剧本」两颗处在互斥分支上，同时只会渲染一个 —— 这个互斥是载荷性的，别在同一段再加第二颗。 */}
        {scriptMarkdown.trim() ? (
          /* ── 已有剧本内容：直接展示 ── */
          <section className="border-border bg-surface rounded-2xl border p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-ink u-title">剧本内容</h3>
              <div className="flex items-center gap-2">
                {scenes.length > 0 && (
                  <span className="text-muted-foreground bg-subtle text-2xs rounded-lg px-3 py-1">
                    场景 {scenes.length}
                  </span>
                )}
                {/* 剧本评审闭环入口（FR-QA-07 ④ · #2478）：改写成功把新剧本喂回编辑器。 */}
                <ScriptReviewButton onScriptRevised={setScriptMarkdown} />
                <Button
                  className="px-4"
                  onClick={openScriptEditor}
                  type="button"
                  variant="primary-solid"
                >
                  编辑剧本
                </Button>
              </div>
            </div>
            <div
              className={`${SCROLLBAR_VISIBLE_CLASSES} bg-bg text-ink-subtle max-h-120 rounded-xl p-4 text-sm leading-7`}
              dangerouslySetInnerHTML={{
                __html: scriptPreviewHtml,
              }}
            />
          </section>
        ) : (
          <>
            {/* ── 暂无剧本：提供新建/导入入口 ── */}
            <section className="border-border bg-surface rounded-2xl border p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-ink u-title">新建剧本</h3>
                  <p className="text-muted-foreground mt-1 text-[11.5px]">
                    可直接编写 markdown 剧本，或导入本地 .md / .txt 文件（也可直接把文件拖到本页）。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    className="bg-subtle text-ink hover:bg-surface-2 px-4"
                    onClick={scriptPicker.open}
                    type="button"
                    variant="ghost"
                  >
                    导入剧本
                  </Button>
                  <Button
                    className="px-4"
                    onClick={openScriptEditor}
                    type="button"
                    variant="primary-solid"
                  >
                    新建剧本
                  </Button>
                  <FilePicker {...scriptPicker.inputProps} />
                </div>
              </div>
            </section>

            {/* ── 剧本工具（智能辅助）── */}
            <section className="border-border bg-surface mt-5 rounded-2xl border p-5">
              <h3 className="text-ink u-title mb-3">剧本工具</h3>
              <StageBoundary label="剧本工具">
                <LazyScriptGenerator
                  meta={meta}
                  onMetaChange={setMeta}
                  onScriptChange={setScriptMarkdown}
                />
              </StageBoundary>
            </section>
          </>
        )}
      </div>
    </>
  );
}

/**
 * 六个 stage 与剧本编辑器各一段 JSX：从 `WorkshopStageBody` 切出来的是**版面**这一层
 * （§12.13 函数长度闸 —— 切完之后宿主只剩取值、提示条与分派）。
 * 参数是解构后的 controller 成员，宿主原样透传：这里一次也不取数据、不判 IO。
 */
type WorkshopStageViewProps = {
  activeProjectId: WorkshopPipelineController["activeProjectId"];
  cancelShotTask: WorkshopPipelineController["cancelShotTask"];
  characterExtract: WorkshopPipelineController["characterExtract"];
  characterExtractActions: WorkshopPipelineController["characterExtractActions"];
  characterPortrait: WorkshopPipelineController["characterPortrait"];
  characterPortraitActions: WorkshopPipelineController["characterPortraitActions"];
  characters: WorkshopPipelineController["characters"];
  clipDoneCount: WorkshopPipelineController["clipDoneCount"];
  closeScriptEditor: WorkshopPipelineController["closeScriptEditor"];
  generateShot: WorkshopPipelineController["generateShot"];
  generating: WorkshopPipelineController["generating"];
  goToFilm: WorkshopPipelineController["goToFilm"];
  imageDoneCount: WorkshopPipelineController["imageDoneCount"];
  isScriptEditorOpen: boolean;
  markRendered: WorkshopPipelineController["markRendered"];
  meta: WorkshopPipelineController["meta"];
  modelSelections: WorkshopPipelineController["modelSelections"];
  openModelAdapters: WorkshopPipelineController["openModelAdapters"];
  openScriptEditor: WorkshopPipelineController["openScriptEditor"];
  prereq: WorkshopPipelineController["prereq"];
  rendered: WorkshopPipelineController["rendered"];
  saveScriptEditor: WorkshopPipelineController["saveScriptEditor"];
  scenes: WorkshopPipelineController["scenes"];
  scriptDropZone: ReturnType<typeof useScriptImport>["scriptDropZone"];
  scriptMarkdown: WorkshopPipelineController["scriptMarkdown"];
  scriptPicker: ReturnType<typeof useScriptImport>["scriptPicker"];
  scriptPreviewHtml: string;
  setCharacters: WorkshopPipelineController["setCharacters"];
  setMeta: WorkshopPipelineController["setMeta"];
  setModelSelection: WorkshopPipelineController["setModelSelection"];
  setScriptMarkdown: WorkshopPipelineController["setScriptMarkdown"];
  setShots: WorkshopPipelineController["setShots"];
  setTab: WorkshopPipelineController["setTab"];
  shotProgress: WorkshopPipelineController["shotProgress"];
  shots: WorkshopPipelineController["shots"];
  showNotice: WorkshopPipelineController["showNotice"];
  storyboardExtract: WorkshopPipelineController["storyboardExtract"];
  storyboardExtractActions: WorkshopPipelineController["storyboardExtractActions"];
  styles: WorkshopPipelineController["styles"];
  tab: WorkshopPipelineController["tab"];
};

const STAGE_VIEW_KEYS = [
  "activeProjectId",
  "cancelShotTask",
  "characterExtract",
  "characterExtractActions",
  "characterPortrait",
  "characterPortraitActions",
  "characters",
  "clipDoneCount",
  "closeScriptEditor",
  "generateShot",
  "generating",
  "goToFilm",
  "imageDoneCount",
  "isScriptEditorOpen",
  "markRendered",
  "meta",
  "modelSelections",
  "openModelAdapters",
  "openScriptEditor",
  "prereq",
  "rendered",
  "saveScriptEditor",
  "scenes",
  "scriptDropZone",
  "scriptMarkdown",
  "scriptPicker",
  "setCharacters",
  "setMeta",
  "setModelSelection",
  "setScriptMarkdown",
  "setShots",
  "setTab",
  "scriptPreviewHtml",
  "shotProgress",
  "shots",
  "showNotice",
  "storyboardExtract",
  "storyboardExtractActions",
  "styles",
  "tab",
] as const satisfies ReadonlyArray<keyof WorkshopStageViewProps>;

/** 宿主那一侧的解构清单（判据「宿主不再逐字段解构」的锚点）。 */
export type WorkshopStageViewDeps = Pick<WorkshopStageViewProps, (typeof STAGE_VIEW_KEYS)[number]>;

/**
 * 六个 stage 与剧本编辑器的 JSX 宿主。**纯版面**：controller 成员原样往下传，
 * 自己不取值、不判 IO（视图层零取数，规范 §17）。
 */
export function WorkshopStageViews(props: WorkshopStageViewDeps) {
  const {
    activeProjectId,
    cancelShotTask,
    characterExtract,
    characterExtractActions,
    characterPortrait,
    characterPortraitActions,
    characters,
    clipDoneCount,
    closeScriptEditor,
    generateShot,
    generating,
    goToFilm,
    imageDoneCount,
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
    <>
      {tab === "script" && (
        <ScriptStage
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
      )}

      {/* ── Tab: Character ── */}
      {tab === "character" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          <section className="border-border bg-surface mt-4 rounded-2xl border p-5">
            <h3 className="text-ink u-title mb-3">角色工具</h3>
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
                scriptMarkdown={scriptMarkdown}
                styles={styles}
              />
            </StageBoundary>
          </section>
        </>
      )}

      {/* ── Tab: Storyboard ── */}
      {tab === "storyboard" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          <div className="mt-4 flex justify-end">
            <Button
              className="text-ink bg-subtle hover:bg-surface-2 h-auto rounded-xl px-6 py-3 text-sm font-semibold"
              onClick={() => {
                setTab("shots");
              }}
              type="button"
              variant="ghost"
            >
              下一阶段 →
            </Button>
          </div>

          <section className="border-border bg-surface mt-5 rounded-2xl border p-5">
            <h3 className="text-ink u-title mb-3">分镜工具</h3>
            <StageBoundary label="分镜工具">
              <LazyStoryboardPlanner
                characters={characters}
                extract={{
                  session: storyboardExtract,
                  actions: storyboardExtractActions,
                }}
                generating={generating}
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
          </section>
        </>
      )}

      {/* ── Tab: Shot images (镜头生图) ── */}
      {tab === "shots" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          <section className="border-border bg-surface mt-4 rounded-2xl border p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-ink u-title">生图工具</h3>
              <span className="text-muted-foreground bg-subtle text-2xs rounded-lg px-3 py-1">
                图 {imageDoneCount}/{shots.length}
              </span>
            </div>
            <StageBoundary label="生图工具">
              <LazyShotStudio
                characters={characters}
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
                onShotsChange={setShots}
                projectId={activeProjectId}
                scenes={scenes}
                shots={shots}
                styles={styles}
              />
            </StageBoundary>
          </section>
        </>
      )}

      {/* ── Tab: Video generation (视频生成) ── */}
      {tab === "video" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          <section className="border-border bg-surface mt-4 rounded-2xl border p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-ink u-title">视频工具</h3>
              <span className="text-muted-foreground bg-subtle text-2xs rounded-lg px-3 py-1">
                片段 {clipDoneCount}/{shots.length}
              </span>
            </div>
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
            </StageBoundary>
          </section>
        </>
      )}

      {/* ── Tab: Final composition (成片合成) ── */}
      {tab === "render" && (
        <>
          <StagePrereqHint prereq={prereq} setTab={setTab} />
          <section className="border-border bg-surface mt-4 rounded-2xl border p-5">
            <StageBoundary label="成片合成">
              <LazyFinalComposer
                onComposeFilm={goToFilm}
                onRendered={markRendered}
                onShotsChange={setShots}
                rendered={rendered}
                shots={shots}
                title={meta.title || "未命名项目"}
              />
            </StageBoundary>
          </section>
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
    </>
  );
}

export function WorkshopStageBody({ controller }: WorkshopStageBodyProps) {
  const {
    /* 任务归属：这一屏的生成要落到哪个项目（镜头号在每条生成路径上现取） */
    activeProjectId,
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

  return (
    <StageFrame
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
           * 不自动覆盖用户正在编辑的草稿；忽略只是收起提示，不写库。 */}
          {serverChanged && (
            <div
              className="border-warning/30 bg-warning/10 text-warning-strong mb-4 flex flex-col gap-2 rounded-xl border px-4 py-2.5 text-xs"
              data-component="server-changed-hint"
            >
              <div className="flex flex-1 items-center gap-2">
                <Icon className="shrink-0" name="info" size={13} />
                <span className="flex-1">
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
                <ul
                  className="mt-1.5 ml-5 flex list-disc flex-col gap-0.5"
                  data-component="server-changed-summary"
                >
                  {serverChangedSummary.map((row) => (
                    <li key={row}>{row}</li>
                  ))}
                </ul>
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
        <span className="text-muted-foreground bg-subtle text-2xs shrink-0 rounded-full px-3 py-1">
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
}
