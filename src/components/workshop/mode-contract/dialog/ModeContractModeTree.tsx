"use client";

// ── 模式契约导航树：类别父行 + 模式子行（含删除入口）──────────────────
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
  contracts?: ReadonlyArray<ModeContract>;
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
      button.dataset.mode !== undefined
        ? [button.dataset.mode]
        : [],
  );
}

export const ModeContractModeTree = ({
  activeMode,
  categoryExpansion,
  deleteControl,
  focusableMode,
  groups,
  narrowing,
  onSelect,
  onToggleSelected,
  selected,
  storedCustomized,
  unsavedMode,
  usage,
}: {
  activeMode: string | null;
  categoryExpansion: ExpansionSet;
  /** 删除入口 + 当前待确认模式（确认块就地渲染在那一行正下方）。 */
  deleteControl?: ModeTreeDeleteControl;
  focusableMode: string | null;
  groups: Array<ContractModeTreeGroup>;
  narrowing: boolean;
  onSelect: (mode: string) => void;
  onToggleSelected: (code: string) => void;
  selected: ReadonlySet<string>;
  storedCustomized: (mode: string) => boolean;
  unsavedMode: string | null;
  usage: ReadonlyMap<string, ModeUsage>;
}) => {
  const focusMode = (code: string) => {
    onSelect(code);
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
              {group.modes.map((t) => {
                const active = activeMode === t.code;
                const customized = storedCustomized(t.code);
                const unsaved = unsavedMode === t.code;
                const used = usage.get(t.code);
                const useCount = (used?.workflows ?? 0) + (used?.models ?? 0);
                return (
                  <div className="flex flex-col gap-1" key={t.code}>
                    <div className="flex items-center gap-0.5">
                      <Button
                        aria-checked={active}
                        className={cn(
                          "h-auto min-w-0 flex-1 justify-start gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium",
                          active
                            ? "u-selection text-ink hover:bg-subtle"
                            : "text-ink-muted hover:text-ink",
                          selected.has(t.code) && "ring-primary/60 ring-1",
                        )}
                        data-mode={t.code}
                        onClick={(event) => {
                          if (event.ctrlKey || event.metaKey || event.shiftKey) {
                            onToggleSelected(t.code);
                            return;
                          }
                          onSelect(t.code);
                        }}
                        {...simpleKeyHandler(
                          ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"],
                          (event) => {
                            handleKeyDown(event, t.code);
                          },
                        )}
                        role="radio"
                        tabIndex={focusableMode === t.code ? 0 : -1}
                        variant="ghost"
                      >
                        <TruncatedText className="min-w-0 flex-1 truncate text-left">
                          {t.label}
                        </TruncatedText>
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
                        {unsaved && (
                          <span className="text-warning-strong text-2xs shrink-0">未保存</span>
                        )}
                        {useCount > 0 && (
                          <span
                            className="text-ink-muted text-2xs shrink-0 tabular-nums"
                            data-usage={`${used?.workflows ?? 0} 条工作流 · ${used?.models ?? 0} 个模型`}
                          >
                            {useCount}
                          </span>
                        )}
                      </Button>
                      {deleteControl && (
                        <Button
                          aria-label={`删除模式 ${t.label}`}
                          className="text-ink-muted/60 hover:text-danger-strong size-7 shrink-0"
                          onClick={() => {
                            deleteControl.onStart(t.code);
                          }}
                          size="icon-sm"
                          variant="ghost"
                        >
                          <Trash2 aria-hidden className="size-3.5" data-icon="inline-start" />
                        </Button>
                      )}
                    </div>
                    {deleteControl?.confirm.mode === t.code && (
                      <ModeContractDeleteConfirm
                        busy={deleteControl.confirm.busy}
                        contracts={deleteControl.confirm.contracts}
                        error={deleteControl.confirm.error}
                        mode={t.code}
                        onCancel={deleteControl.confirm.onCancel}
                        onConfirm={deleteControl.confirm.onConfirm}
                      />
                    )}
                  </div>
                );
              })}
            </TreeChildren>
          </Disclosure>
        );
      })}
    </div>
  );
};
