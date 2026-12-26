"use client";

/** 代码成片工作台「季」页签（FR-CF-08）：选季 → 拆集预览表 → 逐集 / 整季入队 → 看进度。
 *
 * 规范 17：本文件只排版与转发事件，所有取数、JSON 解析与入队动作都在
 * `./hooks/use-codefilm-season`（预览与落库经 `codefilm-client`）。 */
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { FieldLabel } from "~/components/ui/field";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { Textarea } from "~/components/ui/textarea";
import type { CodeFilmSeasonController } from "./hooks/use-codefilm-season";
import { CodeFilmSeasonRow } from "./CodeFilmSeasonRow";

/** 系列 / 季 / 入队工作流三个下拉。 */
const SeasonSelectBar = ({ season }: { season: CodeFilmSeasonController }) => {
  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-2 rounded-xl border p-3">
      <NativeSelect
        aria-label="选择系列"
        onChange={(event) => {
          season.selectSeries(event.target.value);
        }}
        size="sm"
        value={season.seriesId ?? ""}
      >
        <NativeSelectOption value="">选择系列…</NativeSelectOption>
        {(season.seriesList ?? []).map((series) => (
          <NativeSelectOption key={series.id} value={series.id}>
            {series.title}
          </NativeSelectOption>
        ))}
      </NativeSelect>

      <NativeSelect
        aria-label="选择季"
        disabled={season.seriesId === null}
        onChange={(event) => {
          season.selectSeason(event.target.value);
        }}
        size="sm"
        value={season.seasonId ?? ""}
      >
        <NativeSelectOption value="">选择季…</NativeSelectOption>
        {(season.seasons ?? []).map((item) => (
          <NativeSelectOption key={item.id} value={item.id}>
            {item.title || `第 ${item.seasonNumber} 季`}
          </NativeSelectOption>
        ))}
      </NativeSelect>

      <NativeSelect
        aria-label="选择入队工作流"
        onChange={(event) => {
          season.selectWorkflow(event.target.value);
        }}
        size="sm"
        value={season.workflowId ?? ""}
      >
        <NativeSelectOption value="">选择工作流…</NativeSelectOption>
        {(season.workflows ?? []).map((workflow) => (
          <NativeSelectOption key={workflow.id} value={workflow.id}>
            {workflow.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
};

/** 季合同 JSON 编辑区 + 拆集预览 / 整季入队按钮。 */
const SeasonContractEditor = ({
  canEnqueueAll,
  season,
}: {
  canEnqueueAll: boolean;
  season: CodeFilmSeasonController;
}) => {
  return (
    <div className="flex flex-col gap-2">
      <FieldLabel className="text-ink text-xs font-medium" htmlFor="codefilm-season-contract">
        季合同（JSON）
      </FieldLabel>
      <Textarea
        aria-label="季合同 JSON"
        className="min-h-48 font-mono text-xs"
        id="codefilm-season-contract"
        onChange={(event) => {
          season.setSeasonDraft(event.target.value);
        }}
        placeholder="粘贴含 meta / layout / episodes / qaRules 的季合同 JSON"
        spellCheck={false}
        value={season.seasonDraft}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={season.busy || season.seasonDraft.trim() === ""}
          onClick={() => {
            void season.previewSeason();
          }}
          size="sm"
          variant="secondary"
        >
          拆集预览
        </Button>
        <Button
          disabled={!canEnqueueAll}
          onClick={() => {
            void season.enqueueSeason();
          }}
          size="sm"
        >
          {season.busy ? "入队中…" : "整季一键入队"}
        </Button>
        {season.notice !== null && <span className="text-ink-soft text-xs">{season.notice}</span>}
      </div>
    </div>
  );
};

/** 拆集预览结果：全局校验问题 + 逐集表。 */
const SeasonPreviewTable = ({
  hasBlockingIssues,
  season,
}: {
  hasBlockingIssues: boolean;
  season: CodeFilmSeasonController;
}) => {
  if (season.preview === null) {
    return (
      <EmptyState
        description="选择一季并粘贴季合同 JSON，点「拆集预览」查看集号、帧区间与引用校验结果。"
        minHeightClass="min-h-32"
        title="还没有拆集预览"
        variant="hint"
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {season.preview.issues.length > 0 && (
        <ul className="border-destructive/30 bg-destructive/5 rounded-lg border px-3 py-2">
          {season.preview.issues.map((issue) => (
            <li className="text-destructive text-xs" key={`${issue.path}:${issue.message}`}>
              {issue.path}：{issue.message}
            </li>
          ))}
        </ul>
      )}

      <Table aria-label="季合同拆集预览表" className="text-xs">
        <TableHeader>
          <TableRow className="border-border-subtle text-ink-faint border-b">
            <TableHead className="py-1.5 pr-2 font-medium">集号</TableHead>
            <TableHead className="py-1.5 pr-2 font-medium">标题</TableHead>
            <TableHead className="py-1.5 pr-2 font-medium">帧区间</TableHead>
            <TableHead className="py-1.5 pr-2 font-medium">引用校验结果</TableHead>
            <TableHead className="py-1.5 pr-2 font-medium">进度</TableHead>
            <TableHead className="py-1.5 font-medium">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {season.preview.episodes.map((episode) => (
            <CodeFilmSeasonRow
              episode={episode}
              hasBlockingIssues={hasBlockingIssues}
              key={episode.episodeNumber}
              season={season}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
};

export const CodeFilmSeasonPanel = ({ season }: { season: CodeFilmSeasonController }) => {
  const hasBlockingIssues = season.preview !== null && season.preview.issues.length > 0;
  const canEnqueueAll =
    season.preview !== null &&
    !hasBlockingIssues &&
    season.seasonId !== null &&
    season.workflowId !== null &&
    !season.busy;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h2 className="text-ink text-sm font-semibold">季合同拆集与入队</h2>
        <p className="text-ink-faint text-xs">
          选一季并粘贴季合同 JSON：先拆集预览逐集校验结果，再逐集或整季入队（已完成的镜不会重排）。
        </p>
      </header>

      <SeasonSelectBar season={season} />
      <SeasonContractEditor canEnqueueAll={canEnqueueAll} season={season} />
      <SeasonPreviewTable hasBlockingIssues={hasBlockingIssues} season={season} />
    </section>
  );
};
