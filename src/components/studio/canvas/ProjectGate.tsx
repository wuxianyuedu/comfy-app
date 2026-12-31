"use client";

// ── 项目优先闸门（Phase 1）─────────────────────────────────────────────
// 进入项目级创作视图前必须先有一个项目：闸门列出与首页 / 侧栏同一支取数的项目
// （本地 ∪ 服务端，含服务端独有行），加载与失败态给出状态与重试；新建走统一的项目
// 命名对话框（含重名预览），选择已有项目走统一打开链路（先水合再进入项目页）。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { TruncatedText } from "~/components/ui/truncated-text";
import { emitAppEvent } from "~/lib/app-events";
import { useRecentProjects } from "../hooks/use-recent-projects";
import { useOpenServerProject } from "../project-canvas/hooks/use-open-server-project";
import { CreateProjectDialog } from "../panels/CreateProjectDialog";

type ProjectGateProps = {
  /** 新建或选择项目后回调：上层据此刷新活跃项目 id 并渲染目标视图。 */
  onEnter: () => void;
  /** 放弃进入，返回工作区首页。 */
  onExit: () => void;
};

export const ProjectGate = ({ onEnter, onExit }: ProjectGateProps) => {
  const { projects, loading, error, retry } = useRecentProjects();
  const [createOpen, setCreateOpen] = useState(false);
  const openProject = useOpenServerProject((view) => {
    emitAppEvent("workspace:navigate", { view });
  });

  return (
    <div className="bg-canvas text-ink flex h-full w-full items-center justify-center p-6">
      <div className="border-border bg-panel w-full max-w-md rounded-2xl border p-6 shadow-lg">
        <h2 className="font-title text-lg font-bold">先创建或选择一个项目</h2>
        <p className="text-ink-muted mt-1 text-sm">
          画布、工坊与成片都在同一个项目里协同创作。给项目起个名字开始，或打开一个已有项目。
        </p>

        <Button
          className="mt-5 w-full"
          onClick={() => {
            setCreateOpen(true);
          }}
          variant="primary-solid"
        >
          新建项目…
        </Button>

        {loading ? (
          <p className="text-ink-faint mt-6 text-xs" role="status">
            正在加载项目列表…
          </p>
        ) : error === null ? (
          projects.length > 0 ? (
            <div className="mt-6">
              <p className="text-ink-faint mb-2 text-xs font-semibold">或打开已有项目</p>
              <ul className="border-border-subtle flex max-h-56 flex-col gap-1 overflow-y-auto">
                {projects.map((project) => (
                  <li key={project.id}>
                    <Button
                      className="border-border-subtle hover:bg-subtle text-ink-strong flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                      onClick={() => {
                        void openProject(project.id);
                      }}
                      variant="ghost"
                    >
                      <TruncatedText className="truncate">
                        {project.name || "未命名项目"}
                      </TruncatedText>
                      <span className="text-ink-fainter shrink-0 text-xs">
                        {project.subtitle ?? "空画布"}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-ink-faint mt-6 text-xs">还没有项目，先新建一个。</p>
          )
        ) : (
          <div className="mt-6 flex flex-wrap items-center gap-2" role="alert">
            <span className="text-warning-strong text-xs">项目列表读取失败：{error}</span>
            <Button className="h-auto px-0 text-xs" onClick={retry} variant="link">
              重试
            </Button>
          </div>
        )}

        <Button
          className="text-ink-muted hover:text-ink mt-5 px-0 text-xs"
          onClick={onExit}
          variant="link"
        >
          返回首页
        </Button>
      </div>

      {createOpen ? (
        <CreateProjectDialog
          onClose={() => {
            setCreateOpen(false);
          }}
          onCreated={() => {
            setCreateOpen(false);
            onEnter();
            emitAppEvent("workspace:navigate", { view: "project" });
          }}
        />
      ) : null}
    </div>
  );
};
