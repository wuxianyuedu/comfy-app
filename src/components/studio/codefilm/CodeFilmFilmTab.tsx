"use client";

/** 代码成片工作台「成片」页签：合同编辑 + 逐镜渲染 + 资产目录 + 成片播放。
 * 从 `CodeFilmWorkspace` 拆出，控制单个组件函数行数与圈复杂度。 */
import { Clapperboard } from "lucide-react";
import { useMemo } from "react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Textarea } from "~/components/ui/textarea";
import { CAMERA_MOVE_IDS } from "~/lib/codefilm/builtin-camera-moves";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
import { resolveLineStyle } from "~/lib/codefilm/builtin-line-styles";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { scopeDraftIssues, type DraftPatch } from "~/lib/codefilm/draft-edit";
import { CodeFilmBatchFieldBar } from "./CodeFilmBatchFieldBar";
import { CodeFilmBudgetSummary } from "./CodeFilmBudgetSummary";
import { CodeFilmCutEditor } from "./CodeFilmCutEditor";
import { CodeFilmShotCard } from "./CodeFilmShotCard";
import { CodeFilmWorkspaceHeader, CodeFilmWorkspaceOutput } from "./CodeFilmWorkspaceSections";
import type { CodeFilmDetail, useCodeFilmWorkspace } from "./hooks/use-codefilm-workspace";

type WorkspaceController = ReturnType<typeof useCodeFilmWorkspace>;
type ShotField = "composition" | "lineQuality" | "move";
type ShotFieldsPatch = NonNullable<DraftPatch["shotFields"]>;

function parseContractDraft(draft: string) {
  if (draft === "") {
    return null;
  }
  try {
    return codeFilmContractSchema.safeParse(JSON.parse(draft));
  } catch {
    /* catch-ignore: 非法 JSON 按暂无合同处理，界面只显示空镜头列表 */
    return null;
  }
}

function shotFieldPatch(shotId: string, field: ShotField, value: string): ShotFieldsPatch {
  const fields: ShotFieldsPatch = { shotIds: [shotId] };
  if (field === "lineQuality") {
    if (value === "default" || value === "enhanced") {
      fields.lineQuality = value;
    }
    return fields;
  }
  if (field === "composition") {
    const found = COMPOSITION_IDS.find((id) => id === value);
    if (found === undefined) {
      fields.clearComposition = true;
    } else {
      fields.composition = found;
    }
    return fields;
  }
  const found = CAMERA_MOVE_IDS.find((id) => id === value);
  if (found === undefined) {
    fields.clearMove = true;
  } else {
    fields.move = found;
  }
  return fields;
}

function groupRendersByShot(renders: CodeFilmDetail["renders"]) {
  const map = new Map<string, CodeFilmDetail["renders"]>();
  for (const row of renders) {
    const list = map.get(row.shotId) ?? [];
    list.push(row);
    map.set(row.shotId, list);
  }
  return map;
}

