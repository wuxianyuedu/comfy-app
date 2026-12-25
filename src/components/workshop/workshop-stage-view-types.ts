/**
 * 工坊中间列的**视图契约**（#6444 从 `WorkshopStageBody.tsx` 拆出）。
 *
 * 六段视图与剧本段都按 `WorkshopPipelineController` 的成员取入参，两边共用同一份
 * `WorkshopStageViewProps` —— 它住在这里而不是 `WorkshopStageViews` 里，是因为
 * 剧本段也要读它：放进视图件会成环（视图渲染剧本段）。
 */
import type { useScriptImport } from "~/components/workshop/hooks/use-script-import";
import type { WorkshopPipelineController } from "~/components/workshop/hooks/use-workshop-pipeline";

/**
 * 六个 stage 与剧本编辑器各一段 JSX：从 `WorkshopStageBody` 切出来的是**版面**这一层
 * （§12.13 函数长度闸 —— 切完之后宿主只剩取值、提示条与分派）。
 * 参数是解构后的 controller 成员，宿主原样透传：这里一次也不取数据、不判 IO。
 */
export type WorkshopStageViewProps = {
  activeProjectId: WorkshopPipelineController["activeProjectId"];
  cancelShotTask: WorkshopPipelineController["cancelShotTask"];
  characterExtract: WorkshopPipelineController["characterExtract"];
  characterExtractActions: WorkshopPipelineController["characterExtractActions"];
  characterPortrait: WorkshopPipelineController["characterPortrait"];
  characterPortraitActions: WorkshopPipelineController["characterPortraitActions"];
  characters: WorkshopPipelineController["characters"];
  clipDoneCount: WorkshopPipelineController["clipDoneCount"];
  closeScriptEditor: WorkshopPipelineController["closeScriptEditor"];
  /** 当前项目归属集的目标时长（秒）；镜头检查器据此显示总时长偏差。 */
  episodeTargetDurationSec: WorkshopPipelineController["episodeTargetDurationSec"];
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
  "episodeTargetDurationSec",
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
