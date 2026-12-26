"use client";

/**
 * 测试模型页左栏与未选模型空态（从 `ModelTestView` 拆出，守住视图热点上限）。
 */
import { Boxes, Compass, ListChecks } from "lucide-react";

import { Skeleton } from "~/components/ui/skeleton";
import { requestWorkflowOpen } from "~/lib/workflow/workflow-library-open";

import { ModelTestCatalogNotice } from "./ModelTestCatalogNotice";
import { ModelTestUnencapsulatedNotice } from "./ModelTestUnencapsulatedNotice";
import { SectionCard } from "./ModelTestSectionCard";
import { ModelTestTree } from "./ModelTestTree";
import type { useModelTest } from "./hooks/use-model-test";
import type { useModelTestTree } from "./hooks/use-model-test-tree";
import {
  MODEL_TEST_KIND_LABELS,
  type ModelTestKind,
  type UnencapsulatedWorkflow,
} from "./model-test-config";
import { previewCandidateEntries } from "./ui-preview-candidates";

type ModelTestController = ReturnType<typeof useModelTest>;

/** 截图预习用的候选（只在 `NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES` 打开时用）。 */
const PREVIEW_CANDIDATES = previewCandidateEntries();

/** 空态引导（还没选模型时占住中栏）：三步指路，不出现任何网络 / 导航动作。 */
export const OnboardingPanel = ({ c }: { c: ModelTestController }) => {
  const kindLabel = MODEL_TEST_KIND_LABELS[c.kind];
  const steps = [
    "在左栏选用途与模式（当前：图片 / 视频 / 对话 分栏测试）",
    "从「模型」里挑一个候选 —— 本地模型来自工作流库，远端模型来自「设置 → 远程模型」",
    `填写提示词等统一输入，点「生成」查看${kindLabel}真实产物`,
  ];
  return (
    <SectionCard
      className="flex-1 items-center justify-center py-10"
      icon={<Compass />}
      title="选择一个模型开始测试"
    >
      <div className="flex flex-col items-center gap-1.5 text-center">
        <span className="bg-surface-2 text-primary-strong flex size-14 items-center justify-center rounded-full">
          <ListChecks className="size-8" />
        </span>
        <span className="mt-2 text-base font-semibold">三步跑通一次真实调用</span>
      </div>
      <ol className="mt-2 flex w-full max-w-md flex-col gap-2">
        {steps.map((step, i) => (
          <li
            className="border-border bg-surface-1 text-ink flex items-center gap-3 rounded-lg border px-4 py-2.5 text-left text-xs"
            key={step}
          >
            <span className="bg-subtle text-ink-muted text-2xs flex size-5 shrink-0 items-center justify-center rounded-full font-bold tabular-nums">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
    </SectionCard>
  );
};

/** 左栏：用途 + 模式 + 模型合并成的一棵树。树本身管展开、布局切换与选中回填，
 *  空态 / 骨架屏仍在这里按页面口径给。左栏是宽屏封顶、栏内滚动的侧栏。 */
export const LeftColumn = ({
  c,
  tree,
  unencapsulated,
}: {
  c: ModelTestController;
  /** 树形条目的装配（跨三种用途）。 */
  tree: ReturnType<typeof useModelTestTree>;
  /** 当前用途下未完成工坊封装、因而不可测的工作流。 */
  unencapsulated: Array<UnencapsulatedWorkflow>;
}) => {
  /* 树叶自带「用途 + 模式 + 模型」路径语义：选中即一次回填页面三态。
   * setKind 会重置模型与模式，顺序必须 kind → mode → model；后两步拿到的
   * 都是旧闭包也不会错 —— setMode 对已重置的选中项不再清第二遍，
   * selectModel 最后落值。 */
  const handleTreeSelect = (kind: ModelTestKind, mode: string, value: string) => {
    if (c.kind !== kind) {
      c.setKind(kind);
    }
    if (c.mode !== mode) {
      c.setMode(mode);
    }
    c.selectModel(value);
  };

  /* 条目为空时区分「没取到」与「真的没有候选」：前者给错误态 +
   * 重试，后者才是「去设置页添加」的引导。 */
  /* 本机没有可测候选时，`NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES` 可挂一份**示例**
   * 候选（只为本页截图核对形态）：它替换的是「有没有候选」这一格，取数 / 选中 /
   * 生成链路一行不改，没开环境变量时 `PREVIEW_CANDIDATES` 恒为空、行为与今天一致。 */
  const usePreview = tree.entries.length === 0 && PREVIEW_CANDIDATES.length > 0;
  const treeEntries = usePreview ? PREVIEW_CANDIDATES : tree.entries;

  const treeHasError =
    tree.errors.config !== null || tree.errors.contracts !== null || tree.errors.workflows !== null;

  return (
    /* 三栏各自封顶、栏内滚动：xl 下左栏与中/右栏同一 max-h + overflow-y-auto，
     * 树超出视口时栏内看全、页面不出滚动条、三栏底部对齐；分组头吸顶相对左栏
     * 这个滚动容器照常工作。 */
    <aside
      className="flex w-full shrink-0 flex-col gap-4 lg:w-60 xl:max-h-[calc(100dvh-96px)] xl:w-64 xl:overflow-y-auto"
      id="model-test-left-column"
    >
      {/* 未封装工作流不进候选树：提示放在树上方（树很长），逐条给
          「去封装」直达入口，点击切到工作流库并选中该条。 */}
      <ModelTestUnencapsulatedNotice onOpen={requestWorkflowOpen} workflows={unencapsulated} />
      {/* 收窄左右内边距：树深层模型名易被截断，卡片 p-4 的左右分量
          是本面板可直接收窄、又不波及中/右栏与队列页的留白。`cn` 里 `px-*` 排在
          `p-4` 之后（Tailwind v4 生成序已验证），故横向 8px、纵向仍 16px。 */}
      <SectionCard className="px-2" icon={<Boxes />} title="用途 / 模式 / 模型">
        {c.loading || tree.loading ? (
          /* 骨架屏：与模型列表条目同形的占位条。 */
          <div aria-label="加载中" className="flex flex-col gap-2" role="status">
            {[0, 1, 2].map((i) => (
              <Skeleton className="h-9 w-full rounded-lg" key={i} />
            ))}
          </div>
        ) : treeEntries.length === 0 ? (
          treeHasError ? (
            <ModelTestCatalogNotice
              compact
              errors={tree.errors}
              onRetry={tree.retry}
              retrying={tree.retrying}
              tone="danger"
            />
          ) : (
            <p className="bg-warning/10 text-warning-strong rounded-lg px-3 py-2 text-xs leading-relaxed">
              {c.kind === "chat"
                ? "还没有可测的对话模型 —— 本地模型到「设置 → 本地模型」添加 Ollama 候选；远端模型到「设置 → 远程模型」添加用途为 文本 的条目。"
                : `还没有可测的模型 —— 本地模型到工作流库导入${
                    c.kind === "image" ? "生图" : "视频"
                  }工作流（工坊封装就绪后出现在这里）；远端模型到「设置 → 远程模型」添加并启用用途为 ${
                    c.kind === "image" ? "图像" : "视频"
                  } 的条目。`}
            </p>
          )
        ) : (
          <ModelTestTree
            className="min-h-0 flex-1 text-sm"
            currentKind={c.kind}
            currentMode={c.mode}
            entries={treeEntries}
            generatingModels={c.generatingModels}
            loading={false}
            onSelect={handleTreeSelect}
            selectedValue={c.selectedModel}
          />
        )}
      </SectionCard>
    </aside>
  );
};
