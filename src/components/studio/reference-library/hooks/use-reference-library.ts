"use client";

// ── 参考素材库：逻辑层（规范 17 §17.2 第②层）────────────────────────────
// 三库浏览 / 搜索 / 分页 / 三槽选择与生图全在这里；视图只消费 controller。
// 素材来自本机一次性导入的 asset 行（params.source=pose-gallery）。

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { errorText } from "~/lib/error-message";
import { ceilDiv } from "~/lib/page-window";
import { artifactUrl, ARTIFACT_ROOT_DIR } from "~/lib/media/output-layout";
import { revealTaskFolder } from "~/lib/history-detail-actions";
import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import { omitKey } from "~/lib/omit-key";
import {
  isReferenceRecipe,
  referencePromptOf,
  type ReferenceRecipe,
  type ReferenceRole,
  type ReferenceSlot,
} from "~/components/studio/assets/reference-recipe";

/** 空态文案（#5812）：搜索无结果与本机没导入数据是两件事，动作也不同。 */
export function referenceLibraryEmptyState(query: string): { hint: string; title: string } {
  if (query.trim() !== "") {
    return {
      title: "没有匹配的参考素材",
      hint: "换个关键词，或清空搜索回到当前分类的全部素材。",
    };
  }
  return {
    title: "参考素材库还没有导入数据",
    hint: "素材来自本机 pose-gallery 一次性导入（姿势 / 服装 / 人像三类图片，落到 asset 表的 pose-gallery/<kind> 目录）；准备好数据后点「刷新」，或打开数据目录核对文件。",
  };
}

const PAGE_SIZE = 60;
const SEARCH_DEBOUNCE_MS = 250;

/** 分页派生（#6115）：总页数 / 还有没有下一页只看**总条数**，不看本页满不满。 */
export function referencePagination(
  total: number,
  page: number,
  pageSize = PAGE_SIZE,
): { hasMore: boolean; totalPages: number } {
  return {
    hasMore: (page + 1) * pageSize < total,
    totalPages: Math.max(1, ceilDiv(total, pageSize)),
  };
}

export type ReferenceKind = "pose" | "costume" | "portrait";

const KINDS: ReadonlyArray<{ key: ReferenceKind; label: string }> = [
  { key: "pose", label: "动作姿势" },
  { key: "costume", label: "服装穿搭" },
  { key: "portrait", label: "人像脸型" },
];

/** 列表行只取视图需要的字段（详情里的 params.raw 不进网格）。 */
export type ReferenceItem = {
  id: string;
  localPath: string;
  name: string;
  subdir: string | null;
};

export type ReferenceLibraryController = {
  /** 选入槽位（同一 role 再选覆盖）。 */
  assign: (role: ReferenceRole, item: ReferenceItem) => void;
  /** 清空全部槽位（#5813）。 */
  clearAllSlots: () => void;
  /** 清空搜索（搜索无结果时的出口）。 */
  clearSearch: () => void;
  clearSlot: (role: ReferenceRole) => void;
  /** 空态文案（区分「搜索无结果」与「本机没导入数据」）。 */
  empty: { hint: string; title: string };
  /** 参考素材读取失败的可读原因（#6096：读失败 ≠ 还没导入数据）。null = 没失败。 */
  error: string | null;
  generate: () => Promise<void>;
  generating: boolean;
  /** 还有下一页（末页即 false）。 */
  hasMore: boolean;
  items: Array<ReferenceItem>;
  kind: ReferenceKind;
  kinds: ReadonlyArray<{ key: ReferenceKind; label: string }>;
  loading: boolean;
  nextPage: () => void;
  /** 在文件管理器里定位生成结果目录（#5813）。 */
  openResultFolder: () => Promise<{ detail: string; ok: boolean }>;
  page: number;
  prevPage: () => void;
  q: string;
  recipeText: string;
  /** 刷新列表（导入数据后手动重取）。 */
  refresh: () => void;
  resultPath: string | null;
  /** 在本机文件管理器里打开参考素材数据目录；失败时返回可读原因。 */
  revealDataDir: () => Promise<{ detail: string; ok: boolean }>;
  /** 「打开数据目录」动作在途。 */
  revealing: boolean;
  setKind: (kind: ReferenceKind) => void;
  setQ: (q: string) => void;
  /** 三槽当前选中（按 role 索引）。 */
  slots: Partial<Record<ReferenceRole, ReferenceSlot>>;
  /** 当前筛选下的**总条数**（不是本页条数）。 */
  total: number;
  /** 总页数（空库按 1 页展示）。 */
  totalPages: number;
};

function readSource(item: ReferenceItem): ReferenceKind | null {
  const prefix = "pose-gallery/";
  if (!item.subdir?.startsWith(prefix)) {
    return null;
  }
  const kind = item.subdir.slice(prefix.length);
  return kind === "pose" || kind === "costume" || kind === "portrait" ? kind : null;
}

