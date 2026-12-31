"use client";

// ── 模式导航的局部子视图：新增表单、搜索筛选、批量操作条 ───────────────
// 从 ModeContractModeNav 拆出，分别守住组件函数长度与复杂度线。

import { useState } from "react";
import { Plus } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Toggle } from "~/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";

import type { NewModeArgs } from "../hooks/use-mode-contract-modes";
import { ModeContractCreateForm } from "./ModeContractCreateForm";

export type ModeFilter = "all" | "modified" | "used";

/** 模式级增删改的入口组（一处收口，避免导航 props 超过 12 个）。 */
export type ModeNavActions = {
  busy: boolean;
  clearError: () => void;
  error: string | null;
  onCreate: (args: NewModeArgs) => Promise<boolean>;
  onDelete: (mode: string) => Promise<boolean>;
};

/** 新增模式入口：创建成功后自动收起，失败保留表单并展示错误。 */
export const ModeContractNavCreate = ({ modeActions }: { modeActions: ModeNavActions }) => {
  const [creating, setCreating] = useState(false);

  if (creating) {
    return (
      <div className="mb-2">
        <ModeContractCreateForm
          busy={modeActions.busy}
          error={modeActions.error}
          onCancel={() => {
            setCreating(false);
            modeActions.clearError();
          }}
          onSubmit={async (args) => {
            const ok = await modeActions.onCreate(args);
            if (ok) {
              setCreating(false);
            }
            return ok;
          }}
        />
      </div>
    );
  }

  return (
    <div className="mb-2">
      <Button
        aria-label="新增模式"
        className="w-full justify-start"
        onClick={() => {
          setCreating(true);
          modeActions.clearError();
        }}
        size="sm"
        variant="outline"
      >
        <Plus aria-hidden className="size-4" data-icon="inline-start" />
        新增模式
      </Button>
    </div>
  );
};

/** 搜索框、状态筛选与批量管理开关。 */
export const ModeContractNavFilters = ({
  batchMode,
  filter,
  onBatchChange,
  onFilterChange,
  onSearchChange,
  search,
}: {
  batchMode: boolean;
  filter: ModeFilter;
  onBatchChange: (next: boolean) => void;
  onFilterChange: (next: ModeFilter) => void;
  onSearchChange: (value: string) => void;
  search: string;
}) => {
  return (
    <div className="mb-2 flex flex-col gap-1">
      <Input
        aria-label="搜索模式"
        onChange={(event) => {
          onSearchChange(event.target.value);
        }}
        placeholder="搜索模式名 / 模式码 / 说明"
        value={search}
      />
      <div className="flex items-center justify-between gap-2">
        <ToggleGroup
          aria-label="模式筛选"
          multiple={false}
          onValueChange={(next) => {
            const picked = next[0];
            if (picked === "all" || picked === "modified" || picked === "used") {
              onFilterChange(picked);
            }
          }}
          size="sm"
          value={[filter]}
        >
          <ToggleGroupItem value="all">全部</ToggleGroupItem>
          <ToggleGroupItem value="modified">已改</ToggleGroupItem>
          <ToggleGroupItem value="used">在用</ToggleGroupItem>
        </ToggleGroup>
        <Toggle
          onPressedChange={onBatchChange}
          pressed={batchMode}
          size="sm"
          variant={batchMode ? "default" : "outline"}
        >
          批量管理
        </Toggle>
      </div>
      {batchMode && (
        <p className="text-ink-muted text-2xs">
          勾选要做批量操作的模式；当前不可见的模式不参与批量操作。
        </p>
      )}
    </div>
  );
};

/** 已选模式的批量操作条与错误反馈。 */
export const ModeContractNavBatchActions = ({
  batchBusy,
  batchError,
  canApply,
  canReset,
  count,
  onApply,
  onReset,
}: {
  batchBusy: boolean;
  batchError: string | null;
  canApply: boolean;
  canReset: boolean;
  count: number;
  onApply: () => void;
  onReset: () => void;
}) => {
  return (
    <>
      {count > 0 && (
        <div aria-label="批量操作" className="mb-2 flex flex-wrap gap-1" role="group">
          <span className="text-ink-muted text-2xs">已选 {count} 个</span>
          <Button disabled={!canApply || batchBusy} onClick={onApply} size="sm">
            {batchBusy ? "处理中…" : "批量应用当前契约"}
          </Button>
          <Button disabled={!canReset || batchBusy} onClick={onReset} size="sm" variant="outline">
            {batchBusy ? "处理中…" : "批量还原默认"}
          </Button>
        </div>
      )}
      {batchError !== null && (
        <p className="text-danger-strong mb-2 text-xs" role="alert">
          {batchError}
        </p>
      )}
    </>
  );
};
