"use client";

/* 镜头属性检查器拆出的纯展示分区：画面与提示词、生成操作条。
 * 状态与上传 hook 仍由 ShotInspector 持有，这里只接收值与回调。 */
import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { ProgressBar } from "~/components/ui/progress-bar";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";
import { TruncatedText } from "~/components/ui/truncated-text";
import type { Shot } from "~/lib/workshop/types";

type ShotInspectorPromptSectionProps = {
  busyCount: number;
  error: string | undefined;
  onPromptChange: (id: string, prompt: string) => void;
  progress: number;
  shot: Shot;
};

/** 「画面与提示词」分区：进度、画面缩略图、提示词编辑与失败提示。 */
export const ShotInspectorPromptSection = ({
  busyCount,
  error,
  onPromptChange,
  progress,
  shot,
}: ShotInspectorPromptSectionProps) => (
  <Disclosure
    className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
    defaultOpen
    marker="chevron"
    panelClassName="border-border/60 border-t px-3 py-2.5"
    trigger="画面与提示词"
  >
    {shot.status === "running" && (
      <ProgressBar
        className="mb-2"
        minVisible={4}
        showValue={false}
        trackClassName="bg-elevated h-1"
        value={progress}
      />
    )}
    <p className="text-ink-muted text-2xs mb-1.5">
      {busyCount > 0 && shot.status === "running"
        ? progress > 0
          ? `生成中 ${Math.round(progress)}%`
          : "排队中…"
        : typeof shot.duration === "number"
          ? `时长 ${shot.duration}s`
          : "时长未定"}
    </p>
    {/* 画面在前、提示词在后：这一段里「现在长什么样」比「改了哪几个字」更该先看到。 */}
    {shot.imageUrl !== undefined && shot.imageUrl !== "" ? (
      <MediaThumbnail
        alt={shot.sceneHeading}
        className="border-border bg-bg mb-2 max-h-56 w-full rounded-lg border object-contain"
        src={shot.imageUrl}
      />
    ) : (
      <div className="border-border bg-bg text-ink-fainter text-2xs mb-2 grid aspect-video w-full place-items-center rounded-lg border border-dashed">
        {shot.status === "running" ? "生成中…" : "尚未生成画面"}
      </div>
    )}
    <Textarea
      className="field-sizing-normal border-border bg-bg text-ink placeholder:text-ink-muted focus-visible:border-primary max-h-56 min-h-0 overflow-y-auto rounded-md px-2 py-1.5 text-xs"
      onChange={(event) => {
        onPromptChange(shot.id, event.target.value);
      }}
      placeholder="生图提示词（自动预填自分镜与角色卡，可手动修改）"
      rows={4}
      value={shot.prompt}
    />
    {error !== undefined && error !== "" && (
      <Alert
        className="text-2xs mt-1 block rounded-md border-transparent px-2 py-1"
        variant="danger"
      >
        {error}
      </Alert>
    )}
  </Disclosure>
);

type ShotInspectorGenerateSectionProps = {
  gachaBusy: boolean;
  gachaCount: number;
  isLocal: boolean;
  modelReady: boolean;
  onCancel: (shot: Shot) => void;
  onGacha: (shot: Shot, count: number) => void;
  onGachaCountChange: (count: number) => void;
  onGenerate: (shot: Shot) => void;
  shot: Shot;
};

/** 「生成」分区：单镜生成 / 抽卡优选 / 取消，以及当前任务号。 */
function shotHasImage(shot: Shot): boolean {
  return shot.imageUrl !== undefined && shot.imageUrl !== "";
}

function shotHasTaskId(shot: Shot): shot is Shot & { taskId: string } {
  return shot.taskId !== undefined && shot.taskId !== "";
}

function shotGenerateDisabled(shot: Shot, modelReady: boolean): boolean {
  return shot.status === "running" || !shot.prompt || !modelReady;
}

function shotGenerateLabel(shot: Shot): string {
  if (shot.status === "running") {
    return "生成中…";
  }
  return shotHasImage(shot) ? "重新生成" : "生成此镜头";
}

function shotGachaDisabled(gachaBusy: boolean, shot: Shot): boolean {
  return gachaBusy || shot.status === "running";
}

function shotGachaUnavailable(gachaBusy: boolean, shot: Shot, modelReady: boolean): boolean {
  return gachaBusy || shot.status === "running" || !shot.prompt || !modelReady;
}

export const ShotInspectorGenerateSection = ({
  gachaBusy,
  gachaCount,
  isLocal,
  modelReady,
  onCancel,
  onGacha,
  onGachaCountChange,
  onGenerate,
  shot,
}: ShotInspectorGenerateSectionProps) => (
  <Disclosure
    className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
    defaultOpen
    marker="chevron"
    panelClassName="border-border/60 border-t px-3 py-2.5"
    trigger="生成"
  >
    <div className="flex flex-wrap items-center gap-2">
      <Button
        className="h-auto rounded-lg px-4 py-1.5"
        disabled={shotGenerateDisabled(shot, modelReady)}
        onClick={() => {
          onGenerate(shot);
        }}
        size="xs"
        variant="outline"
      >
        {shotGenerateLabel(shot)}
      </Button>
      <span className="text-ink-muted text-2xs">先用这一镜试参数，确认后回上方批量出图。</span>
      {isLocal && (
        <>
          <div aria-label="抽卡张数" className="flex items-center gap-1" role="radiogroup">
            {[2, 3, 4].map((n) => (
              <SelectChip
                className="text-2xs"
                disabled={shotGachaDisabled(gachaBusy, shot)}
                key={n}
                onClick={() => {
                  onGachaCountChange(n);
                }}
                selected={gachaCount === n}
                shape="segment"
              >
                ×{n}
              </SelectChip>
            ))}
          </div>
          <Button
            className="h-auto rounded-lg px-3 py-1.5"
            disabled={shotGachaUnavailable(gachaBusy, shot, modelReady)}
            onClick={() => {
              onGacha(shot, gachaCount);
            }}
            size="xs"
            variant="secondary"
          >
            {gachaBusy ? "优选中…" : "抽卡优选"}
          </Button>
        </>
      )}
      {shot.status === "running" && shotHasTaskId(shot) && (
        <Button
          className="text-ink-muted hover:text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
          onClick={() => {
            onCancel(shot);
          }}
          size="xs"
          variant="secondary"
        >
          取消
        </Button>
      )}
    </div>
    {shotHasTaskId(shot) && (
      <div className="mt-1.5 flex min-w-0 items-baseline gap-1">
        <span className="text-faint text-3xs shrink-0">任务</span>
        <TruncatedText className="text-faint text-3xs min-w-0 truncate">
          {shot.taskId}
        </TruncatedText>
      </div>
    )}
  </Disclosure>
);
