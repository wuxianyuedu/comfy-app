"use client";

import React from "react";
import { X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { SelectMenu } from "~/components/ui/select-menu";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { TreeChildren } from "~/components/ui/tree-rows";
import { isKeyIn } from "~/lib/keyboard";
import { cn } from "~/lib/utils";
import type { AdapterCandidate, AdapterSummary } from "../hooks/use-model-adapters";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { getWorkflowType } from "~/lib/workflow/workflow-types";
import { useAdapterNavModel } from "./use-adapter-nav-model";

function modeLabel(mode: string): string {
  return getWorkflowType(mode)?.label ?? mode;
}

function handleRovingKeyDown(
  e: React.KeyboardEvent<HTMLElement>,
  items: Array<string>,
  current: string,
  onSelect: (id: string) => void,
) {
  const idx = items.indexOf(current);
  if (idx === -1 || items.length === 0) {
    return;
  }
  let next = -1;
  if (isKeyIn(e.key, ["ArrowDown", "ArrowRight"])) {
    next = (idx + 1) % items.length;
  } else if (isKeyIn(e.key, ["ArrowUp", "ArrowLeft"])) {
    next = (idx - 1 + items.length) % items.length;
  } else if (isKeyIn(e.key, ["Home"])) {
    next = 0;
  } else if (isKeyIn(e.key, ["End"])) {
    next = items.length - 1;
  }
  if (next < 0) {
    return;
  }
  e.preventDefault();
  const nextId = items[next];
  if (nextId) {
    onSelect(nextId);
    const group = e.currentTarget.closest('[role="radiogroup"]');
    const nextEl = group?.querySelector<HTMLElement>(`[data-roving-id="${CSS.escape(nextId)}"]`);
    nextEl?.focus();
  }
}

const AdapterNavNotices = ({
  activeHidden,
  activeModel,
  empty,
}: {
  activeHidden: boolean;
  activeModel: string;
  empty: boolean;
}) => (
  <>
    {activeHidden && (
      <p className="text-warning-strong px-2 text-xs" role="status">
        当前模型「{activeModel}」已被筛选/搜索隐藏，右侧仍可继续编辑。
      </p>
    )}
    {empty && (
      <p className="text-ink-soft px-2 py-3 text-xs">没有匹配的模型，试试其他关键词或清除筛选。</p>
    )}
  </>
);

type AdapterModeTreeProps = {
  activeMode: string | null;
  availableModes: Array<{ code: string; label: string }>;
  draft: Array<RemoteModeAdapter>;
  modelName: string;
  modeNames: Array<string>;
  onAddMode: (mode: string) => void;
  onRemoveMode: (mode: string) => void;
  onSelectMode: (mode: string) => void;
  usedModes: Set<string>;
};

const AdapterModeTree = (props: AdapterModeTreeProps) => {
  const modeRoving =
    props.activeMode && props.modeNames.includes(props.activeMode)
      ? props.activeMode
      : (props.draft[0]?.mode ?? "");
  return (
    <TreeChildren className="flex flex-col gap-0.5" depth={2}>
      <div
        aria-label={`${props.modelName} 的模式`}
        className="flex flex-col gap-0.5"
        role="radiogroup"
      >
        {props.draft.map((a) => {
          const modeActive = (props.activeMode ?? props.draft[0]?.mode) === a.mode;
          return (
            <div className="inline-flex items-center gap-0.5" key={a.mode}>
              <Button
                aria-checked={modeActive}
                className={cn(
                  "h-auto min-w-0 flex-1 justify-start gap-1.5 rounded-lg px-2 py-1 text-xs font-medium",
                  modeActive
                    ? "u-selection text-ink hover:bg-subtle"
                    : "text-ink-muted hover:text-ink",
                )}
                data-mode={a.mode}
                data-roving-id={a.mode}
                onClick={() => {
                  props.onSelectMode(a.mode);
                }}
                onKeyDown={(e) => {
                  handleRovingKeyDown(e, props.modeNames, a.mode, props.onSelectMode);
                }}
                role="radio"
                tabIndex={a.mode === modeRoving ? 0 : -1}
                variant="ghost"
              >
                <span className="min-w-0 flex-1 truncate text-left">{modeLabel(a.mode)}</span>
                <span className="text-2xs shrink-0 font-mono opacity-60">{a.mode}</span>
              </Button>
              {/* 删除模式走二次确认：X 只记下「待删谁」。 */}
              <Button
                aria-label={`删除模式 ${modeLabel(a.mode)}`}
                className="text-ink-muted/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
                onClick={() => {
                  props.onRemoveMode(a.mode);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <X aria-hidden className="size-4" data-icon="inline-start" />
              </Button>
            </div>
          );
        })}
      </div>
      {/* 添加模式仍走工作流库同款的紧凑下拉：
          选中即挂一条模式行并切到它。 */}
      <SelectMenu
        aria-label="添加模式"
        className="w-full justify-start rounded-lg border-dashed px-2 py-1 text-xs"
        labels={Object.fromEntries(props.availableModes.map((t) => [t.code, t.label]))}
        onChange={(code) => {
          props.onAddMode(code);
          props.onSelectMode(code);
        }}
        options={props.availableModes
          .map((t) => t.code)
          .filter((code) => !props.usedModes.has(code))}
        placeholder="添加模式"
        value=""
      />
    </TreeChildren>
  );
};

/** 左栏的导航树：**模型 → 已选模式**两层。
 *
 *  第一层与模式契约的 `ModeContractModeNav` 同一形态（`Disclosure` + `TreeChildren`
 *  缩进引导线），第二层挂该模型 draft 里已配置的模式行 —— 选中哪条就编辑哪条。
 *  「支持的工坊模式」此前是右栏一排 chip（+ 删除 ✕ + 添加下拉），后来把它整排撤掉：
 *  模式是「这条模型的子项」，放进树里才不会与模型清单各说各话，右栏也就整块留给编辑卡。
 *  增删仍然都在这一层：模式行右侧 ✕ 走二次确认，添加走模型组末尾那条常驻下拉。 */
export const AdapterNav = ({
  activeMode,
  activeModel,
  candidates,
  draft,
  modelFilter = "all",
  modelSearch = "",
  modelSort = "name",
  onAddMode,
  onRemoveMode,
  onSelectMode,
  onSelectModel,
  sourceOf,
}: {
  /** 当前编辑的模式码（null = 未点选，回落 draft 第一份）。 */
  activeMode: string | null;
  /** 当前选中的模型名（null / 空串 = 未选）。 */
  activeModel: string;
  candidates: Array<AdapterCandidate>;
  /** 当前模型的适配器草稿（= 树里第二层的那些行）。 */
  draft: Array<RemoteModeAdapter>;
  modelFilter?: "all" | "unconfigured" | "official" | "cloud" | "override";
  modelSearch?: string;
  modelSort?: "name" | "modes" | "status";
  onAddMode: (mode: string) => void;
  onRemoveMode: (mode: string) => void;
  onSelectMode: (mode: string) => void;
  onSelectModel: (name: string) => void;
  /** 该模型的适配器概览（来自 summary）；无 = 没配过。 */
  sourceOf: (name: string) => AdapterSummary | undefined;
}) => {
  const {
    activeHidden,
    allModelNames,
    availableModes,
    categoryExpansion,
    groups,
    modeNames,
    modelRovingTarget,
    usedModes,
  } = useAdapterNavModel({
    activeModel,
    candidates,
    draft,
    modelFilter,
    modelSearch,
    modelSort,
    sourceOf,
  });

  return (
    /* 一排模型里只有一个能选中 —— 单选语义（`role="radiogroup"` / `radio`），
       与模式契约的模式清单同一条契约。 */
    <div aria-label="选择要配置的模型" className="flex flex-col gap-3" role="radiogroup">
      <AdapterNavNotices
        activeHidden={activeHidden}
        activeModel={activeModel}
        empty={groups.length === 0}
      />
      {groups.map((group) => {
        const open = categoryExpansion.isExpanded(group.kind);
        return (
          <Disclosure
            className="hover:text-ink gap-1 px-2 text-xs font-medium"
            key={group.kind}
            marker="caret"
            onOpenChange={() => {
              categoryExpansion.toggle(group.kind);
            }}
            open={open}
            trigger={
              <span className="text-ink-fainter min-w-0 flex-1 truncate" data-kind={group.kind}>
                {group.label}
              </span>
            }
          >
            <TreeChildren className="flex flex-col gap-0.5" depth={1}>
              {group.models.map((c) => {
                const active = activeModel === c.name;
                const configured = sourceOf(c.name);
                return (
                  <div className="flex flex-col gap-0.5" key={c.name}>
                    {/* 全名看全走 `TruncatedText` 基元（与列表 / 详情同一形态）。 */}
                    <Button
                      aria-checked={active}
                      className={cn(
                        "h-auto w-full justify-start gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium",
                        /* 选中态 = 一圈品牌色框。 */
                        active
                          ? "u-selection text-ink hover:bg-subtle"
                          : "text-ink-muted hover:text-ink",
                      )}
                      data-model={c.name}
                      data-roving-id={c.name}
                      onClick={() => {
                        onSelectModel(c.name);
                      }}
                      onKeyDown={(e) => {
                        handleRovingKeyDown(e, allModelNames, c.name, onSelectModel);
                      }}
                      role="radio"
                      tabIndex={c.name === modelRovingTarget ? 0 : -1}
                      variant="ghost"
                    >
                      <TruncatedText className="min-w-0 flex-1 truncate text-left">
                        {c.name}
                      </TruncatedText>
                      {(() => {
                        const modeCount = active ? draft.length : (configured?.modes.length ?? 0);
                        return modeCount > 0 ? (
                          <span
                            className={cn(
                              "text-2xs shrink-0",
                              active ? "text-primary-strong/70" : "text-ink-fainter",
                            )}
                          >
                            {modeCount} 个模式
                          </span>
                        ) : null;
                      })()}
                      {configured && (
                        <Hint
                          label={
                            configured.official && configured.cloud
                              ? "官方基线打底，本机云端同名模式覆盖"
                              : configured.official
                                ? "来自官方基线"
                                : "来自本机云端存档"
                          }
                        >
                          <span
                            className={cn(
                              "text-2xs flex shrink-0 items-center gap-1",
                              active ? "text-primary-strong/70" : "text-ink-fainter",
                            )}
                          >
                            {configured.official && <span>官方</span>}
                            {configured.cloud && <span>云端</span>}
                          </span>
                        </Hint>
                      )}
                    </Button>

                    {/* 第二层：这个模型已配置的模式。**只在选中的模型上展开** ——
                       未选中的模型折着，左栏才不会变成一屏两层的长树。 */}
                    {active && (
                      <AdapterModeTree
                        activeMode={activeMode}
                        availableModes={availableModes}
                        draft={draft}
                        modelName={c.name}
                        modeNames={modeNames}
                        onAddMode={onAddMode}
                        onRemoveMode={onRemoveMode}
                        onSelectMode={onSelectMode}
                        usedModes={usedModes}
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
