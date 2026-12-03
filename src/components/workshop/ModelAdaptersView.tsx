"use client";

// ── 「模型适配」**视图**（规范 §17.2 第③层：只渲染 + 上抛）。项目无关的配置面（此前是弹窗）：给每条远端模型 × 每种工坊模式配输入/输出适配器
//（统一输入清单见 lib/workshop/model-mode-contract.ts，产物按 outputField 提取）。只管**模型适配**（接口级）；模式级的「模式契约」是并列独立视图
//（`mode-contract/ModeContractView.tsx`），两处读写同一份注册表。（ISSUE #1423 改版：选中态走 `ui/select-chip`，根因与修法见其文件头。）
// ISSUE #3622 改版：① 模型清单收成左侧树形页签（图像 / 视频分组、已配的模型标「已配」），
// 与模式契约的 `ModeContractModeNav` 同一形态；② 同一时刻只显示一个模式的编辑卡，
// 模式 chip 即切换页签；③ 删除模式走二次确认。
// ISSUE #3631：端点路径整格撤出本页 —— 它是模型级配置，与模式无关，且已在
// 「设置 → 远程模型」的接口端点下拉配置过（#3656）；本页只管字段映射与产物提取。
// ISSUE #5401：左栏收成**一棵树**（模型 → 已选模式），「支持的工坊模式」不再是右栏
// 一排 chip —— 平铺 chip 把右栏顶掉一截、且与模型树各说各话；现在模型行下面直接挂它的
// 模式行，选中哪条就编辑哪条，注入与新建都落在这一处（点模式行 = 切到它的编辑卡）。

import React from "react";
import { useTRPCClient } from "~/trpc/react";

import { downloadJson, readFileAsText } from "~/lib/browser-io";
import { isRecord } from "~/lib/is-record";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { isKeyIn } from "~/lib/keyboard";
import { textHandler } from "~/lib/form-props";
import { normalizeNeedle } from "~/lib/list-filter";
import {
  WORKSHOP_INPUT_TYPES,
  isWorkshopInputType,
  parseRemoteModeAdapters,
  readFieldPath,
  workshopInputLabel,
} from "~/lib/workshop/remote-model-adapter";
import type {
  AdapterConstantValue,
  RemoteModeAdapter,
  WorkshopInputType,
} from "~/lib/workshop/remote-model-adapter";
import {
  adapterInputsFromContract,
  expandContractInputs,
  modeContractInputIdLabel,
  type ModeContract,
} from "~/lib/workshop/model-mode-contract";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";

import { ALL_WORKFLOW_TYPES, getWorkflowType } from "~/lib/workflow/workflow-types";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import { Skeleton } from "~/components/ui/skeleton";
import { Disclosure } from "~/components/ui/disclosure";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { Hint } from "~/components/ui/hint";
import { WorkspaceFrame } from "~/components/studio/ViewContainer";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";
import { SelectMenu } from "~/components/ui/select-menu";
import { PageHeader } from "~/components/ui/page-header";
import { SectionLabel } from "~/components/ui/section-label";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { TreeChildren } from "~/components/ui/tree-rows";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { cn } from "~/lib/utils";
import {
  useModelAdapters,
  type AdapterCandidate,
  type AdapterSummary,
} from "./hooks/use-model-adapters";

/** 左栏模型树的分组（候选只有 image / video 两类；chat 不参与工坊生图视频）。 */
const MODEL_KIND_GROUPS: Array<{ kind: "image" | "video"; label: string }> = [
  { kind: "image", label: "图像" },
  { kind: "video", label: "视频" },
];

function modeLabel(mode: string): string {
  return getWorkflowType(mode)?.label ?? mode;
}

/** 键值对形式的字段标签：中文名 + 机器 id 上标。
 *
 * id 是 `text-2xs` 且 `font-mono` —— 它**不是给读的文案**，是给「代码 / 日志 /
 * 配置里对得上」的记号，所以允许比正文小一档。中文名本身必须落在
 * `text-xs`(12px) 及以上，此前这里整条是 10px。 */
function FieldLabelRow({ label, id }: { id?: string; label: string }) {
  return (
    <span className="text-ink/80 text-xs font-medium">
      {label}
      {id !== undefined && id !== "" && (
        <span className="text-muted-foreground/60 text-2xs ml-1 font-mono">{id}</span>
      )}
    </span>
  );
}

/** 输入映射的一行：统一输入类型 → 请求体字段名。
 *
 * 三格 + 一枚删除按钮。此前它是一行里塞 SelectMenu / 箭头 / input / ✕ 四件，
 * 且全部 10–11px；现在每一格按自己的角色取档（下拉与输入框 12px，箭头弱化）。 */
function InputMappingRow({
  mode,
  row,
  index,
  onChange,
  onRemove,
  error,
}: {
  error?: InputRowError;
  index: number;
  mode: string;
  onChange: (next: { field: string; type: WorkshopInputType }) => void;
  onRemove: () => void;
  row: { field: string; type: WorkshopInputType };
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <SelectMenu
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行统一输入类型`}
          className={cn("w-52 shrink-0 text-xs", error?.type && "border-destructive/60")}
          labels={Object.fromEntries(
            WORKSHOP_INPUT_TYPES.map((t) => [t.type, `${workshopInputLabel(t.type)}（${t.type}）`]),
          )}
          onChange={(value) => {
            if (isWorkshopInputType(value)) {
              onChange({
                type: value,
                field: row.field,
              });
            }
          }}
          options={WORKSHOP_INPUT_TYPES.map((t) => t.type)}
          value={row.type}
        />
        <span aria-hidden className="text-muted-foreground/50 shrink-0 text-xs">
          →
        </span>
        <input
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行的请求体字段名`}
          className={cn(
            "border-border bg-bg focus:border-primary min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none",
            error?.field && "border-destructive/60",
          )}
          onChange={(event) => {
            onChange({ type: row.type, field: event.target.value });
          }}
          placeholder="请求体字段名"
          value={row.field}
        />
        <Button
          aria-label={`删除第 ${index + 1} 行输入映射`}
          className="text-muted-foreground/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          ✕
        </Button>
      </div>
      {(error?.type || error?.field) && (
        <p className="text-destructive text-2xs pl-1">
          {[error.type, error.field].filter(Boolean).join("；")}
        </p>
      )}
    </div>
  );
}

type ConstantKind = "string" | "number" | "boolean" | "null" | "json";

function constantKindOf(value: AdapterConstantValue): ConstantKind {
  if (value === null) return "null";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  if (typeof value === "string") return "string";
  return "json";
}

function constantValueText(value: AdapterConstantValue, kind: ConstantKind): string {
  if (kind === "null") return "null";
  if (kind === "json") return JSON.stringify(value);
  return String(value);
}

function parseConstantValue(text: string, kind: ConstantKind): AdapterConstantValue {
  if (kind === "string") return text;
  if (kind === "null") return null;
  if (kind === "boolean") return text === "true";
  if (kind === "number") {
    const n = Number(text);
    return Number.isFinite(n) ? n : 0;
  }
  try {
    return JSON.parse(text) as AdapterConstantValue;
  } catch {
    return text;
  }
}

type ConstantRowError = { field?: string; value?: string };

