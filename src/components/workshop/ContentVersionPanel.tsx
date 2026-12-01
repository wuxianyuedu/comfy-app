"use client";

// 版本面板（ISSUE #5503）：纯展示 + ui/ 基元，写入走 controller。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { textHandler } from "~/lib/form-props";
import {
  CONTENT_KIND_LABEL,
  diffVersions,
  hasDiff,
  versionStackOf,
  type ContentKind,
} from "~/lib/workshop/content-version";
import type { ContentVersionsController } from "./hooks/use-content-versions";

type Props = {
  c: ContentVersionsController;
  /** 当前对象的快照；新增版本时由调用方给，视图不猜内容。 */
  currentSnapshot: unknown;
  entityId: string;
  kind: ContentKind;
};

export function ContentVersionPanel({ c, currentSnapshot, entityId, kind }: Props) {
  const [reason, setReason] = useState("");
  const [branch, setBranch] = useState("");
  const [compareWith, setCompareWith] = useState("");
  const [error, setError] = useState("");

  const stack = versionStackOf(c.versions, kind, entityId);
  const selected = compareWith === "" ? undefined : c.versions.find((v) => v.id === compareWith);
  const diff = selected === undefined ? null : diffVersions(selected.snapshot, currentSnapshot);

  const head = stack[0];
  const compare = (id: string) => {
    setCompareWith((prev) => (prev === id ? "" : id));
  };

  return (
    <section aria-label="内容版本" className="border-border-subtle bg-subtle rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="u-title text-sm">内容版本</h4>
        <span className="text-muted-foreground text-xs">
          {CONTENT_KIND_LABEL[kind]} · {entityId} · {stack.length} 版
        </span>
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        <Input
          className="min-w-48 flex-1"
          onChange={textHandler(setReason)}
          placeholder="这次改动的原因（必填）"
          value={reason}
        />
        <Button
          className="h-auto rounded-md px-3 py-1.5 text-xs"
          disabled={reason.trim() === ""}
          onClick={() => {
            const ok = c.record(kind, entityId, reason, currentSnapshot);
            setError(ok ? "" : "记录失败：原因不能为空，或父版本已锁定");
            if (ok) {
              setReason("");
            }
          }}
          size="xs"
        >
          存一版
        </Button>
      </div>

      {error !== "" && <p className="text-destructive mt-2 text-xs">{error}</p>}

      {stack.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5">
          {stack.map((item) => (
            <li
              className="border-border flex flex-wrap items-center gap-2 border-b py-1.5 text-xs"
              key={item.id}
            >
              <span className="text-muted-foreground">v{item.version}</span>
              <span className="min-w-0 flex-1">{item.reason}</span>
              {item.branch !== undefined && (
                <span className="text-muted-foreground">分支 {item.branch}</span>
              )}
              <Button
                className="h-auto rounded px-2 py-0.5 text-xs"
                onClick={() => {
                  compare(item.id);
                }}
                size="xs"
                variant="ghost"
              >
                {compareWith === item.id ? "取消对比" : "对比当前"}
              </Button>
              <Button
                className="h-auto rounded px-2 py-0.5 text-xs"
                onClick={() => {
                  c.lock(item.id, !item.locked);
                }}
                size="xs"
                variant="ghost"
              >
                {item.locked ? "解锁" : "锁定定稿"}
              </Button>
              <Button
                className="h-auto rounded px-2 py-0.5 text-xs"
                onClick={() => {
                  const ok = c.rollback(item.id, `回滚到 v${item.version}`);
                  setError(ok ? "" : "回滚失败：请写明原因");
                }}
                size="xs"
                variant="ghost"
              >
                回滚
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        <Input
          className="w-32"
          onChange={textHandler(setBranch)}
          placeholder="试拍分支名"
          value={branch}
        />
        {head !== undefined && (
          <Button
            className="h-auto rounded-md px-3 py-1.5 text-xs"
            disabled={branch.trim() === ""}
            onClick={() => {
              const ok = c.branch(head.id, branch, `从 v${head.version} 分支试拍`);
              setError(ok ? "" : "分支失败：分支名不能为空");
              if (ok) {
                setBranch("");
              }
            }}
            size="xs"
            variant="outline"
          >
            分支试拍
          </Button>
        )}
      </div>

      {selected !== undefined && diff !== null && (
        <div className="mt-3 text-xs">
          <p className="text-muted-foreground">
            对比 v{selected.version} → 当前：新增 {diff.added.length} · 改动 {diff.changed.length} ·
            删除 {diff.removed.length}
          </p>
          {hasDiff(diff) ? (
            <ul className="mt-1 flex flex-col gap-0.5">
              {[...diff.changed, ...diff.added, ...diff.removed].slice(0, 12).map((key) => (
                <li className="text-muted-foreground font-mono" key={key}>
                  {key}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">两版内容一致。</p>
          )}
          <p className="text-muted-foreground mt-1">
            选中版本快照可用「回滚」恢复为一条新版本，原版本不动。
          </p>
        </div>
      )}
    </section>
  );
}