export const CodeFilmFilmTab = ({ c }: { c: WorkspaceController }) => {
  const parsed = useMemo(() => parseContractDraft(c.draft), [c.draft]);
  const contract = parsed?.success === true ? parsed.data : null;
  const shots = useMemo(() => (parsed?.success === true ? parsed.data.shots : []), [parsed]);
  const musicRef = parsed?.success === true ? (parsed.data.render?.musicRef ?? null) : null;
  const render = parsed?.success === true ? parsed.data.render : undefined;
  const lineStyle = resolveLineStyle(render?.lineStyle, render?.outlineWidth ?? 2);
  const budget = {
    fps: parsed?.success === true ? parsed.data.meta.fps : 24,
    outlineOpacity: lineStyle.opacity,
    outlineWidth: lineStyle.width,
  };
  const paperMode = lineStyle.paperGrain > 0 ? lineStyle.paperMode : null;
  const hasVrm =
    parsed?.success === true ? parsed.data.characters.some((ch) => Boolean(ch.modelRef)) : false;
  const cuts = parsed?.success === true ? parsed.data.timeline.cuts : [];
  const boundaries =
    parsed?.success === true
      ? parsed.data.timeline.shots.slice(0, -1).map((slice) => slice.endFrame)
      : [];
  const scoped = useMemo(
    () =>
      scopeDraftIssues(
        c.issues,
        shots.map((shot) => shot.id),
      ),
    [c.issues, shots],
  );
  const rendersByShot = useMemo(
    () => groupRendersByShot(c.detail?.renders ?? []),
    [c.detail?.renders],
  );

  if (c.detail === undefined) {
    return (
      <EmptyState
        action={
          <Button
            disabled={c.busy}
            onClick={() => {
              void c.createFilm();
            }}
            size="sm"
          >
            新建代码成片
          </Button>
        }
        description={c.filmsLoading ? "正在读取…" : "左侧选一部，或点「新建」。"}
        icon={Clapperboard}
        title="选一部代码成片"
      />
    );
  }

  return (
    <>
      <CodeFilmWorkspaceHeader c={c} version={c.detail.film.version} />

      <CodeFilmBudgetSummary
        contract={contract}
        frames={c.streamFrames}
        renders={c.detail.renders}
      />

      {c.issues.length > 0 && (
        <ul className="border-destructive/30 bg-destructive/5 rounded-lg border px-3 py-2">
          {c.issues.map((issue) => (
            <li className="text-destructive text-xs" key={issue.path}>
              {issue.path}：{issue.message}
            </li>
          ))}
        </ul>
      )}

      <CodeFilmCutEditor
        boundaries={boundaries}
        busy={c.busy}
        cuts={cuts}
        issuesByIndex={scoped.cutMessages}
        onRemove={(atFrame) => {
          c.applyPatch({ removeCutAtFrame: atFrame });
        }}
        onUpsert={(cut) => {
          c.applyPatch({
            upsertCut: {
              atFrame: cut.atFrame,
              kind: cut.kind,
              ...(cut.duration === undefined ? {} : { duration: cut.duration }),
            },
          });
        }}
      />

      <CodeFilmBatchFieldBar busy={c.busy} onPatch={c.applyPatch} />

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-3">
          <section className="flex flex-col gap-2">
            <h3 className="text-ink text-sm font-medium">镜头</h3>
            {shots.map((shot) => (
              <CodeFilmShotCard
                budget={budget}
                composition={shot.cameraSpec?.composition}
                description={shot.description}
                durationSec={shot.duration}
                frames={c.streamFrames}
                hasCameraSpec={shot.cameraSpec !== undefined}
                hasVrm={hasVrm}
                issues={scoped.shotMessages.get(shot.id) ?? []}
                key={shot.id}
                lineQuality={shot.lineQuality}
                move={shot.cameraSpec?.move?.moveRef}
                onAdopt={(renderId) => {
                  void c.adopt(renderId);
                }}
                onCancel={(renderId) => {
                  void c.cancel(renderId);
                }}
                onFieldChange={(field, value) => {
                  c.applyPatch({ shotFields: shotFieldPatch(shot.id, field, value) });
                }}
                onRender={() => {
                  void c.renderShot(shot.id);
                }}
                renders={rendersByShot.get(shot.id) ?? []}
                shotId={shot.id}
              />
            ))}
          </section>

          <section>
            <h3 className="text-ink mb-1 text-sm font-medium">合同（JSON）</h3>
            <Textarea
              aria-label="制片合同 JSON"
              className="min-h-72 font-mono text-xs"
              onChange={(event) => {
                c.setDraft(event.target.value);
              }}
              spellCheck={false}
              value={c.draft}
            />
          </section>
        </div>

        <CodeFilmWorkspaceOutput
          c={c}
          detail={c.detail}
          musicRef={musicRef}
          paperMode={paperMode}
        />
      </div>
    </>
  );
};