function validateAdapterConstants(adapter: RemoteModeAdapter): Array<ConstantRowError | undefined> {
  const rows = adapter.constants ?? [];
  const counts = new Map<string, number>();
  for (const row of rows) {
    const f = row.field.trim();
    if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  return rows.map((row) => {
    const err: ConstantRowError = {};
    const f = row.field.trim();
    if (!f) err.field = "字段名不能为空";
    else if ((counts.get(f) ?? 0) > 1) err.field = "字段名重复";
    return Object.keys(err).length > 0 ? err : undefined;
  });
}

function hasConstantErrors(adapter: RemoteModeAdapter): boolean {
  return validateAdapterConstants(adapter).some(Boolean);
}

/** 固定值的一行（#3590/#5765）：请求体字段名 → 每次请求原样带上的值。 */
function ConstantRow({
  mode,
  row,
  index,
  onChange,
  onRemove,
  error,
}: {
  error?: ConstantRowError;
  index: number;
  mode: string;
  onChange: (next: { field: string; value: AdapterConstantValue }) => void;
  onRemove: () => void;
  row: { field: string; value: AdapterConstantValue };
}) {
  const kind = constantKindOf(row.value);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值的请求体字段名`}
          className={cn(
            "border-border bg-bg focus:border-primary w-36 shrink-0 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none",
            error?.field && "border-destructive/60",
          )}
          onChange={(event) => {
            onChange({ field: event.target.value, value: row.value });
          }}
          placeholder="请求体字段名"
          value={row.field}
        />
        <NativeSelect
          aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值类型`}
          className="w-24 shrink-0"
          onChange={(e) => {
            const nextKind = e.target.value as ConstantKind;
            const defaults: Record<ConstantKind, AdapterConstantValue> = {
              string: "",
              number: 0,
              boolean: false,
              null: null,
              json: {},
            };
            onChange({ field: row.field, value: defaults[nextKind] });
          }}
          size="sm"
          value={kind}
        >
          <NativeSelectOption value="string">字符串</NativeSelectOption>
          <NativeSelectOption value="number">数字</NativeSelectOption>
          <NativeSelectOption value="boolean">布尔</NativeSelectOption>
          <NativeSelectOption value="null">null</NativeSelectOption>
          <NativeSelectOption value="json">JSON</NativeSelectOption>
        </NativeSelect>
        <span aria-hidden className="text-muted-foreground/50 shrink-0 text-xs">
          =
        </span>
        {kind === "boolean" ? (
          <NativeSelect
            aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值的取值`}
            className="min-w-0 flex-1"
            onChange={(e) => {
              onChange({ field: row.field, value: e.target.value === "true" });
            }}
            size="sm"
            value={String(row.value)}
          >
            <NativeSelectOption value="true">true</NativeSelectOption>
            <NativeSelectOption value="false">false</NativeSelectOption>
          </NativeSelect>
        ) : kind === "null" ? (
          <span className="text-muted-foreground min-w-0 flex-1 px-2 text-xs">null</span>
        ) : (
          <input
            aria-label={`${modeLabel(mode)} 第 ${index + 1} 行固定值的取值`}
            className="border-border bg-bg focus:border-primary min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none"
            onChange={(event) => {
              onChange({ field: row.field, value: parseConstantValue(event.target.value, kind) });
            }}
            placeholder={kind === "number" ? "20" : kind === "json" ? '{"key":"value"}' : "固定值"}
            value={constantValueText(row.value, kind)}
          />
        )}
        <Button
          aria-label={`删除第 ${index + 1} 行固定值`}
          className="text-muted-foreground/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          ✕
        </Button>
      </div>
      {(error?.field || error?.value) && (
        <p className="text-destructive text-2xs pl-1">
          {[error.field, error.value].filter(Boolean).join("；")}
        </p>
      )}
    </div>
  );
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
  if (isKeyIn(e.key, ["ArrowDown", "ArrowRight"])) next = (idx + 1) % items.length;
  else if (isKeyIn(e.key, ["ArrowUp", "ArrowLeft"])) next = (idx - 1 + items.length) % items.length;
  else if (isKeyIn(e.key, ["Home"])) next = 0;
  else if (isKeyIn(e.key, ["End"])) next = items.length - 1;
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
function AdapterNav({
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
}) {
  /* 类别 → 是否展开。**初始全部展开**（把每个类别先表一次态），收起是「先看
     别的类别」的临时动作，默认折着等于把当前模型藏起来。 */
  const q = normalizeNeedle(modelSearch);
  const filteredCandidates = React.useMemo(() => {
    return candidates.filter((c) => {
      const summary = sourceOf(c.name);
      const configured = Boolean(summary);
      if (modelFilter === "unconfigured" && configured) return false;
      if (modelFilter === "official" && !summary?.official) return false;
      if (modelFilter === "cloud" && !summary?.cloud) return false;
      if (modelFilter === "override" && !(summary?.official && summary?.cloud)) return false;
      if (!q) return true;
      const modeText = (summary?.modes ?? []).join(" ").toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        (c.baseUrl ?? "").toLowerCase().includes(q) ||
        modeText.includes(q)
      );
    });
  }, [candidates, modelFilter, q, sourceOf]);

  const groups = React.useMemo(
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
  React.useEffect(() => {
    if (!q) return;
    for (const g of groups) {
      if (!categoryExpansion.isExpanded(g.kind)) categoryExpansion.set(g.kind, true);
    }
    // 只在搜索词变化时自动展开，避免覆盖用户手动收起。
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- categoryExpansion 身份随 map 变化，用 groupKindsKey 稳定
  }, [q, groupKindsKey]);
  const allModelNames = React.useMemo(
    () => groups.flatMap((g) => g.models.map((m) => m.name)),
    [groups],
  );
  const modelRovingTarget =
    activeModel && allModelNames.includes(activeModel) ? activeModel : (allModelNames[0] ?? "");

  /* 可追加的模式（生成类，与契约编辑器同一口径）——「已经配过的」在这里过滤掉。 */
  const availableModes = React.useMemo(() => ALL_WORKFLOW_TYPES.filter((t) => t.isGenerative), []);
  const usedModes = React.useMemo(() => new Set(draft.map((a) => a.mode)), [draft]);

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
                    {/* 全名悬停提示走 `ui/hint`（P82：原生 title= 不走）——行名
                       truncate 后看不全，Hover 看全名是这一行的显性需求。 */}
                    <Hint label={c.name}>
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
                        <span className="min-w-0 flex-1 truncate text-left">{c.name}</span>
                        {(() => {
                          const modeCount = active ? draft.length : (configured?.modes.length ?? 0);
                          return modeCount > 0 ? (
                            <span
                              className={cn(
                                "text-2xs shrink-0",
                                active ? "text-primary/70" : "text-ink-fainter",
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
                                active ? "text-primary/70" : "text-ink-fainter",
                              )}
                            >
                              {configured.official && <span>官方</span>}
                              {configured.cloud && <span>云端</span>}
                            </span>
                          </Hint>
                        )}
                      </Button>
                    </Hint>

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
                                {/* 删除模式走二次确认（#3622）：✕ 只记下「待删谁」。 */}
                                <Button
                                  aria-label={`删除模式 ${modeLabel(a.mode)}`}
                                  className="text-muted-foreground/60 hover:text-danger-strong shrink-0 hover:bg-transparent"
                                  onClick={() => {
                                    onRemoveMode(a.mode);
                                  }}
                                  size="icon-xs"
                                  variant="ghost"
                                >
                                  ✕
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
                            .filter((c) => !usedModes.has(c))}
                          placeholder="＋ 添加模式"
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
}

type InputRowError = { field?: string; type?: string };

function validateAdapterInputs(adapter: RemoteModeAdapter): Array<InputRowError> {
  const typeCounts = new Map<string, number>();
  const fieldCounts = new Map<string, number>();
  for (const row of adapter.inputs) {
    typeCounts.set(row.type, (typeCounts.get(row.type) ?? 0) + 1);
    const f = row.field.trim();
    if (f) fieldCounts.set(f, (fieldCounts.get(f) ?? 0) + 1);
  }
  return adapter.inputs.map((row) => {
    const err: InputRowError = {};
    const f = row.field.trim();
    if (!f) err.field = "请求体字段名不能为空";
    else if ((fieldCounts.get(f) ?? 0) > 1) err.field = "请求体字段名重复";
    if ((typeCounts.get(row.type) ?? 0) > 1) err.type = "该统一输入已映射";
    return err;
  });
}

function hasAdapterRowErrors(adapter: RemoteModeAdapter): boolean {
  return validateAdapterInputs(adapter).some((e) => e.field || e.type);
}

function AdapterTestPanel({
  modelName,
  onPreview,
  onTest,
}: {
  modelName: string;
  onPreview: () => Promise<
    | { ok: true; row: { body?: unknown; endpoint?: string; status?: number | null } }
    | { error: string; ok: false }
  >;
  onTest: () => Promise<
    | {
        endpoint: string | null;
        extracted: string | null;
        kind: "image" | "video";
        ok: true;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | {
        endpoint: string | null;
        error: string;
        errorKind: string;
        ok: false;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
  >;
}) {
  const [previewing, setPreviewing] = React.useState(false);
  const [previewResult, setPreviewResult] = React.useState<
    { body: unknown; endpoint?: string; ok: true } | { error: string; ok: false } | null
  >(null);
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<
    | {
        endpoint: string | null;
        extracted: string | null;
        kind: "image" | "video";
        ok: true;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | {
        endpoint: string | null;
        error: string;
        errorKind: string;
        ok: false;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | null
  >(null);
  return (
    <div className="mt-4">
      <SectionLabel hint="预览不发请求；测试会向上游发一次最小请求，不写历史/不落正式产物">
        联调测试 / 请求预览
      </SectionLabel>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="px-3 py-1.5 text-xs"
          disabled={previewing || !modelName}
          onClick={() => {
            void (async () => {
              setPreviewing(true);
              try {
                const res = await onPreview();
                if (res.ok)
                  setPreviewResult({ body: res.row.body, endpoint: res.row.endpoint, ok: true });
                else setPreviewResult({ error: res.error, ok: false });
              } catch (error) {
                setPreviewResult({
                  error: error instanceof Error ? error.message : "预览失败",
                  ok: false,
                });
              } finally {
                setPreviewing(false);
              }
            })();
          }}
          variant="outline"
        >
          {previewing ? "预览中…" : "预览请求体"}
        </Button>
        <Button
          className="px-3 py-1.5 text-xs"
          disabled={testing || !modelName}
          onClick={() => {
            void (async () => {
              setTesting(true);
              setTestResult(null);
              try {
                setTestResult(await onTest());
              } catch (error) {
                setTestResult({
                  endpoint: null,
                  error: error instanceof Error ? error.message : "测试失败",
                  errorKind: "端点",
                  ok: false,
                  requestBody: null,
                  response: null,
                  status: null,
                });
              } finally {
                setTesting(false);
              }
            })();
          }}
          variant="outline"
        >
          {testing ? "测试中…" : "测试适配器"}
        </Button>
        {previewResult?.ok && (
          <span className="text-muted-foreground text-2xs truncate">{previewResult.endpoint}</span>
        )}
      </div>
      {previewResult && (
        <pre
          className={cn(
            "mt-2 max-h-48 overflow-auto rounded-lg px-3 py-2 text-xs whitespace-pre-wrap",
            previewResult.ok ? "bg-surface-2 text-ink" : "bg-destructive/10 text-destructive",
          )}
        >
          {previewResult.ok ? JSON.stringify(previewResult.body, null, 2) : previewResult.error}
        </pre>
      )}
      {testResult && (
        <div
          className={cn(
            "mt-2 flex flex-col gap-2 rounded-lg px-3 py-2 text-xs",
            testResult.ok
              ? "bg-success/10 text-success-strong"
              : "bg-destructive/10 text-destructive",
          )}
        >
          <p className="font-medium">
            {testResult.ok
              ? `测试通过（${testResult.status ?? "?"}）`
              : `测试失败：${testResult.errorKind}`}
          </p>
          {!testResult.ok && <p>{testResult.error}</p>}
          <p className="text-muted-foreground">端点：{testResult.endpoint ?? EMPTY_PLACEHOLDER}</p>
          <p className="text-muted-foreground">状态：{testResult.status ?? EMPTY_PLACEHOLDER}</p>
          {testResult.extracted && <p className="break-all">提取结果：{testResult.extracted}</p>}
          <Disclosure className="cursor-pointer" panelClassName="mt-1" trigger="请求体 / 响应">
            <pre className="bg-surface-2 text-ink max-h-48 overflow-auto rounded p-2 whitespace-pre-wrap">
              {JSON.stringify(
                { requestBody: testResult.requestBody, response: testResult.response },
                null,
                2,
              )}
            </pre>
          </Disclosure>
        </div>
      )}
    </div>
  );
}

function SampleResponsePreview({
  modeLabelText,
  outputField,
  onPickPath,
}: {
  modeLabelText: string;
  onPickPath: (path: string) => void;
  outputField: string;
}) {
  const [sampleJson, setSampleJson] = React.useState("");
  const samplePreview = React.useMemo(() => {
    if (!sampleJson.trim()) return null;
    try {
      const parsed = JSON.parse(sampleJson) as unknown;
      const path = outputField.trim();
      const value = path ? readFieldPath(parsed, path) : undefined;
      return { hasPath: Boolean(path), ok: true as const, parsed, value };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "JSON 解析失败",
        ok: false as const,
      };
    }
  }, [sampleJson, outputField]);
  const samplePaths = React.useMemo(() => {
    if (!samplePreview?.ok) return [];
    const out: Array<string> = [];
    const walk = (v: unknown, prefix: string, depth: number) => {
      if (depth > 4 || out.length >= 30) return;
      if (Array.isArray(v)) {
        v.slice(0, 8).forEach((item, i) =>
          walk(item, prefix ? `${prefix}.${i}` : String(i), depth + 1),
        );
        return;
      }
      if (isRecord(v)) {
        for (const [k, val] of Object.entries(v)) {
          const pth = prefix ? `${prefix}.${k}` : k;
          out.push(pth);
          walk(val, pth, depth + 1);
          if (out.length >= 30) return;
        }
      }
    };
    walk(samplePreview.parsed, "", 0);
    return out;
  }, [samplePreview]);
  return (
    <div className="mt-4">
      <SectionLabel hint="粘贴样例响应 JSON，实时验证产物字段路径；不产生真实请求">
        样例响应预览
      </SectionLabel>
      <Textarea
        aria-label={`${modeLabelText} 样例响应 JSON`}
        className="min-h-24 font-mono text-xs"
        onChange={textHandler(setSampleJson)}
        placeholder='{"data":[{"url":"..."}]}'
        value={sampleJson}
      />
      {samplePreview && (
        <div className="mt-2 flex flex-col gap-2">
          <p
            className={cn(
              "rounded-lg px-3 py-2 text-xs",
              samplePreview.ok
                ? samplePreview.hasPath &&
                  samplePreview.value !== null &&
                  samplePreview.value !== undefined
                  ? "bg-success/10 text-success-strong"
                  : "bg-warning/10 text-warning-strong"
                : "bg-destructive/10 text-destructive",
            )}
          >
            {samplePreview.ok
              ? samplePreview.hasPath
                ? samplePreview.value === null || samplePreview.value === undefined
                  ? "未命中该路径"
                  : `命中：${typeof samplePreview.value === "string" ? samplePreview.value : JSON.stringify(samplePreview.value)}`
                : "请填写产物字段路径后再验证"
              : `JSON 解析失败：${samplePreview.error}`}
          </p>
          {samplePreview.ok && samplePaths.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {samplePaths.map((pth) => (
                <Button
                  className="h-auto rounded px-1.5 py-0.5 font-mono text-[11px]"
                  key={pth}
                  onClick={() => onPickPath(pth)}
                  size="xs"
                  variant="ghost"
                >
                  {pth}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 当前选中模式的适配编辑卡：输入映射 + 固定值 + 产物字段路径。
 *  端点路径不在这页（#3631）—— 模型级端点在「设置 → 远程模型」的接口端点下拉。 */
function AdapterCard({
  adapter,
  contract,
  modelName,
  onChange,
  onPreview,
  onTest,
}: {
  adapter: RemoteModeAdapter;
  contract: ModeContract;
  modelName: string;
  onChange: (updater: (a: RemoteModeAdapter) => RemoteModeAdapter) => void;
  onPreview: () => Promise<
    | { ok: true; row: { body?: unknown; endpoint?: string; status?: number | null } }
    | { error: string; ok: false }
  >;
  onTest: () => Promise<
    | {
        endpoint: string | null;
        extracted: string | null;
        kind: "image" | "video";
        ok: true;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
    | {
        endpoint: string | null;
        error: string;
        errorKind: string;
        ok: false;
        requestBody: unknown;
        response: unknown;
        status: number | null;
      }
  >;
}) {
  const update = onChange;
  const inputErrors = React.useMemo(() => validateAdapterInputs(adapter), [adapter]);
  const availableInputTypes = React.useMemo(
    () => WORKSHOP_INPUT_TYPES.filter((t) => !adapter.inputs.some((r) => r.type === t.type)),
    [adapter.inputs],
  );
  const contractCoverage = React.useMemo(() => {
    const entries = expandContractInputs(contract);
    return entries.map((entry) => {
      const mappable = entry.types.length > 0;
      const mapped = mappable && entry.types.some((t) => adapter.inputs.some((r) => r.type === t));
      return {
        ...entry,
        mappable,
        mapped,
        label: modeContractInputIdLabel(entry.id, contract.customInputs),
      };
    });
  }, [adapter.inputs, contract]);
  const missingRequired = contractCoverage.filter((c) => c.required && c.mappable && !c.mapped);
  const unmappable = contractCoverage.filter((c) => !c.mappable);
  return (
    <section className="border-border bg-surface mt-4 rounded-xl border p-4">
      <div className="border-border mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b pb-2">
        <h4 className="text-ink text-sm font-semibold">
          {modeLabel(adapter.mode)}
          <span className="text-muted-foreground/60 text-2xs ml-1.5 font-mono">{adapter.mode}</span>
        </h4>
        <span className="text-muted-foreground text-xs">
          产物：
          {getWorkflowType(adapter.mode)?.category === "video" ? "视频（video）" : "图片（image）"}
        </span>
      </div>

      <div className="border-border mb-4 rounded-lg border p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-ink text-xs font-medium">契约覆盖</span>
          <Button
            className="px-2 py-1 text-xs"
            onClick={() => {
              const defaults = adapterInputsFromContract(contract);
              update((x) => {
                const existing = new Set(x.inputs.map((r) => r.type));
                const toAdd = defaults.filter((r) => !existing.has(r.type));
                return toAdd.length ? { ...x, inputs: [...x.inputs, ...toAdd] } : x;
              });
            }}
            size="xs"
            variant="outline"
          >
            按契约补齐缺失映射
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          {contractCoverage.map((c) => (
            <div className="flex items-center justify-between gap-2 text-xs" key={c.id}>
              <span className="min-w-0 truncate">
                {c.label}
                <span
                  className={cn("ml-1", c.required ? "text-destructive" : "text-muted-foreground")}
                >
                  {c.required ? "必填" : "可选"}
                </span>
              </span>
              <span
                className={cn(
                  "shrink-0",
                  c.mappable
                    ? c.mapped
                      ? "text-success-strong"
                      : c.required
                        ? "text-destructive"
                        : "text-warning-strong"
                    : "text-muted-foreground",
                )}
              >
                {c.mappable ? (c.mapped ? "已映射" : "未映射") : "仅本地工作流可用"}
              </span>
            </div>
          ))}
        </div>
        {missingRequired.length > 0 && (
          <p className="text-destructive mt-2 text-xs font-medium">
            {missingRequired.map((c) => `必填口 ${c.id} 未映射`).join("；")}；保存前请补齐。
          </p>
        )}
        {unmappable.length > 0 && (
          <p className="text-muted-foreground text-2xs mt-2">
            {unmappable.length} 个自定义/非远端口仅本地工作流可用。
          </p>
        )}
      </div>

      <div className="mt-1">
        <SectionLabel hint="每行把一种统一输入映射到该接口的请求字段">输入映射</SectionLabel>
        <div className="flex flex-col gap-2">
          {adapter.inputs.map((row, i) => (
            <InputMappingRow
              error={inputErrors[i]}
              index={i}
              key={`${adapter.mode}-${row.type}-${i}`}
              mode={adapter.mode}
              onChange={(next) => {
                update((x) => ({ ...x, inputs: x.inputs.map((r, j) => (j === i ? next : r)) }));
              }}
              onRemove={() => {
                update((x) => ({ ...x, inputs: x.inputs.filter((_, j) => j !== i) }));
              }}
              row={row}
            />
          ))}
          <SelectChip
            className="self-start px-2.5 py-1 text-xs"
            disabled={availableInputTypes.length === 0}
            onClick={() => {
              const next = availableInputTypes[0];
              if (!next) {
                return;
              }
              update((x) => ({
                ...x,
                inputs: [...x.inputs, { type: next.type, field: next.type }],
              }));
            }}
            selected={false}
            shape="dashed"
          >
            ＋ 添加输入映射
          </SelectChip>
          {availableInputTypes.length === 0 && (
            <p className="text-muted-foreground text-2xs">没有可添加的统一输入类型</p>
          )}
        </div>
      </div>

      {/* 固定值字段（#3590/#5765）：不是用户输入、每次请求都带上的键值。 */}
      <div className="mt-4">
        <SectionLabel hint="每次请求都原样带上的请求体键值（接口必填的固定参数写这里）">
          固定值
        </SectionLabel>
        <div className="flex flex-col gap-2">
          {(adapter.constants ?? []).map((row, i) => (
            <ConstantRow
              error={validateAdapterConstants(adapter)[i]}
              index={i}
              key={`${adapter.mode}-const-${i}`}
              mode={adapter.mode}
              onChange={(next) => {
                update((x) => ({
                  ...x,
                  constants: (x.constants ?? []).map((r, j) => (j === i ? next : r)),
                }));
              }}
              onRemove={() => {
                update((x) => ({
                  ...x,
                  constants: (x.constants ?? []).filter((_, j) => j !== i),
                }));
              }}
              row={row}
            />
          ))}
          <SelectChip
            className="self-start px-2.5 py-1 text-xs"
            onClick={() => {
              update((x) => ({
                ...x,
                constants: [...(x.constants ?? []), { field: "", value: "" }],
              }));
            }}
            selected={false}
            shape="dashed"
          >
            ＋ 添加固定值
          </SelectChip>
        </div>
      </div>

      <AdapterTestPanel modelName={modelName} onPreview={onPreview} onTest={onTest} />

      <SampleResponsePreview
        modeLabelText={modeLabel(adapter.mode)}
        onPickPath={(p) => update((x) => ({ ...x, outputField: p }))}
        outputField={adapter.outputField}
      />

      <FormField
        /* 「通用提取」说清楚找哪些字段（#3622）：留空不该是一句黑话。 */
        hint="留空走通用提取：按 url / image_url / video_url / download_url 等常见字段名在响应里自动搜索（b64_json 等载荷转成 data URL）；视频响应还会认 id / task_id / video_id 等任务键，命中后进轮询。"
        id={`adapter-output-${adapter.mode}`}
        label={<FieldLabelRow id="响应 JSON 内，如 url / data.0.url" label="产物字段路径" />}
        labelClassName="mt-4 mb-1.5"
      >
        {(a11y) => (
          <input
            {...a11y}
            className="border-border bg-bg focus:border-primary w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none"
            onChange={(event) => {
              update((x) => ({ ...x, outputField: event.target.value }));
            }}
            placeholder="url"
            value={adapter.outputField}
          />
        )}
      </FormField>
    </section>
  );
}

function useAdapterValidation(
  draft: Array<RemoteModeAdapter>,
  savedBaseline: Array<RemoteModeAdapter>,
  modeContracts: ReturnType<typeof useModeContracts>,
) {
  const officialDiff = React.useMemo(() => {
    const baseByMode = new Map(savedBaseline.map((a) => [a.mode, a]));
    const draftByMode = new Map(draft.map((a) => [a.mode, a]));
    return {
      added: draft.filter((a) => !baseByMode.has(a.mode)).map((a) => a.mode),
      changed: draft
        .filter((a) => {
          const base = baseByMode.get(a.mode);
          return base ? JSON.stringify(base) !== JSON.stringify(a) : false;
        })
        .map((a) => a.mode),
      removed: savedBaseline.filter((a) => !draftByMode.has(a.mode)).map((a) => a.mode),
    };
  }, [draft, savedBaseline]);
  const hasRowErrors = React.useMemo(
    () => draft.some((a) => hasAdapterRowErrors(a) || hasConstantErrors(a)),
    [draft],
  );
  const hasRequiredMissing = React.useMemo(
    () =>
      draft.some((a) => {
        const c = effectiveModeContract(
          a.mode,
          modeContracts.contracts,
          modeContracts.configured,
        ).contract;
        return expandContractInputs(c).some(
          (e) =>
            e.required &&
            e.types.length > 0 &&
            !e.types.some((t) => a.inputs.some((r) => r.type === t)),
        );
      }),
    [draft, modeContracts],
  );
  return { officialDiff, hasRowErrors, hasRequiredMissing };
}

function ModelAdapterActionBar(props: {
  current: RemoteModeAdapter | null;
  dirty: boolean;
  exportJson: (scope: "current" | "all") => void;
  handleImportFile: (file: File) => Promise<void>;
  hasRequiredMissing: boolean;
  hasRowErrors: boolean;
  importInputRef: React.RefObject<HTMLInputElement | null>;
  officialEditable: boolean;
  officialSaving: boolean;
  reset: () => void;
  save: () => Promise<boolean>;
  saving: boolean;
  selectedModel: string;
  setCopyOpen: (v: boolean) => void;
  setPendingOfficial: (v: boolean) => void;
}) {
  const {
    current,
    dirty,
    exportJson,
    handleImportFile,
    hasRequiredMissing,
    hasRowErrors,
    importInputRef,
    officialEditable,
    officialSaving,
    reset,
    save,
    saving,
    selectedModel,
    setCopyOpen,
    setPendingOfficial,
  } = props;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
      {dirty && (
        <span className="text-warning-strong mr-auto text-xs font-medium">有未保存改动</span>
      )}
      <input
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.currentTarget.value = "";
        }}
        ref={importInputRef}
        type="file"
      />
      <Button
        className="h-auto px-4 py-2"
        disabled={!selectedModel}
        onClick={() => exportJson("current")}
        variant="outline"
      >
        导出 JSON
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={!selectedModel}
        onClick={() => importInputRef.current?.click()}
        variant="outline"
      >
        导入 JSON
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={!current}
        onClick={() => {
          setCopyOpen(true);
        }}
        variant="outline"
      >
        复制到…
      </Button>
      {/* 保存为官方预制（ISSUE #5401/#5767）：开发期把当前草稿写进入库基线，
                      与「保存适配器」（落 DB = 云端用户存档）并列成两档。正式包里
                      没有源码基线，服务端按 isDevCheckout 藏起这颗按钮 —— 藏与写
                      同一条判据，不会出现「按钮在、点了却报错」。 */}
      {officialEditable && (
        <Button
          className="h-auto px-4 py-2"
          disabled={officialSaving || saving}
          onClick={() => {
            setPendingOfficial(true);
          }}
          variant="outline"
        >
          {officialSaving ? "写入中…" : "保存为官方预制"}
        </Button>
      )}
      <Button
        className="h-auto px-4 py-2"
        disabled={saving}
        onClick={() => {
          reset();
        }}
        variant="outline"
      >
        还原默认
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={saving || !dirty || hasRowErrors || hasRequiredMissing}
        onClick={() => {
          void save();
        }}
        variant="primary-solid"
      >
        {saving ? "保存中…" : "保存适配器"}
      </Button>
    </div>
  );
}

function ModelAdapterOverlays(props: {
  activeModeSetter: (m: string | null) => void;
  availableModes: Array<{ code: string; label: string }>;
  cancelPending: () => void;
  candidates: Array<{ name: string }>;
  copyBusy: boolean;
  copyOpen: boolean;
  copyReport: string | null;
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter | null;
  discardPending: () => void;
  draft: Array<RemoteModeAdapter>;
  importDiff: {
    added: Array<string>;
    changed: Array<string>;
    fileName: string;
    next: Array<RemoteModeAdapter>;
    removed: Array<string>;
  } | null;
  importError: string | null;
  importOpen: boolean;
  officialDiff: { added: Array<string>; changed: Array<string>; removed: Array<string> };
  officialSaving: boolean;
  pendingAction: { kind: "switch"; name: string } | { kind: "reset" } | null;
  pendingOfficial: boolean;
  pendingRemove: string | null;
  saveOfficial: () => Promise<void>;
  savePending: () => Promise<void>;
  saving: boolean;
  selectedModel: string;
  setCopyBusy: (v: boolean) => void;
  setCopyOpen: (v: boolean) => void;
  setCopyReport: (v: string | null) => void;
  setCopyTargetModels: React.Dispatch<React.SetStateAction<Array<string>>>;
  setCopyTargetModes: React.Dispatch<React.SetStateAction<Array<string>>>;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  setImportDiff: (
    v: {
      added: Array<string>;
      changed: Array<string>;
      fileName: string;
      next: Array<RemoteModeAdapter>;
      removed: Array<string>;
    } | null,
  ) => void;
  setImportError: (v: string | null) => void;
  setImportOpen: (v: boolean) => void;
  setPendingOfficial: (v: boolean) => void;
  setPendingRemove: (v: string | null) => void;
  trpcClient: ReturnType<typeof useTRPCClient>;
}) {
  const {
    activeModeSetter: setActiveMode,
    availableModes,
    cancelPending,
    candidates,
    copyBusy,
    copyOpen,
    copyReport,
    copyTargetModes,
    copyTargetModels,
    current,
    discardPending,
    draft,
    importDiff,
    importError,
    importOpen,
    officialDiff,
    officialSaving,
    pendingAction,
    pendingOfficial,
    pendingRemove,
    saveOfficial,
    savePending,
    saving,
    selectedModel,
    setCopyBusy,
    setCopyOpen,
    setCopyReport,
    setCopyTargetModes,
    setCopyTargetModels,
    setDraft,
    setImportDiff,
    setImportError,
    setImportOpen,
    setPendingOfficial,
    setPendingRemove,
    trpcClient,
  } = props;
  return (
    <>
      {/* 删除模式的二次确认（#3622）：确认才从草稿里摘掉（保存后落库）。
          删的是「还没保存」的配置也不会静默 —— 弹窗里写明动作对象。 */}
      <ConfirmDialog
        danger
        description={`将移除「${pendingRemove === null ? "" : modeLabel(pendingRemove)}」模式的字段映射配置，点「保存适配器」后生效。`}
        onClose={() => {
          setPendingRemove(null);
        }}
        onConfirm={() => {
          if (pendingRemove !== null) {
            const removed = pendingRemove;
            setDraft((prev) => prev.filter((x) => x.mode !== removed));
            setActiveMode(null);
          }
          setPendingRemove(null);
        }}
        open={pendingRemove !== null}
        title="删除这个模式？"
      />

      {/* #5761：切模型时有未保存改动 → 保存 / 放弃 / 取消 */}
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="保存"
        description={
          pendingAction?.kind === "switch"
            ? `当前模型「${selectedModel}」有未保存改动。切换到「${pendingAction.name}」前要先保存吗？`
            : ""
        }
        extraLabel="放弃"
        onClose={cancelPending}
        onConfirm={() => {
          void savePending();
        }}
        onExtra={discardPending}
        open={pendingAction?.kind === "switch"}
        pending={saving}
        title="有未保存改动"
      />

      {/* #5761：还原默认二次确认 */}
      <ConfirmDialog
        danger
        description={`将丢弃「${selectedModel}」当前未保存的草稿，恢复为服务端当前存档（${draft.length} 个模式配置）。`}
        onClose={cancelPending}
        onConfirm={discardPending}
        open={pendingAction?.kind === "reset"}
        title="还原默认？"
      />

      {/* #5767：保存为官方预制前 diff + 确认 */}
      <ConfirmDialog
        confirmLabel="写入官方预制"
        description={
          <div className="flex flex-col gap-2 text-sm">
            <p>
              目标文件：
              <code className="font-mono text-xs">
                src/lib/workshop/model-adapter-defaults.json
              </code>
            </p>
            <p>受影响模型：{selectedModel}</p>
            <p>这会修改源码基线，需随代码提交才分发；取消不写文件。</p>
            <div className="bg-surface-2 rounded-lg px-3 py-2 text-xs">
              <p>新增模式：{officialDiff.added.join("、") || "无"}</p>
              <p>修改模式：{officialDiff.changed.join("、") || "无"}</p>
              <p>删除模式：{officialDiff.removed.join("、") || "无"}</p>
            </div>
          </div>
        }
        onClose={() => {
          setPendingOfficial(false);
        }}
        onConfirm={() => {
          setPendingOfficial(false);
          void saveOfficial();
        }}
        open={pendingOfficial}
        pending={officialSaving}
        title="保存为官方预制？"
      />

      {/* #5766：导入 diff 预览 */}
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="应用导入"
        description={
          importError ? (
            <p className="text-destructive text-sm">导入失败：{importError}</p>
          ) : (
            <div className="flex flex-col gap-2 text-sm">
              <p>文件：{importDiff?.fileName}</p>
              <p>取消不写盘；确认后只更新当前草稿，仍需点“保存适配器”落库。</p>
              <div className="bg-surface-2 rounded-lg px-3 py-2 text-xs">
                <p>新增模式：{importDiff?.added.join("、") || "无"}</p>
                <p>修改模式：{importDiff?.changed.join("、") || "无"}</p>
                <p>删除模式：{importDiff?.removed.join("、") || "无"}</p>
              </div>
            </div>
          )
        }
        onClose={() => {
          setImportOpen(false);
          setImportError(null);
          setImportDiff(null);
        }}
        onConfirm={() => {
          if (importDiff) {
            setDraft(importDiff.next);
            setActiveMode(importDiff.next[0]?.mode ?? null);
          }
          setImportOpen(false);
          setImportError(null);
          setImportDiff(null);
        }}
        open={importOpen}
        pending={false}
        title="导入适配器 JSON"
      />

      {/* #5766：复制当前模式到其他模式/模型 */}
      <Dialog
        onOpenChange={(o) => {
          if (!o) {
            setCopyOpen(false);
            setCopyReport(null);
            setCopyTargetModes([]);
            setCopyTargetModels([]);
          }
        }}
        open={copyOpen && Boolean(current)}
      >
        <DialogContent className="max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>复制适配器</DialogTitle>
          </DialogHeader>
          {current && (
            <>
              <p className="text-muted-foreground -mt-2 text-xs">
                复制「{modeLabel(current.mode)}」的映射到所选目标。覆盖目标会在确认后生效。
              </p>
              <div>
                <p className="text-ink mb-1 text-xs font-medium">同模型其他模式</p>
                <div className="flex max-h-32 flex-wrap gap-2 overflow-auto">
                  {availableModes
                    .filter((m) => m.code !== current.mode)
                    .map((m) => {
                      const checked = copyTargetModes.includes(m.code);
                      return (
                        <Label className="text-xs font-normal" key={m.code}>
                          <input
                            checked={checked}
                            className="mr-1"
                            onChange={(e) => {
                              setCopyTargetModes((prev) =>
                                e.target.checked
                                  ? [...prev, m.code]
                                  : prev.filter((x) => x !== m.code),
                              );
                            }}
                            type="checkbox"
                          />
                          {m.label}
                        </Label>
                      );
                    })}
                </div>
              </div>
              <div>
                <p className="text-ink mb-1 text-xs font-medium">其他模型（同名模式）</p>
                <div className="flex max-h-32 flex-col gap-1 overflow-auto">
                  {candidates
                    .filter((c) => c.name !== selectedModel)
                    .map((c) => {
                      const checked = copyTargetModels.includes(c.name);
                      return (
                        <Label className="text-xs font-normal" key={c.name}>
                          <input
                            checked={checked}
                            className="mr-1"
                            onChange={(e) => {
                              setCopyTargetModels((prev) =>
                                e.target.checked
                                  ? [...prev, c.name]
                                  : prev.filter((x) => x !== c.name),
                              );
                            }}
                            type="checkbox"
                          />
                          {c.name}
                        </Label>
                      );
                    })}
                </div>
              </div>
              {copyReport && <p className="text-muted-foreground text-xs">{copyReport}</p>}
              <div className="flex justify-end gap-2">
                <Button
                  onClick={() => {
                    setCopyOpen(false);
                    setCopyReport(null);
                    setCopyTargetModes([]);
                    setCopyTargetModels([]);
                  }}
                  variant="outline"
                >
                  取消
                </Button>
                <Button
                  disabled={
                    copyBusy || (copyTargetModes.length === 0 && copyTargetModels.length === 0)
                  }
                  onClick={() => {
                    void (async () => {
                      setCopyBusy(true);
                      setCopyReport(null);
                      try {
                        if (copyTargetModes.length > 0) {
                          setDraft((prev) => {
                            const src = prev.find((a) => a.mode === current.mode);
                            if (!src) return prev;
                            const next = [...prev];
                            for (const m of copyTargetModes) {
                              const clone = {
                                ...src,
                                constants: (src.constants ?? []).map((cc) => ({ ...cc })),
                                inputs: src.inputs.map((i) => ({ ...i })),
                                mode: m,
                              };
                              const idx = next.findIndex((a) => a.mode === m);
                              if (idx === -1) next.push(clone);
                              else next[idx] = clone;
                            }
                            return next;
                          });
                        }
                        const results = await Promise.allSettled(
                          copyTargetModels.map(async (modelName) => {
                            const doc = await trpcClient.llm.workshopAdaptersGet.query({
                              name: modelName,
                            });
                            const adapters = parseRemoteModeAdapters(doc.adapters);
                            const clone = {
                              ...current,
                              constants: (current.constants ?? []).map((cc) => ({ ...cc })),
                              inputs: current.inputs.map((i) => ({ ...i })),
                            };
                            const idx = adapters.findIndex((a) => a.mode === current.mode);
                            if (idx === -1) adapters.push(clone);
                            else adapters[idx] = clone;
                            await trpcClient.llm.workshopAdaptersSave.mutate({
                              name: modelName,
                              adapters,
                            });
                            return modelName;
                          }),
                        );
                        const failures = results.flatMap((r, i) =>
                          r.status === "rejected"
                            ? [
                                `${copyTargetModels[i]}: ${r.reason instanceof Error ? r.reason.message : "失败"}`,
                              ]
                            : [],
                        );
                        if (failures.length > 0) setCopyReport(`部分失败：${failures.join("；")}`);
                        else {
                          setCopyOpen(false);
                          setCopyTargetModes([]);
                          setCopyTargetModels([]);
                        }
                      } finally {
                        setCopyBusy(false);
                      }
                    })();
                  }}
                  variant="primary"
                >
                  {copyBusy ? "复制中…" : "确认复制"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ModelAdaptersView() {
  const {
    addMode,
    cancelPending,
    candidates,
    dirty,
    discardPending,
    draft,
    loading,
    message,
    modeContracts,
    officialEditable,
    officialSaving,
    pendingAction,
    reset,
    save,
    saveOfficial,
    savePending,
    savedBaseline,
    saving,
    selectedModel,
    selectModel,
    setDraft,
    summary,
  } = useModelAdapters();
  const trpcClient = useTRPCClient();

  /* 删除模式的二次确认（#3622）：左栏模式行的 ✕ 只记下「待删谁」，真删在确认弹窗里。 */
  const [pendingRemove, setPendingRemove] = React.useState<string | null>(null);
  /* 当前展示哪张适配卡（#3622：所有模式不再一条条堆叠，同一时刻只显示一个）。 */
  const [activeMode, setActiveMode] = React.useState<string | null>(null);
  /* #5772：模型树搜索与筛选。 */
  const [modelSearch, setModelSearch] = React.useState("");
  const [modelFilter, setModelFilter] = React.useState<
    "all" | "unconfigured" | "official" | "cloud" | "override"
  >("all");
  const [modelSort, setModelSort] = React.useState<"name" | "modes" | "status">("name");
  /* #5767：保存为官方预制前展示 diff + 确认。 */
  const [pendingOfficial, setPendingOfficial] = React.useState(false);
  /* #5769：保存失败时把焦点移到错误摘要。 */
  const messageRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (message?.kind === "err") {
      messageRef.current?.focus();
    }
  }, [message]);

  const summaryByName = React.useMemo(() => new Map(summary.map((s) => [s.name, s])), [summary]);
  const availableModes = React.useMemo(() => ALL_WORKFLOW_TYPES.filter((t) => t.isGenerative), []);

  /* 未点选模式行时回落第一份草稿（新选模型 / 删掉激活模式后都有得看）。 */
  const current = draft.find((a) => a.mode === activeMode) ?? draft[0] ?? null;

  const updateAdapter = (
    mode: string,
    updater: (a: (typeof draft)[number]) => (typeof draft)[number],
  ) => {
    setDraft((prev) => prev.map((a) => (a.mode === mode ? updater(a) : a)));
  };

  const { officialDiff, hasRowErrors, hasRequiredMissing } = useAdapterValidation(
    draft,
    savedBaseline,
    modeContracts,
  );

  /* #5766：导出 / 导入 / 复制 */
  const [copyOpen, setCopyOpen] = React.useState(false);
  const [copyTargetModes, setCopyTargetModes] = React.useState<Array<string>>([]);
  const [copyTargetModels, setCopyTargetModels] = React.useState<Array<string>>([]);
  const [copyBusy, setCopyBusy] = React.useState(false);
  const [copyReport, setCopyReport] = React.useState<string | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importError, setImportError] = React.useState<string | null>(null);
  const [importDiff, setImportDiff] = React.useState<{
    added: Array<string>;
    changed: Array<string>;
    fileName: string;
    next: Array<RemoteModeAdapter>;
    removed: Array<string>;
  } | null>(null);
  const importInputRef = React.useRef<HTMLInputElement | null>(null);

  const exportJson = React.useCallback(
    (scope: "current" | "all") => {
      const payload =
        scope === "all"
          ? { version: 1, models: [{ model: selectedModel, adapters: draft }] }
          : { version: 1, model: selectedModel, adapters: draft };
      const name =
        scope === "all"
          ? "model-adapters-all.json"
          : `model-adapters-${selectedModel || "model"}.json`;
      downloadJson(name, payload);
    },
    [draft, selectedModel],
  );

  const handleImportFile = React.useCallback(
    async (file: File) => {
      try {
        const text = await readFileAsText(file);
        const parsed = JSON.parse(text) as unknown;
        const rec = isRecord(parsed) ? parsed : null;
        const rawAdapters = Array.isArray(parsed)
          ? parsed
          : Array.isArray(rec?.adapters)
            ? rec.adapters
            : Array.isArray(rec?.models)
              ? (rec.models as Array<{ adapters?: unknown }>)[0]?.adapters
              : null;
        const next = parseRemoteModeAdapters(rawAdapters);
        const baseByMode = new Map(draft.map((a) => [a.mode, a]));
        const nextByMode = new Map(next.map((a) => [a.mode, a]));
        setImportError(null);
        setImportDiff({
          added: next.filter((a) => !baseByMode.has(a.mode)).map((a) => a.mode),
          changed: next
            .filter((a) => {
              const b = baseByMode.get(a.mode);
              return b ? JSON.stringify(b) !== JSON.stringify(a) : false;
            })
            .map((a) => a.mode),
          fileName: file.name,
          next,
          removed: draft.filter((a) => !nextByMode.has(a.mode)).map((a) => a.mode),
        });
        setImportOpen(true);
      } catch (error) {
        setImportError(error instanceof Error ? error.message : "导入失败");
        setImportDiff(null);
        setImportOpen(true);
      }
    },
    [draft],
  );

  return (
    <WorkspaceFrame className="bg-canvas text-ink">
      <div className="flex h-full min-h-0 flex-col">
        {/* 页头走 `ui/page-header`（规范 03 §3.10 / 16 §16.2.4.73）。屏名已经由页签给出，
            按 ISSUE #1693 那一档收：不传可见 `title`（屏名退成 `sr-only`，读屏仍按标题
            跳转），那句字段映射口径挂成悬浮「说明」—— 由顶栏标题右侧那颗问号承载
            （`viewHelp()`），页眉因此不占那一行。**不自绘关闭按钮**：「关」由页签承担。
            存放位置徽标（#3625）随页眉的 `extra` 进顶栏说明那侧。 */}
        <div className="px-4 sm:px-8">
          <PageHeader
            className="pt-4 pb-3 sm:pt-5"
            extra={<DataLocationBadge id="model-adapter" />}
            srTitle={pageHeaderTitle("model-adapters")}
          />
        </div>

        {/* 两栏分屏（与模式契约同一外壳，ISSUE #1870 同款）：左 = 模型树，右 = 当前模型
            的适配编辑区，两栏各自滚动。`min-h-0` 让两栏都能在自己的滚动条里收缩。 */}
        <div className="flex min-h-0 flex-1 gap-6 px-4 pb-5 sm:px-8">
          {/* 左栏：模型 → 模式 的导航树（自己的滚动条，不推正文）。 */}
          <nav
            aria-label="选择要配置的模型"
            className="custom-scrollbar w-56 shrink-0 overflow-y-auto pb-2"
          >
            <SectionLabel>选择要配置的模型</SectionLabel>
            {loading ? (
              /* 骨架屏（ISSUE #4749）：与模型树条目同形的占位条。 */
              <div aria-label="加载中" className="flex flex-col gap-2 pt-2" role="status">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton className="h-8 w-full rounded-lg" key={i} />
                ))}
              </div>
            ) : candidates.length === 0 ? (
              <p className="bg-warning/10 text-warning-strong mt-2 rounded-lg px-3 py-2 text-xs">
                还没有远端模型 —— 到「设置 → 模型」添加用途为 图像 / 视频 的远端条目后，
                回来为它配置各模式的输入输出。
              </p>
            ) : (
              <>
                <div className="mb-2 flex flex-col gap-1.5">
                  <Input
                    aria-label="搜索模型"
                    className="h-8 text-xs"
                    onChange={textHandler(setModelSearch)}
                    placeholder="搜索模型 / 模式"
                    value={modelSearch}
                  />
                  <NativeSelect
                    aria-label="筛选模型"
                    className="w-full"
                    onChange={(e) => {
                      setModelFilter(
                        e.target.value as
                          | "all"
                          | "unconfigured"
                          | "official"
                          | "cloud"
                          | "override",
                      );
                    }}
                    size="sm"
                    value={modelFilter}
                  >
                    <NativeSelectOption value="all">全部模型</NativeSelectOption>
                    <NativeSelectOption value="unconfigured">只看未配置</NativeSelectOption>
                    <NativeSelectOption value="official">只看官方</NativeSelectOption>
                    <NativeSelectOption value="cloud">只看云端</NativeSelectOption>
                    <NativeSelectOption value="override">只看本机覆盖</NativeSelectOption>
                  </NativeSelect>
                  <NativeSelect
                    aria-label="排序模型"
                    className="w-full"
                    onChange={(e) => {
                      setModelSort(e.target.value as "name" | "modes" | "status");
                    }}
                    size="sm"
                    value={modelSort}
                  >
                    <NativeSelectOption value="name">按名称</NativeSelectOption>
                    <NativeSelectOption value="modes">按模式数</NativeSelectOption>
                    <NativeSelectOption value="status">按配置状态</NativeSelectOption>
                  </NativeSelect>
                </div>
                <AdapterNav
                  activeMode={activeMode}
                  activeModel={selectedModel}
                  candidates={candidates}
                  draft={draft}
                  modelFilter={modelFilter}
                  modelSearch={modelSearch}
                  modelSort={modelSort}
                  onAddMode={addMode}
                  onRemoveMode={(mode) => {
                    setPendingRemove(mode);
                  }}
                  onSelectMode={setActiveMode}
                  onSelectModel={selectModel}
                  sourceOf={(name) => summaryByName.get(name)}
                />
              </>
            )}
          </nav>

          {/* 右栏：当前模型的适配编辑区（自己的滚动条）。 */}
          <div className="custom-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto pb-6">
            {selectedModel === "" ? (
              <p className="text-muted-foreground pt-2 text-sm">
                从左侧选一条模型，为它的各模式配字段映射。
              </p>
            ) : (
              <>
                {/* 端点路径不在这页（#3631）：它是模型级配置，与模式无关，且已在
                    「设置 → 远程模型」的接口端点下拉配置过 —— 这里只管字段映射。 */}

                {/* 「支持的工坊模式」不再在这一栏（ISSUE #5401）：模式行挂在左栏
                    模型树下，这一栏整块留给当前模式的编辑卡。 */}
                {/* 当前模式的适配编辑卡：同一时刻只渲染一份（#3622）。 */}
                {current === null ? (
                  <p className="text-muted-foreground mt-4 text-sm">
                    还没有配置任何模式 —— 在左侧这条模型下点「＋ 添加模式」，
                    为它配第一个模式的字段映射。
                  </p>
                ) : (
                  <AdapterCard
                    adapter={current}
                    contract={
                      effectiveModeContract(
                        current.mode,
                        modeContracts.contracts,
                        modeContracts.configured,
                      ).contract
                    }
                    modelName={selectedModel}
                    onChange={(updater) => {
                      updateAdapter(current.mode, updater);
                    }}
                    onPreview={() =>
                      trpcClient.llm.workshopAdaptersPreview.mutate({
                        model: selectedModel,
                        mode: current.mode,
                      })
                    }
                    onTest={() =>
                      trpcClient.llm.workshopAdaptersTest.mutate({
                        model: selectedModel,
                        mode: current.mode,
                      })
                    }
                  />
                )}

                {message && (
                  <div
                    aria-live={message.kind === "ok" ? "polite" : "assertive"}
                    className={`mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
                      message.kind === "ok"
                        ? "bg-success/10 text-success-strong"
                        : "bg-destructive/10 text-destructive"
                    }`}
                    ref={messageRef}
                    role={message.kind === "ok" ? "status" : "alert"}
                    tabIndex={-1}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">
                        {message.kind === "ok" ? "成功：" : "失败："}
                      </span>
                      {message.text}
                    </span>
                    {message.kind === "err" && (
                      <Button
                        className="shrink-0 px-2 py-1 text-xs"
                        onClick={() => {
                          void save();
                        }}
                        size="xs"
                        variant="outline"
                      >
                        重试保存
                      </Button>
                    )}
                  </div>
                )}

                {/* 保存这一行跟着上面那段映射表单一起出现（同一判据 `selectedModel`）：
                    没选模型时右栏只有引导语，这一颗就成了一条悬在空白里的禁用件。
                    主 CTA 档（h-auto px-4 py-2），与全站其余实心按钮同形。
                    「还原默认」（ISSUE #3741）回到服务端当前存档，与保存并列。 */}
                <ModelAdapterActionBar
                  current={current}
                  dirty={dirty}
                  exportJson={exportJson}
                  handleImportFile={handleImportFile}
                  hasRequiredMissing={hasRequiredMissing}
                  hasRowErrors={hasRowErrors}
                  importInputRef={importInputRef}
                  officialEditable={officialEditable}
                  officialSaving={officialSaving}
                  reset={reset}
                  save={save}
                  saving={saving}
                  selectedModel={selectedModel}
                  setCopyOpen={setCopyOpen}
                  setPendingOfficial={setPendingOfficial}
                />
              </>
            )}
          </div>
        </div>
      </div>

      <ModelAdapterOverlays
        activeModeSetter={setActiveMode}
        availableModes={availableModes}
        cancelPending={cancelPending}
        candidates={candidates}
        copyBusy={copyBusy}
        copyOpen={copyOpen}
        copyReport={copyReport}
        copyTargetModels={copyTargetModels}
        copyTargetModes={copyTargetModes}
        current={current}
        discardPending={discardPending}
        draft={draft}
        importDiff={importDiff}
        importError={importError}
        importOpen={importOpen}
        officialDiff={officialDiff}
        officialSaving={officialSaving}
        pendingAction={pendingAction}
        pendingOfficial={pendingOfficial}
        pendingRemove={pendingRemove}
        saveOfficial={saveOfficial}
        savePending={savePending}
        saving={saving}
        selectedModel={selectedModel}
        setCopyBusy={setCopyBusy}
        setCopyOpen={setCopyOpen}
        setCopyReport={setCopyReport}
        setCopyTargetModels={setCopyTargetModels}
        setCopyTargetModes={setCopyTargetModes}
        setDraft={setDraft}
        setImportDiff={setImportDiff}
        setImportError={setImportError}
        setImportOpen={setImportOpen}
        setPendingOfficial={setPendingOfficial}
        setPendingRemove={setPendingRemove}
        trpcClient={trpcClient}
      />
    </WorkspaceFrame>
  );
}
