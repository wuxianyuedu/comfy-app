"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { SelectMenu } from "~/components/ui/select-menu";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { TreeChildren } from "~/components/ui/tree-rows";
import { isKeyIn } from "~/lib/keyboard";
import { normalizeNeedle } from "~/lib/list-filter";
import { cn } from "~/lib/utils";
import type { AdapterCandidate, AdapterSummary } from "../hooks/use-model-adapters";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { getWorkflowType, ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";

const MODEL_KIND_GROUPS: Array<{ kind: "image" | "video"; label: string }> = [
  { kind: "image", label: "图像" },
  { kind: "video", label: "视频" },
];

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

/** 左栏的导航树：**模型 → 已选模式**两层（ISSUE #5401）。
 *
 *  第一层与模式契约的 `ModeContractModeNav` 同一形态（`Disclosure` + `TreeChildren`
 *  缩进引导线），第二层挂该模型 draft 里已配置的模式行 —— 选中哪条就编辑哪条。
 *  「支持的工坊模式」此前是右栏一排 chip（+ 删除 ✕ + 添加下拉），#5401 把它整排撤掉：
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
  /* 类别 → 是否展开。**初始全部展开**（把每个类别先表一次态），收起是「先看
     别的类别」的临时动作，默认折着等于把当前模型藏起来。 */
  const q = normalizeNeedle(modelSearch);
  const filteredCandidates = useMemo(() => {
    return candidates.filter((c) => {
      const summary = sourceOf(c.name);
      const configured = Boolean(summary);
      if (modelFilter === "unconfigured" && configured) {
        return false;
      }
      if (modelFilter === "official" && !summary?.official) {
        return false;
      }
      if (modelFilter === "cloud" && !summary?.cloud) {
        return false;
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      if (modelFilter === "override" && !(summary?.official && summary?.cloud)) {
        return false;
      }
      if (!q) {
        return true;
      }
      const modeText = (summary?.modes ?? []).join(" ").toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        (c.baseUrl ?? "").toLowerCase().includes(q) ||
        modeText.includes(q)
      );
    });
  }, [candidates, modelFilter, q, sourceOf]);

  const groups = useMemo(
    () =>
      MODEL_KIND_GROUPS.map((group) => {
        const models = filteredCandidates.filter((c) => c.kind === group.kind);
        const sorted = [...models].sort((a, b) => {
          if (modelSort === "modes") {
            const ac = sourceOf(a.name)?.modes.length ?? 0;
            const bc = sourceOf(b.name)?.modes.length ?? 0;
            return bc - ac || a.name.localeCompare(b.name);
          }
          if (modelSort === "status") {
            const score = (name: string) => {
              const s = sourceOf(name);
              return s ? (s.official && s.cloud ? 3 : s.cloud ? 2 : 1) : 0;
            };
            return score(b.name) - score(a.name) || a.name.localeCompare(b.name);
          }
          return a.name.localeCompare(b.name);
        });
        return { ...group, models: sorted };
      }).filter((group) => group.models.length > 0),
    [filteredCandidates, modelSort, sourceOf],
  );
  const categoryExpansion = useExpansionSet(Object.fromEntries(groups.map((g) => [g.kind, true])));
  const groupKindsKey = groups.map((g) => g.kind).join("|");
  /* `groups` 与 `categoryExpansion` 都是逐渲染新引用 ⇒ 进依赖会让「搜索词变化时自动展开」
   * 变成「每渲染都展开一遍」（把用户手动收起又打开）。触发点仍是 `q` / 分组集合
   *（`groupKindsKey`），两个值经最新值 ref 读（ISSUE #6444，原先靠 `oxlint-disable`）。 */
  const latestRef = useRef({ categoryExpansion, groups });
  useEffect(() => {
    latestRef.current = { categoryExpansion, groups };
  });
  useEffect(() => {
    if (!q) {
      return;
    }
    const { categoryExpansion: expansion, groups: current } = latestRef.current;
    for (const g of current) {
      if (!expansion.isExpanded(g.kind)) {
        expansion.set(g.kind, true);
      }
    }
    // 只在搜索词变化时自动展开，避免覆盖用户手动收起。
  }, [q, groupKindsKey]);
  const allModelNames = useMemo(() => groups.flatMap((g) => g.models.map((m) => m.name)), [groups]);
  const modelRovingTarget =
    activeModel && allModelNames.includes(activeModel) ? activeModel : (allModelNames[0] ?? "");

  /* 可追加的模式（生成类，与契约编辑器同一口径）——「已经配过的」在这里过滤掉。
   * 类别也要对齐当前模型（#5897）：图片模型不该列出视频模式，反之亦然。 */
  const activeKind = candidates.find((c) => c.name === activeModel)?.kind ?? null;
  const availableModes = useMemo(
    () =>
      ALL_WORKFLOW_TYPES.filter(
        (t) => t.isGenerative && (activeKind === null || t.category === activeKind),
      ),
    [activeKind],
  );
  const usedModes = useMemo(() => new Set(draft.map((a) => a.mode)), [draft]);

  return (
    /* 一排模型里只有一个能选中 —— 单选语义（`role="radiogroup"` / `radio`），
       与模式契约的模式清单同一条契约。 */
    <div aria-label="选择要配置的模型" className="flex flex-col gap-3" role="radiogroup">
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
                        /* 选中态 = 一圈品牌色框（ISSUE #5405 第三轮 / #5454）。 */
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
                      <TreeChildren className="flex flex-col gap-0.5" depth={2}>
                        <div
                          aria-label={`${c.name} 的模式`}
                          className="flex flex-col gap-0.5"
                          role="radiogroup"
                        >
                          {draft.map((a) => {
                            const modeActive = (activeMode ?? draft[0]?.mode) === a.mode;
                            const modeNames = draft.map((d) => d.mode);
                            const modeRoving =
                              activeMode && modeNames.includes(activeMode)
                                ? activeMode
                                : (draft[0]?.mode ?? "");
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
                                    onSelectMode(a.mode);
                                  }}
                                  onKeyDown={(e) => {
                                    handleRovingKeyDown(e, modeNames, a.mode, onSelectMode);
                                  }}
                                  role="radio"
                                  tabIndex={a.mode === modeRoving ? 0 : -1}
                                  variant="ghost"
                                >
                                  <span className="min-w-0 flex-1 truncate text-left">
                                    {modeLabel(a.mode)}
                                  </span>
                                  <span className="text-2xs shrink-0 font-mono opacity-60">
                                    {a.mode}
                                  </span>
                                </Button>
                                {/* 删除模式走二次确认（#3622）：X 只记下「待删谁」。 */}
                                <Button
                                  aria-label={`删除模式 ${modeLabel(a.mode)}`}
                                  className="text-ink-muted/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
                                  onClick={() => {
                                    onRemoveMode(a.mode);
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
                        {/* 添加模式仍走工作流库同款的紧凑下拉（ISSUE #3741 / #5401）：
                            选中即挂一条模式行并切到它。 */}
                        <SelectMenu
                          aria-label="添加模式"
                          className="w-full justify-start rounded-lg border-dashed px-2 py-1 text-xs"
                          labels={Object.fromEntries(availableModes.map((t) => [t.code, t.label]))}
                          onChange={(code) => {
                            onAddMode(code);
                            onSelectMode(code);
                          }}
                          options={availableModes
                            .map((t) => t.code)
                            .filter((code) => !usedModes.has(code))}
                          placeholder="添加模式"
                          value=""
                        />
                      </TreeChildren>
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
