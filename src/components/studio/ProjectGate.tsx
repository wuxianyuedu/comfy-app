"use client";

// ── 项目优先闸门（Phase 1）─────────────────────────────────────────────
// 进入项目级创作视图（画布 / 工坊 / 成片）前必须先有一个项目：此前画布会自动落到一张隐式草稿，用户「没建项目就开始操作」，也让这几个视图的项目边界模糊。本闸门把「先创建或选择一个项目」变成前置步骤：新建走 `createProject`（真实 proj_*，落库 + 设为活跃），选择已有走 `setActive`，完成后回调 `onEnter`；这里不碰网络（服务端同步属 lib 层），输入 / Enter / 按钮走既有原语。

import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { TruncatedText } from "~/components/ui/truncated-text";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { textHandler } from "~/lib/form-props";
import { createProject, listProjects, setActive } from "~/lib/project-canvas/canvas-store";

type ProjectGateProps = {
  /** 新建或选择项目后回调：上层据此刷新活跃项目 id 并渲染目标视图。 */
  onEnter: () => void;
  /** 放弃进入，返回工作区首页。 */
  onExit: () => void;
};

export const ProjectGate = ({ onEnter, onExit }: ProjectGateProps) => {
  const [name, setName] = useState("");
  const projects = listProjects();
  const trimmedName = name.trim();

  const handleCreate = () => {
    /* 名称必填（ISSUE #4765）：不再有「可留空默认未命名」的入口 ——
     * 项目一律先命名再创建，本地不留草稿。 */
    if (trimmedName === "") {
      return;
    }
    createProject(trimmedName);
    onEnter();
  };

  return (
    <div className="bg-canvas text-ink flex h-full w-full items-center justify-center p-6">
      <div className="border-border bg-panel w-full max-w-md rounded-2xl border p-6 shadow-lg">
        <h2 className="font-title text-lg font-bold">先创建或选择一个项目</h2>
        <p className="text-ink-muted mt-1 text-sm">
          画布、工坊与成片都在同一个项目里协同创作。给项目起个名字开始，或打开一个已有项目。
        </p>

        <div className="mt-5 flex items-center gap-2">
          {/* 焦点指示走 `ui/input` 基元的 `focus-visible:border-ring`（品牌色）：
              此前手写 `focus:border-border-strong`，而暗色档 `border` 与
              `border-strong` 同值 ⇒ 焦点零可见（#6111）。 */}
          <Input
            className="bg-canvas-deep min-w-0 flex-1"
            onChange={textHandler(setName)}
            placeholder="项目名称（必填）"
            value={name}
            {...enterCommit({
              onCommit: () => {
                handleCreate();
              },
            })}
          />
          <Button disabled={trimmedName === ""} onClick={handleCreate} variant="primary-solid">
            新建并进入
          </Button>
        </div>

        {projects.length > 0 && (
          <div className="mt-6">
            <p className="text-ink-faint mb-2 text-xs font-semibold">或打开已有项目</p>
            <ul className="border-border-subtle flex max-h-56 flex-col gap-1 overflow-y-auto">
              {projects.map((project) => {
                // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
                const nodeCount = project.nodes?.length ?? 0;
                return (
                  <li key={project.id}>
                    <Button
                      className="border-border-subtle hover:bg-subtle text-ink-strong flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                      onClick={() => {
                        setActive(project.id);
                        onEnter();
                      }}
                      variant="ghost"
                    >
                      <TruncatedText className="truncate">
                        {project.name || "未命名项目"}
                      </TruncatedText>
                      <span className="text-ink-fainter shrink-0 text-xs">
                        {nodeCount > 0 ? `${nodeCount} 节点` : "空"}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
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
    </div>
  );
};
