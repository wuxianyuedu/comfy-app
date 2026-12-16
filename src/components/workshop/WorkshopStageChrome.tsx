"use client";

// 工坊中间列的**外壳件**（#6444 从 `WorkshopStageBody.tsx` 拆出）：七段重件的懒加载
// 注册表、每段各自的分块失败边界、前置未就绪提示。视图与入口都从这里取，
// 谁都不必自己再接一遍 `React.Suspense`。

import React from "react";
import { Skeleton } from "~/components/ui/skeleton";
import { ErrorBoundary } from "~/components/ui/error-boundary";
import { useLazyChunkFallback } from "~/components/ui/use-lazy-chunk-fallback";
import type { WorkshopPipelineController } from "~/components/workshop/hooks/use-workshop-pipeline";
import { StageHint } from "~/components/workshop/StageHint";

// ── 各 stage 组件按需懒加载（named-export → default 包装）──
export const LazyCharacterDesigner = React.lazy(() =>
  import("~/components/workshop/CharacterDesigner").then((m) => ({
    default: m.CharacterDesigner,
  })),
);
export const LazyScriptGenerator = React.lazy(() =>
  import("~/components/workshop/ScriptGenerator").then((m) => ({
    default: m.ScriptGenerator,
  })),
);
export const LazyScriptMarkdownEditor = React.lazy(() =>
  import("~/components/workshop/ScriptMarkdownEditor").then((m) => ({
    default: m.ScriptMarkdownEditor,
  })),
);
export const LazyStoryboardPlanner = React.lazy(() =>
  import("~/components/workshop/StoryboardPlanner").then((m) => ({
    default: m.StoryboardPlanner,
  })),
);
export const LazyShotStudio = React.lazy(() =>
  import("~/components/workshop/ShotStudio").then((m) => ({
    default: m.ShotStudio,
  })),
);
export const LazyVideoStudio = React.lazy(() =>
  import("~/components/workshop/VideoStudio").then((m) => ({
    default: m.VideoStudio,
  })),
);
export const LazyFinalComposer = React.lazy(() =>
  import("~/components/workshop/FinalComposer").then((m) => ({
    default: m.FinalComposer,
  })),
);

/** 懒加载占位：保留版面高度，避免 stage 切换瞬间塌陷。 */
const StageFallback = () => {
  return <Skeleton className="border-border bg-surface min-h-65 rounded-2xl border p-5" />;
};

/**
 * 一段 stage 的懒加载外壳：局部边界 + 「分块没加载上」的用户出口。
 * 边界必须落在**每一段各自**身上：套在外面时任何一段的 `import()` 失败都会把
 * 另外五段连同标题与轨道一起打成错误页。`label` 是用户能认出的段名。
 */
export const StageBoundary = ({
  label,
  children,
}: {
  children: React.ReactNode;
  label: string;
}) => {
  const fallback = useLazyChunkFallback(label);
  return (
    <ErrorBoundary fallback={fallback}>
      <React.Suspense fallback={<StageFallback />}>{children}</React.Suspense>
    </ErrorBoundary>
  );
};

/** 前置阶段未就绪的提示：五个 stage 入口共用同一块，收在这里（§12.13 函数长度闸）。 */
export const StagePrereqHint = ({
  prereq,
  setTab,
}: {
  prereq: WorkshopPipelineController["prereq"];
  setTab: WorkshopPipelineController["setTab"];
}) => {
  if (!prereq) {
    return null;
  }
  return (
    <StageHint
      onGo={() => {
        setTab(prereq.go);
      }}
      text={prereq.text}
    />
  );
};
