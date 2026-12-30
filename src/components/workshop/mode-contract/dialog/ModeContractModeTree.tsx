"use client";

// ── 模式契约导航树：类别父行 + 模式子行（含删除入口与批量勾选）──────────
// 从 `ModeContractModeNav` 拆出，让搜索 / 筛选 / 新增 / 删除确认与树的渲染各自
// 守住函数长度线（规范 19 §19.2）。折叠与 roving tabindex 口径不变。

import { Trash2 } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import type { ExpansionSet } from "~/components/ui/expansion-set";
import { simpleKeyHandler, type SimpleKeyEvent } from "~/components/ui/simple-key-handler";
import { stickyTreeHeaderClass, TreeChildren } from "~/components/ui/tree-rows";
import { TruncatedText } from "~/components/ui/truncated-text";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import type { ContractModeTreeGroup } from "../mode-contract-config";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { ModeContractDeleteConfirm } from "./ModeContractDeleteConfirm";

export type PendingModeDelete = {
  busy: boolean;
  contracts?: ReadonlyArray<ModeContract> | undefined;
  error: string | null;
  mode: string | null;
  onCancel: () => void;
  onConfirm: (mode: string) => void;
};

export type ModeTreeDeleteControl = {
  confirm: PendingModeDelete;
  onStart: (mode: string) => void;
};

/** 当前可见的模式行顺序（供方向键 / Home / End 在折叠组之间跳转）。 */
function visibleModeOrder(): Array<string> {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="button"][data-mode]')].flatMap(
    (button) =>
      button.isConnected &&
      !button.hidden &&
      button.closest("[hidden]") === null &&
      button.getAttribute("aria-hidden") !== "true" &&
      button.dataset["mode"] !== undefined
        ? [button.dataset["mode"]]
        : [],
  );
}

export type ModeTreeCategories = {
  categoryExpansion: ExpansionSet;
  groups: Array<ContractModeTreeGroup>;
  narrowing: boolean;
};

export type ModeTreeState = {
  activeMode: string | null;
  /** 批量管理模式：每行露出复选框，给批量操作一个可见入口。 */
  batchMode: boolean;
  failedModes?: ReadonlySet<string>;
  focusableMode: string | null;
  selected: ReadonlySet<string>;
  storedCustomized: (mode: string) => boolean;
  unsavedMode: string | null;
  usage: ReadonlyMap<string, ModeUsage>;
};

export type ModeTreeActions = {
  /** 删除入口 + 当前待确认模式（确认块就地渲染在那一行正下方）。 */
  deleteControl?: ModeTreeDeleteControl | undefined;
  onSelect: (mode: string) => void;
  onToggleSelected: (code: string) => void;
};

type ModeTreeItem = ContractModeTreeGroup["modes"][number];

const ModeRowBadges = ({
  active,
  customized,
  failed,
  unsaved,
  usage,
  useCount,
}: {
  active: boolean;
  customized: boolean;
  failed: boolean;
  unsaved: boolean;
  usage: ModeUsage | undefined;
  useCount: number;
}) => {
  return (
    <>
      {customized && (
        <span
          className={cn(
            "text-2xs shrink-0",
            active ? "text-primary-strong/70" : "text-ink-fainter",
          )}
        >
          已改
        </span>
      )}
      {unsaved && <span className="text-warning-strong text-2xs shrink-0">未保存</span>}
      {failed && <span className="text-danger-strong text-2xs shrink-0">保存失败</span>}
      {useCount > 0 && (
        <span
          className="text-ink-muted text-2xs shrink-0 tabular-nums"
          data-usage={`${usage?.workflows ?? 0} 条工作流 · ${usage?.models ?? 0} 个模型`}
        >
          {useCount}
        </span>
      )}
    </>
  );
};

