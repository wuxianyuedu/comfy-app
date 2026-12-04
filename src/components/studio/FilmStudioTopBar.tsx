"use client";
/* 影片工坊顶部工具栏 —— 项目名 / 导出成片 / 取消。 */
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import type { FilmStudioController } from "./hooks/use-film-studio";

type FilmStudioTopBarProps = {
  c: FilmStudioController;
};

export function FilmStudioTopBar({ c }: FilmStudioTopBarProps) {
  return (
    <header className="border-border-subtle bg-panel z-base relative flex shrink-0 items-center gap-3 border-b px-4 py-0">
      {/* 项目名 —— 它本身就是这一屏的标题。此前右侧还挂一个「· 视频成片工作室」：
          与侧栏 / 页签那一项（`NAV_ITEMS` 的 `film` → 「成片」）指同一件事，
          只是换了套说法，既挤宽度又没多给信息（ISSUE #1423）。 */}
      <Hint label={c.title}>
        <h1 className="font-title u-title-page min-w-0 truncate">{c.title}</h1>
      </Hint>

      {/* Spacer：主操作单独靠右，不再被「时间轴缩放」孤儿标签冠名。 */}
      <div className="flex-1" />

      {/* 导出成片：这一屏唯一的强调动作 */}
      <Button
        className="bg-subtle h-auto gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold"
        disabled={
          c.loading ||
          !c.videoWorkflowId ||
          (c.shotSource === "project" &&
            (c.activeProjectId === null || c.activeProjectId === "" || c.projectShotCount === 0))
        }
        onClick={() => {
          void (c.shotSource === "project" ? c.createFromProject() : c.create());
        }}
        size="sm"
        variant="primary"
      >
        {c.loading ? "启动中…" : c.shotSource === "project" ? "用项目镜头成片" : "导出成片"}
      </Button>

      {/* 取消按钮（运行中时） */}
      {c.film && c.running && (
        <Button
          className="border-border text-ink-strong hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
          onClick={() => {
            void c.cancel();
          }}
          size="xs"
          variant="outline"
        >
          取消
        </Button>
      )}
    </header>
  );
}
