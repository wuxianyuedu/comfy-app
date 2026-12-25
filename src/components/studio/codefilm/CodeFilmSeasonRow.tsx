"use client";

/** 季拆集预览表的单集行（FR-CF-08）：校验结果 / 逐集进度 / 单集入队按钮。 */
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Progress } from "~/components/ui/progress";
import { TableCell, TableRow } from "~/components/ui/table";
import type { SeasonPreviewEpisode } from "~/lib/codefilm/codefilm-client";
import type { CodeFilmSeasonController } from "./hooks/use-codefilm-season";

export const CodeFilmSeasonRow = ({
  episode,
  hasBlockingIssues,
  season,
}: {
  episode: SeasonPreviewEpisode;
  hasBlockingIssues: boolean;
  season: CodeFilmSeasonController;
}) => {
  const episodeRow = season.episodes?.find((item) => item.episodeNumber === episode.episodeNumber);
  const episodeProjectId = episodeRow?.projectId ?? null;
  const unbound = season.episodes !== undefined && episodeProjectId === null;
  const progress = season.progress?.find((item) => item.episodeNumber === episode.episodeNumber);
  const percent =
    progress !== undefined && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0;

  return (
    <TableRow className="border-border-subtle border-b align-top">
      <TableCell className="py-2 pr-2 align-top font-medium">#{episode.episodeNumber}</TableCell>
      <TableCell className="py-2 pr-2 align-top whitespace-normal">{episode.title}</TableCell>
      <TableCell className="py-2 pr-2 align-top tabular-nums">
        {episode.startFrame}–{episode.endFrame}（{episode.shots} 镜）
      </TableCell>
      <TableCell className="py-2 pr-2 align-top whitespace-normal">
        {episode.ok ? (
          <Badge variant="default">通过</Badge>
        ) : (
          <ul className="text-destructive">
            {episode.issues.map((issue) => (
              <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
            ))}
          </ul>
        )}
      </TableCell>
      <TableCell className="min-w-36 py-2 pr-2 align-top whitespace-normal">
        {unbound ? (
          <Badge variant="outline">未绑定项目</Badge>
        ) : progress === undefined ? (
          <span className="text-ink-fainter">暂无进度</span>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-ink-soft text-2xs tabular-nums">
              {progress.done}/{progress.total} 完成 · {progress.running} 进行中 · {progress.failed}{" "}
              失败 · {progress.pending} 待生成
            </span>
            <Progress value={percent} />
          </div>
        )}
      </TableCell>
      <TableCell className="py-2 align-top">
        <Button
          aria-label={`第 ${episode.episodeNumber} 集入队`}
          disabled={
            season.busy ||
            hasBlockingIssues ||
            unbound ||
            !episode.ok ||
            season.seasonId === null ||
            season.workflowId === null
          }
          onClick={() => {
            void season.enqueueEpisode(episode.episodeNumber);
          }}
          size="xs"
          variant="outline"
        >
          入队
        </Button>
      </TableCell>
    </TableRow>
  );
};
