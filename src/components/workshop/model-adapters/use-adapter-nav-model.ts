"use client";

import { useEffect, useMemo, useRef } from "react";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { normalizeNeedle } from "~/lib/list-filter";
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

function matchesModelSearch(
  candidate: AdapterCandidate,
  summary: AdapterSummary | undefined,
  q: string,
  activeModel: string,
  draft: Array<RemoteModeAdapter>,
): boolean {
  const modes = new Set<string>(summary?.modes ?? []);
  if (candidate.name === activeModel) {
    for (const adapter of draft) {
      modes.add(adapter.mode);
    }
  }
  const modeText = [...modes]
    .map((mode) => `${mode} ${modeLabel(mode)}`)
    .join(" ")
    .toLowerCase();
  return (
    candidate.name.toLowerCase().includes(q) ||
    (candidate.baseUrl ?? "").toLowerCase().includes(q) ||
    modeText.includes(q)
  );
}

type AdapterNavModelArgs = {
  activeModel: string;
  candidates: Array<AdapterCandidate>;
  draft: Array<RemoteModeAdapter>;
  modelFilter?: "all" | "unconfigured" | "official" | "cloud" | "override";
  modelSearch?: string;
  modelSort?: "name" | "modes" | "status";
  sourceOf: (name: string) => AdapterSummary | undefined;
};

export function useAdapterNavModel(args: AdapterNavModelArgs) {
  const {
    activeModel,
    candidates,
    draft,
    modelFilter = "all",
    modelSearch = "",
    modelSort = "name",
    sourceOf,
  } = args;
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
      return matchesModelSearch(c, summary, q, activeModel, draft);
    });
  }, [activeModel, candidates, draft, modelFilter, q, sourceOf]);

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
   *（`groupKindsKey`），两个值经最新值 ref 读（原先靠 `oxlint-disable`）。 */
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
  const activeHidden = activeModel !== "" && !allModelNames.includes(activeModel);
  const modelRovingTarget =
    activeModel && allModelNames.includes(activeModel) ? activeModel : (allModelNames[0] ?? "");
  /* 可追加的模式（生成类，与契约编辑器同一口径）——「已经配过的」在这里过滤掉。
   * 类别也要对齐当前模型：图片模型不该列出视频模式，反之亦然。 */
  const activeKind = candidates.find((c) => c.name === activeModel)?.kind ?? null;
  const modeNames = draft.map((item) => item.mode);
  const availableModes = useMemo(
    () =>
      ALL_WORKFLOW_TYPES.filter(
        (t) => t.isGenerative && (activeKind === null || t.category === activeKind),
      ),
    [activeKind],
  );
  const usedModes = useMemo(() => new Set(draft.map((a) => a.mode)), [draft]);
  return {
    activeHidden,
    allModelNames,
    availableModes,
    categoryExpansion,
    groups,
    modeNames,
    modelRovingTarget,
    usedModes,
  };
}
