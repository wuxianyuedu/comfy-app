"use client";

// ── 资产库「项目档」的项目下拉────────────────────────────
// 与侧栏项目分组同源（`listProjectsWithServer` 的服务端已有项目），但不截断到
// 侧栏的 8 条窗口——资产库的项目选择要能选到任意一个项目。

import { useEffect, useState } from "react";

import { listProjectsWithServer } from "~/lib/project-canvas/canvas-store";

export type AssetProjectOption = { id: string; name: string };

export function useAssetProjects(): Array<AssetProjectOption> {
  const [projects, setProjects] = useState<Array<AssetProjectOption>>([]);
  useEffect(() => {
    let alive = true;
    void listProjectsWithServer().then(
      ({ entries }) => {
        if (!alive) {
          return;
        }
        setProjects(
          entries.flatMap((project) =>
            project.origin === "local" ? [] : [{ id: project.id, name: project.name }],
          ),
        );
      },
      /* catch-ignore: 项目下拉取数失败不阻断资产库；空列表时项目档给出「未选项目」提示 */
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return projects;
}
