"use client";

// 判据提示分区内容体（ISSUE #5332）：把语速 / 景别 / 轴线 / 角色可达 / 连续性等
// 既有只读判据的结果聚到镜头检查器里。全部复用纯函数，不重造第二套判据、不发请求。

import { Alert } from "~/components/ui/alert";
import { continuityIssues } from "~/lib/workshop/segments";
import {
  characterIdsOf,
  checkStoryboardQuality,
  storyboardDurationReadout,
  type ShotQualityInput,
} from "~/lib/workshop/storyboard-quality";
import type { Shot } from "~/lib/workshop/types";
import { shotNumber } from "~/lib/workshop/shot-label";

export type ShotJudgementSectionProps = {
  /** 全片镜头（相邻判据与整表级判据的输入）。 */
  allShots: ReadonlyArray<Shot>;
  /** 项目角色卡（提取已知角色 id）。 */
  characters: unknown;
  /** 项目场景（连续性核对）。 */
  scenes: unknown;
  /** 当前镜（只显示与它相关的问题）。 */
  shot: Shot;
  /** 当前项目归属集的目标时长（秒）；设置后显示总时长与目标时长偏差。 */
  targetDurationSec?: number | null;
};

/** Shot → 分镜质量判据的形状（缺字段当空，由纯函数自行跳过）。 */
function qualityInputOf(shot: Shot): ShotQualityInput {
  return {
    axisSide: shot.axisSide,
    characterIds: shot.characterIds,
    description: shot.description,
    dialogue: shot.dialogue,
    duration: shot.duration,
    id: shot.id,
    index: shot.index,
    prompt: shot.prompt,
    sceneId: shot.sceneId,
    screenDirection: shot.screenDirection,
    shotType: shot.shotType,
  };
}

export const ShotJudgementSection = ({
  allShots,
  characters,
  scenes,
  shot,
  targetDurationSec = null,
}: ShotJudgementSectionProps) => {
  const shotInputs = allShots.map(qualityInputOf);
  const quality = checkStoryboardQuality({
    characterIds: characterIdsOf(characters),
    ...(Array.isArray(scenes) ? { sceneIds: characterIdsOf(scenes) } : {}),
    shots: shotInputs,
    targetDurationSec,
  });
  const durationReadout = storyboardDurationReadout(shotInputs, targetDurationSec);
  const continuity = continuityIssues({
    characters,
    scenes,
    shots: allShots.map((item) => ({
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      characterIds: item.characterIds ?? [],
      ...(item.dialogue === undefined ? {} : { dialogue: item.dialogue }),
      ...(item.duration === undefined ? {} : { duration: item.duration }),
      sceneId: item.sceneId,
    })),
  });

  /* checkStoryboardQuality 的 index 是 1 起镜号；0 是整表级，两者都与该镜相关。 */
  const currentNo = shotNumber(shot.index);
  const mine = quality.filter((issue) => issue.index === 0 || issue.index === currentNo);
  if (mine.length === 0 && continuity.length === 0 && durationReadout === null) {
    return <p className="text-ink-muted text-2xs">当前镜未发现判据问题。</p>;
  }

  return (
    <div className="flex flex-col gap-1.5">
      {durationReadout === null ? null : (
        <Alert className="text-2xs block rounded-md px-2 py-1" variant="info">
          {durationReadout.message}
        </Alert>
      )}
      {mine.map((issue, index) => (
        <Alert
          className="text-2xs block rounded-md px-2 py-1"
          key={`quality-${issue.index}-${index}`}
          variant={issue.index === 0 ? "info" : "warning"}
        >
          {issue.message}
        </Alert>
      ))}
      {continuity.map((message, index) => (
        <Alert
          className="text-2xs block rounded-md px-2 py-1"
          key={`cont-${index}`}
          variant="warning"
        >
          {message}
        </Alert>
      ))}
    </div>
  );
};
