"use client";

import { Button } from "~/components/ui/button";
import { useToast } from "~/components/studio/panels/ToastProvider";
import type { SeriesOrganizerController } from "./hooks/use-series-organizer";
import { SeriesQueryError } from "./SeriesQueryError";

/** 系列角色库与当前项目的双向同步入口：按项目实际归属系列决定是否开放操作。 */
export const SeriesProductionSync = ({
  c,
  projectId,
  seriesTitle,
}: {
  c: SeriesOrganizerController;
  projectId: string;
  seriesTitle: string;
}) => {
  const toast = useToast();
  const currentEp = c.currentEp;
  const epLabel =
    currentEp === null || currentEp === undefined
      ? ""
      : `第 ${currentEp.episodeNumber} 集${currentEp.title ? `「${currentEp.title}」` : ""}`;

  if (c.queryStates.currentEp.loading && currentEp === undefined) {
    return <span className="text-ink-faint text-xs">正在读取项目归属…</span>;
  }
  if (c.queryStates.currentEp.error) {
    return <SeriesQueryError state={c.queryStates.currentEp} />;
  }
  if (currentEp === null || currentEp === undefined) {
    return (
      <>
        <div className="flex items-center gap-2">
          <Button className="h-8" disabled variant="outline">
            从项目提升角色
          </Button>
          <Button className="h-8" disabled variant="outline">
            注入角色到项目
          </Button>
        </div>
        <span className="text-ink-faint text-xs">
          当前项目尚未归入任何集，请先在集列表把当前项目归入此集。
        </span>
      </>
    );
  }
  if (currentEp.seriesId !== c.seriesId) {
    return (
      <span className="text-ink-faint text-xs">
        当前项目归属其他系列，无法在当前系列角色库同步。
      </span>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Button
        className="h-8"
        onClick={() => {
          void c
            .promoteFromProduction(projectId)
            .then(() => {
              toast.success(`已从项目提升角色到「${seriesTitle}」角色库（${epLabel}）`);
            })
            .catch(() => {
              /* catch-ignore: 提升失败已由 mutation 的 onError toast 反馈 */
            });
        }}
        variant="outline"
      >
        从项目提升角色
      </Button>
      <Button
        className="h-8"
        onClick={() => {
          void c
            .injectToProduction(projectId)
            .then(() => {
              toast.success(`已将「${seriesTitle}」角色注入项目（${epLabel}）`);
            })
            .catch(() => {
              /* catch-ignore: 注入失败已由 mutation 的 onError toast 反馈 */
            });
        }}
        variant="outline"
      >
        注入角色到项目
      </Button>
    </div>
  );
};
