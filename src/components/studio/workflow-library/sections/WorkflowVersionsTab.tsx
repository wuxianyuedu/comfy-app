"use client";

import { useState } from "react";

/* 工作流「历史版本」页签（ISSUE #6355）：同步 / 更新之前的那些版本在这里，
 * 点「还原」回到某一版。
 *
 * 纯展示 + 两个确认弹窗：网络与判定都在 `use-workflow-versions`（规范 17
 * §17.2 第②层），这里只把 controller 的读数画出来。 */

import { History, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { describeVersion } from "~/lib/workflow/workflow-version";

import type { WorkflowVersionsController } from "../hooks/use-workflow-versions";

type WorkflowVersionsTabProps = {
  controller: WorkflowVersionsController;
  /** 这条工作流的名字（确认弹窗里点名，避免「我到底在还原哪一条」）。 */
  name: string;
};

function TabEmpty() {
  return (
    <div className="text-ink-fainter flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
      <div className="border-border bg-subtle flex size-16 items-center justify-center rounded-2xl border">
        <History className="size-7 opacity-40" />
      </div>
      <p className="text-sm">还没有历史版本</p>
      <p className="text-muted-foreground/70 text-2xs">
        磁盘工作流点「同步」、在线工作流点「更新」覆盖当前内容时， 被覆盖掉的那一版会自动留在这里
      </p>
    </div>
  );
}

export function WorkflowVersionsTab({ controller, name }: WorkflowVersionsTabProps) {
  const { busyId, isBusy, loading, remove, restore, versions } = controller;
  /* 必须在任何 `return` 之前：Hook 不能进条件分支（`react-hooks/rules-of-hooks`）。
   * `new Date()` 是渲染期的不纯调用（`react/purity`）⇒ **挂载时取一次**；版本列表本身
   * 在打开时拉取，两者同一时刻。列表常驻时相对时间会停在那一刻 —— 这里不挂定时器：
   * 本页签是「看一眼最近几版」，不承担逐分钟刷新的职责。 */
  const [now] = useState(() => new Date());

  if (loading && versions.length === 0) {
    return (
      <p className="text-ink-muted flex items-center gap-2 text-sm" role="status">
        <Spinner /> 读取历史版本中…
      </p>
    );
  }

  if (versions.length === 0) {
    return <TabEmpty />;
  }

  /* 判据走 `useItemAction` 的出口（`isBusy`）而不是在视图里写 `busyId === version.id`：
   * 忙碌位的比较只该有一处实现（规范 16 §16.2.4.40）。 */
  const anyBusy = busyId !== null;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-2xs">
        「{name}」的历史版本（共 {versions.length} 条，最多保留最近 20 条）。 还原会把 RAW
        原件、布局坐标、对外参数连线与 IO 编辑一并还回去。
      </p>
      <ul className="flex flex-col gap-2">
        {versions.map((version) => (
          <li
            className="border-border/60 bg-surface flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3"
            key={version.id}
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-ink text-sm">{describeVersion(version, now)}</span>
              <span className="text-ink-faint text-2xs">
                {new Date(version.createdAt).toLocaleString("zh-CN")}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                aria-label={`还原到 ${describeVersion(version, now)}`}
                disabled={anyBusy}
                onClick={() => {
                  void restore(version.id);
                }}
                size="sm"
                variant="outline"
              >
                {isBusy(version.id) ? (
                  <Spinner className="size-3.5" data-icon="inline-start" />
                ) : (
                  <RotateCcw className="size-3.5" data-icon="inline-start" />
                )}
                还原
              </Button>
              <Button
                aria-label={`删掉 ${describeVersion(version, now)} 这一版`}
                disabled={anyBusy}
                onClick={() => {
                  void remove(version.id);
                }}
                size="sm"
                variant="ghost"
              >
                {isBusy(version.id) ? (
                  <Spinner className="size-3.5" data-icon="inline-start" />
                ) : (
                  <Trash2 className="size-3.5" data-icon="inline-start" />
                )}
                删掉这一版
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
