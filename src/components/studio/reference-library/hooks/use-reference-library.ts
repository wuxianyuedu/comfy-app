"use client";

// ── 参考素材库：逻辑层（规范 17 §17.2 第②层）────────────────────────────
// 三库浏览 / 搜索 / 分页 / 三槽选择与生图全在这里；视图只消费 controller。
// 素材来自本机一次性导入的 asset 行（params.source=pose-gallery）。

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { artifactUrl } from "~/lib/media/output-layout";
import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import {
  isReferenceRecipe,
  referencePromptOf,
  type ReferenceRecipe,
  type ReferenceRole,
  type ReferenceSlot,
} from "~/components/studio/assets/reference-recipe";

const PAGE_SIZE = 60;
const SEARCH_DEBOUNCE_MS = 250;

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
  clearSlot: (role: ReferenceRole) => void;
  generate: () => Promise<void>;
  generating: boolean;
  items: Array<ReferenceItem>;
  kind: ReferenceKind;
  kinds: ReadonlyArray<{ key: ReferenceKind; label: string }>;
  loading: boolean;
  nextPage: () => void;
  page: number;
  prevPage: () => void;
  q: string;
  recipeText: string;
  resultPath: string | null;
  setKind: (kind: ReferenceKind) => void;
  setQ: (q: string) => void;
  /** 三槽当前选中（按 role 索引）。 */
  slots: Partial<Record<ReferenceRole, ReferenceSlot>>;
  total: number;
};

function readSource(item: ReferenceItem): ReferenceKind | null {
  const prefix = "pose-gallery/";
  if (!item.subdir?.startsWith(prefix)) return null;
  const kind = item.subdir.slice(prefix.length);
  return kind === "pose" || kind === "costume" || kind === "portrait" ? kind : null;
}

export function useReferenceLibrary(): ReferenceLibraryController {
  const trpc = useTRPC();
  const [kind, setKindState] = useState<ReferenceKind>("pose");
  const [q, setQState] = useState("");
  const [page, setPage] = useState(0);
  const [slots, setSlots] = useState<Partial<Record<ReferenceRole, ReferenceSlot>>>({});
  const [resultPath, setResultPath] = useState<string | null>(null);
  const debouncedQ = useDebouncedValue(q, SEARCH_DEBOUNCE_MS);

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
        localPath: row.localPath ?? "",
        subdir: row.subdir ?? null,
      })),
    [listQ.data?.items],
  );

  const setKind = useCallback((next: ReferenceKind) => {
    setKindState(next);
    setPage(0);
  }, []);
  const setQ = useCallback((next: string) => {
    setQState(next);
    setPage(0);
  }, []);
  const nextPage = useCallback(() => {
    setPage((p) => p + 1);
  }, []);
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
  const clearSlot = useCallback((role: ReferenceRole) => {
    setSlots((prev) => {
      const next = { ...prev };
      delete next[role];
      return next;
    });
  }, []);

  const recipe = useMemo<ReferenceRecipe | null>(() => {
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
    const seed = Math.floor(Math.random() * 9_000_000_000_000_000);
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
      setResultPath(artifactUrl(["image", "MiniMax_H3_Image", "T2I", taskId, "img_0.png"]));
    }
  }, [generateMutation, recipe]);

  return {
    assign,
    clearSlot,
    generate,
    generating: generateMutation.isPending,
    items,
    kind,
    kinds: KINDS,
    loading: listQ.isPending,
    nextPage,
    page,
    prevPage,
    q,
    recipeText,
    resultPath,
    setKind,
    setQ,
    slots,
    total: items.length,
  };
}
