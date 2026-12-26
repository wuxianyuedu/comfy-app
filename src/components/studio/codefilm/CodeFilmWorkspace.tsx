"use client";

/** 「代码成片」工作台（P4-C）：成片 / 季两个页签的外壳。
 *
 * 规范 17 §17.2 第③层：本文件只排版与转发事件，取数与动作全在
 * `./hooks/use-codefilm-workspace`（它再走 `codefilm-client`）。
 */
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { CodeFilmFilmTab } from "./CodeFilmFilmTab";
import { CodeFilmSeasonPanel } from "./CodeFilmSeasonPanel";
import { CodeFilmWorkspaceSidebar } from "./CodeFilmWorkspaceSections";
import { useCodeFilmWorkspace } from "./hooks/use-codefilm-workspace";

export const CodeFilmWorkspace = () => {
  const c = useCodeFilmWorkspace();
  const [tab, setTab] = useState<"film" | "season">("film");

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
      <CodeFilmWorkspaceSidebar c={c} />

      <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto">
        <div
          aria-label="代码成片工作台页签"
          className="border-border-subtle flex items-center gap-1 border-b pb-2"
          role="tablist"
        >
          <Button
            aria-selected={tab === "film"}
            onClick={() => {
              setTab("film");
            }}
            role="tab"
            size="xs"
            variant={tab === "film" ? "secondary" : "ghost"}
          >
            成片
          </Button>
          <Button
            aria-selected={tab === "season"}
            onClick={() => {
              setTab("season");
            }}
            role="tab"
            size="xs"
            variant={tab === "season" ? "secondary" : "ghost"}
          >
            季
          </Button>
        </div>

        {tab === "season" && <CodeFilmSeasonPanel season={c.season} />}
        {tab === "film" && <CodeFilmFilmTab c={c} />}
      </main>
    </div>
  );
};