export function useReferenceLibrary(): ReferenceLibraryController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [kind, setKindState] = useState<ReferenceKind>("pose");
  const [q, setQState] = useState("");
  const [page, setPage] = useState(0);
  const [slots, setSlots] = useState<Partial<Record<ReferenceRole, ReferenceSlot>>>({});
  const [resultPath, setResultPath] = useState<string | null>(null);
  /* 生成任务号：结果目录动作走 task.openFolder + revealPath（#5813）。 */
  const [resultTaskId, setResultTaskId] = useState<string | null>(null);
  const debouncedQ = useDebouncedValue(q, SEARCH_DEBOUNCE_MS);

  const listKey = trpc.asset.list.queryKey({
    scope: "public",
    category: "reference",
    mediaType: "image",
    subdirPrefix: `pose-gallery/${kind}`,
  });
  const listQ = useQuery(
    trpc.asset.list.queryOptions({
      scope: "public",
      category: "reference",
      mediaType: "image",
      subdirPrefix: `pose-gallery/${kind}`,
      q: debouncedQ.trim() === "" ? undefined : debouncedQ.trim(),
      skip: page * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  );

  const items = useMemo<Array<ReferenceItem>>(
    () =>
      (listQ.data?.items ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        localPath: row.localPath ?? "",
        subdir: row.subdir ?? null,
      })),
    [listQ.data?.items],
  );

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: listKey });
  }, [listKey, queryClient]);
  const revealMutation = useMutation(trpc.setting.revealPath.mutationOptions());
  const revealDataDir = useCallback(async () => {
    const res = await revealMutation.mutateAsync({
      path: `${ARTIFACT_ROOT_DIR}/reference-library`,
    });
    return { ok: res.ok === true, detail: res.detail };
  }, [revealMutation]);
  const clearSearch = useCallback(() => {
    setQState("");
    setPage(0);
  }, []);
  const empty = useMemo(() => referenceLibraryEmptyState(debouncedQ), [debouncedQ]);

  const setKind = useCallback((next: ReferenceKind) => {
    setKindState(next);
    setPage(0);
  }, []);
  const setQ = useCallback((next: string) => {
    setQState(next);
    setPage(0);
  }, []);
  const total = listQ.data?.total ?? 0;
  const { hasMore, totalPages } = referencePagination(total, page);
  const nextPage = useCallback(() => {
    if (hasMore) {
      setPage((p) => p + 1);
    }
  }, [hasMore]);
  const prevPage = useCallback(() => {
    setPage((p) => Math.max(0, p - 1));
  }, []);

  const assign = useCallback((role: ReferenceRole, item: ReferenceItem) => {
    const sourceKind = readSource(item);
    setSlots((prev) => ({
      ...prev,
      [role]: {
        role,
        label: item.name,
        localPath: item.localPath,
        ...(sourceKind === "pose" ? { useDepth: false } : {}),
      },
    }));
    setResultPath(null);
  }, []);
  const clearAllSlots = useCallback(() => {
    setSlots({});
    setResultPath(null);
    setResultTaskId(null);
  }, []);
  const clearSlot = useCallback((role: ReferenceRole) => {
    setSlots((prev) => omitKey(prev, role));
  }, []);

  const recipe = useMemo<ReferenceRecipe | null>(() => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    const chosen = Object.values(slots).filter((s): s is ReferenceSlot => s !== undefined);
    return chosen.length === 0 ? null : { slots: chosen, style: "2D 手绘赛璐璐" };
  }, [slots]);
  const recipeText = recipe && isReferenceRecipe(recipe) ? referencePromptOf(recipe).positive : "";

  const generateMutation = useMutation(trpc.generate.generate.mutationOptions());
  const generate = useCallback(async () => {
    if (recipe === null || !isReferenceRecipe(recipe)) {
      return;
    }
    const { positive, negative } = referencePromptOf(recipe);
    const prompt = `${positive}；画面：日式剑道动画风格，16:9 横版电影感`;
    const fullNegative = `low quality, blurry, deformed, watermark, text, distorted, extra limbs, bad anatomy, ${negative}`;
    const seed = randomSeed();
    setResultPath(null);
    const res = await generateMutation.mutateAsync({
      workflow: "nm5ni3vap18nn4kmq4rc2chc",
      prompt,
      negative: fullNegative,
      paramMap: {},
      workflowInputs: [
        {
          nodeId: "23",
          name: "replace",
          value: `${prompt}，无${fullNegative.replaceAll(", ", "，无")}`,
        },
        { nodeId: "14", name: "aspect_ratio", value: "16:9 (Widescreen)" },
        { nodeId: "14", name: "megapixels", value: 1 },
        { nodeId: "14", name: "multiple", value: 64 },
        { nodeId: "23", name: "seed", value: seed },
      ],
    });
    const taskId = (res as { taskId?: string }).taskId;
    if (typeof taskId === "string") {
      setResultTaskId(taskId);
      setResultPath(artifactUrl(["image", "MiniMax_H3_Image", "T2I", taskId, "img_0.png"]));
    }
  }, [generateMutation, recipe]);
  const openResultFolder = useCallback(async () => {
    if (resultTaskId === null) {
      return { ok: false, detail: "还没有可定位的生成结果" };
    }
    return revealTaskFolder(resultTaskId);
  }, [resultTaskId]);

  return {
    assign,
    clearAllSlots,
    clearSearch,
    clearSlot,
    empty,
    error: listQ.isError ? errorText(listQ.error, "参考素材读取失败") : null,
    generate,
    generating: generateMutation.isPending,
    items,
    kind,
    kinds: KINDS,
    loading: listQ.isPending,
    nextPage,
    openResultFolder,
    page,
    prevPage,
    q,
    recipeText,
    refresh,
    revealDataDir,
    revealing: revealMutation.isPending,
    resultPath,
    hasMore,
    setKind,
    setQ,
    slots,
    total,
    totalPages,
  };
}