const ModeContractModeRow = ({
  actions,
  item,
  onKeyDown,
  state,
}: {
  actions: ModeTreeActions;
  item: ModeTreeItem;
  onKeyDown: (event: SimpleKeyEvent, current: string) => void;
  state: ModeTreeState;
}) => {
  const active = state.activeMode === item.code;
  const customized = state.storedCustomized(item.code);
  const unsaved = state.unsavedMode === item.code;
  const failed = state.failedModes?.has(item.code) ?? false;
  const used = state.usage.get(item.code);
  const useCount = (used?.workflows ?? 0) + (used?.models ?? 0);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-0.5">
        {state.batchMode && (
          <input
            aria-label={`批量选择 ${item.label}`}
            checked={state.selected.has(item.code)}
            className="accent-primary mx-1 size-3.5 shrink-0"
            onChange={() => {
              actions.onToggleSelected(item.code);
            }}
            type="checkbox"
          />
        )}
        <Button
          aria-checked={active}
          className={cn(
            "h-auto min-w-0 flex-1 justify-start gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium",
            active ? "u-selection text-ink hover:bg-subtle" : "text-ink-muted hover:text-ink",
            state.selected.has(item.code) && "ring-primary/60 ring-1",
          )}
          data-mode={item.code}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) {
              actions.onToggleSelected(item.code);
              return;
            }
            actions.onSelect(item.code);
          }}
          {...simpleKeyHandler(
            ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"],
            (event) => {
              onKeyDown(event, item.code);
            },
          )}
          role="radio"
          tabIndex={state.focusableMode === item.code ? 0 : -1}
          variant="ghost"
        >
          <TruncatedText className="min-w-0 flex-1 truncate text-left">{item.label}</TruncatedText>
          <ModeRowBadges
            active={active}
            customized={customized}
            failed={failed}
            unsaved={unsaved}
            usage={used}
            useCount={useCount}
          />
        </Button>
        {actions.deleteControl && (
          <Button
            aria-label={`删除模式 ${item.label}`}
            className="text-ink-muted/60 hover:text-danger-strong size-7 shrink-0"
            onClick={() => {
              actions.deleteControl?.onStart(item.code);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <Trash2 aria-hidden className="size-3.5" data-icon="inline-start" />
          </Button>
        )}
      </div>
      {actions.deleteControl?.confirm.mode === item.code && (
        <ModeContractDeleteConfirm
          busy={actions.deleteControl.confirm.busy}
          contracts={actions.deleteControl.confirm.contracts}
          error={actions.deleteControl.confirm.error}
          mode={item.code}
          onCancel={actions.deleteControl.confirm.onCancel}
          onConfirm={actions.deleteControl.confirm.onConfirm}
        />
      )}
    </div>
  );
};

export const ModeContractModeTree = ({
  actions,
  categories,
  state,
}: {
  actions: ModeTreeActions;
  categories: ModeTreeCategories;
  state: ModeTreeState;
}) => {
  const { categoryExpansion, groups, narrowing } = categories;

  const focusMode = (code: string) => {
    actions.onSelect(code);
    document.querySelector<HTMLElement>(`[data-slot="button"][data-mode="${code}"]`)?.focus();
  };
  const handleKeyDown = (event: SimpleKeyEvent, current: string) => {
    const order = visibleModeOrder();
    const index = order.indexOf(current);
    if (index === -1) {
      return;
    }
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % order.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + order.length) % order.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = order.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    const next = order[nextIndex];
    if (next === undefined) {
      return;
    }
    focusMode(next);
  };

  return (
    <div aria-label="选择要配置的模式" className="mb-3" role="radiogroup">
      {groups.map((group) => {
        /* 搜索 / 筛选时强制展开命中的类别，否则命中项藏在折叠组里看不见。 */
        const open = narrowing || categoryExpansion.isExpanded(group.category);
        return (
          <Disclosure
            className={cn(
              stickyTreeHeaderClass(0, "bg-surface-1"),
              "hover:text-ink mb-3 gap-1 px-2 text-sm font-semibold",
            )}
            key={group.category}
            marker="caret"
            onOpenChange={() => {
              categoryExpansion.toggle(group.category);
            }}
            open={open}
            panelClassName="mb-3"
            trigger={
              <span className="flex min-w-0 flex-1" data-category={group.category}>
                <TruncatedText className="text-ink min-w-0 flex-1 truncate">
                  {group.label}
                </TruncatedText>
              </span>
            }
          >
            <TreeChildren className="flex flex-col gap-0.5" depth={1}>
              {group.modes.map((item) => (
                <ModeContractModeRow
                  actions={actions}
                  item={item}
                  key={item.code}
                  onKeyDown={handleKeyDown}
                  state={state}
                />
              ))}
            </TreeChildren>
          </Disclosure>
        );
      })}
    </div>
  );
};
