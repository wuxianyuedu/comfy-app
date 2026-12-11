"use client";

// ── 「测试模型能力」**视图**（规范 §17 第③层：只渲染 + 上抛）─────────────
// 三栏 Bento 布局：左栏 = 用途 / 模式 / 模型 合并成的一棵树（布局可切换，
// ISSUE #4916 / #4952）+ 通道提示；中栏 = 统一输入 + 生成 CTA + 进度 / 告警 +
// 执行日志；右栏 = 产物 / 请求与响应（ModelTestResultPanel）。候选 / 适配器 /
// 契约 / 生成动作都在
// `hooks/use-model-test.ts`（第②层）与 `model-test-config.ts`（第①层）；
// 本文件不出现 fetch / api.*。

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Boxes, Compass, History, ListChecks } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { Hint } from "~/components/ui/hint";
import { ModelTestUnencapsulatedNotice } from "./ModelTestUnencapsulatedNotice";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { PageHeader } from "~/components/ui/page-header";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { sizeSourceForMode } from "~/lib/workflow/workflow-size-source";
import { requestWorkflowOpen } from "~/lib/workflow/workflow-library-open";
import { takePendingModelTestOpen } from "~/lib/workflow/model-test-open";
import type { QueueTaskLogTarget } from "~/components/studio/queue/QueueTaskLogModal";
import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import {
  candidateValue,
  MODEL_TEST_KIND_LABELS,
  modelTestIdentity,
  modelTestSessionKey,
  type ModelTestKind,
  type UnencapsulatedWorkflow,
} from "./model-test-config";
import { ModelTestCatalogNotice } from "./ModelTestCatalogNotice";
import { ModelTestComparePanel } from "./ModelTestComparePanel";
import { ModelTestInputCard } from "./ModelTestInputCard";
import { ModelTestTree } from "./ModelTestTree";
import { SectionCard } from "./ModelTestSectionCard";
import { modelTestTargetForWorkflow } from "./model-test-open-target";
import { useModelTest } from "./hooks/use-model-test";
import { useModelTestTree } from "./hooks/use-model-test-tree";
import { useUnencapsulatedWorkflows } from "./hooks/use-unencapsulated-workflows";
import { previewCandidateEntries } from "./ui-preview-candidates";
import { LogsCard, ModelTestResultPanel } from "./ModelTestResultPanel";
import { ModelTestRunHistory } from "./ModelTestRunHistory";
import { classifyModelTestError, runsForScope } from "./model-test-runs";

/* 「大屏查看日志」弹窗：与历史记录 / 队列页同一份（QueueTaskLogModal 按 taskId
 * 直连 SSE）。dynamic 加载断开它携带的重依赖（react18-json-view 等），与
 * HistoryList 的接法同款。 */
const QueueTaskLogModal = dynamic(() =>
  import("~/components/studio/queue/QueueTaskLogModal").then((m) => m.QueueTaskLogModal),
);

type ModelTestController = ReturnType<typeof useModelTest>;

/** 工作流库「测试」直送的落位结果提示（#6358）：选中 = 报一句「点生成即可」，
 *  落不了 = 说清哪条判据没过。 */
type ModelTestOpenNotice = { kind: "blocked" | "selected"; text: string };

/** 截图预习用的候选（只在 `NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES` 打开时用，
 *  机制与用例见 `ui-preview-candidates.ts`）。 */
const PREVIEW_CANDIDATES = previewCandidateEntries();

/** 空态引导（还没选模型时占住中栏）：三步指路，不出现任何网络 / 导航动作。 */
function OnboardingPanel({ c }: { c: ModelTestController }) {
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
        <span className="bg-primary-soft text-primary-strong flex size-14 items-center justify-center rounded-full">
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
}

/** 左栏：用途 + 模式 + 模型合并成的一棵树（ISSUE #4952）。树本身管展开、
 *  布局切换与选中回填，空态 / 骨架屏仍在这里按页面口径给。左栏是**普通静态
 *  栏**（ISSUE #4997，#4983 的三类诉求）：不吸顶、不做内部滚动容器、高度=
 *  内容自然高度（不被拉伸填补空白）——树很高时随页面整体滚动查看，页面底部
 *  的既有内边距就是栏底空隙。 */
function LeftColumn({
  c,
  tree,
  unencapsulated,
}: {
  c: ModelTestController;
  /** 树形条目的装配（跨三种用途；ISSUE #4916 / #4952）。 */
  tree: ReturnType<typeof useModelTestTree>;
  /** 当前用途下未完成工坊封装、因而不可测的工作流（#5713）。 */
  unencapsulated: Array<UnencapsulatedWorkflow>;
}) {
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

  /* 条目为空时区分「没取到」与「真的没有候选」（#5709）：前者给错误态 +
   * 重试，后者才是「去设置页添加」的引导。 */
  /* 本机没有可测候选时，`NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES` 可挂一份**示例**
   * 候选（只为本页截图核对形态）：它替换的是「有没有候选」这一格，取数 / 选中 /
   * 生成链路一行不改，没开环境变量时 `PREVIEW_CANDIDATES` 恒为空、行为与今天一致。 */
  const usePreview = tree.entries.length === 0 && PREVIEW_CANDIDATES.length > 0;
  const treeEntries = usePreview ? PREVIEW_CANDIDATES : tree.entries;

  const treeHasError =
    tree.errors.config !== null || tree.errors.contracts !== null || tree.errors.workflows !== null;

  return (
    /* 三栏各自封顶、栏内滚动（#6528 对齐 #4983/#4991）：xl 下左栏与中/右栏同一 max-h +
     * overflow-y-auto。此前左栏按 #4997 做成「静态栏：不设 max-h / 不内部滚动」，随树内容长高，
     * 而中/右栏已封顶 —— 左树超出视口时把整行撑过一屏，滚到底时封顶的中/右列下方露白。
     * 让左栏也封顶滚动后：树超出可栏内看全、页面不出滚动条、三栏底部对齐；分组头吸顶
     * （stickyTreeHeaderClass）相对左栏这个滚动容器照常工作（#5622 口径）。 */
    <aside
      className="flex w-full shrink-0 flex-col gap-4 lg:w-60 xl:max-h-[calc(100dvh-96px)] xl:w-64 xl:overflow-y-auto"
      id="model-test-left-column"
    >
      {/* 未封装工作流不进候选树（#5713）：提示放在树上方（树很长），逐条给
          「去封装」直达入口，点击切到工作流库并选中该条。 */}
      <ModelTestUnencapsulatedNotice onOpen={requestWorkflowOpen} workflows={unencapsulated} />
      {/* 收窄左右内边距（#6573）：树深层模型名易被截断，卡片 p-4 的左右分量
          是本面板可直接收窄、又不波及中/右栏与队列页的留白。`cn` 里 `px-*` 排在
          `p-4` 之后（Tailwind v4 生成序已验证），故横向 8px、纵向仍 16px。 */}
      <SectionCard className="px-2" icon={<Boxes />} title="用途 / 模式 / 模型">
        {c.loading || tree.loading ? (
          /* 骨架屏（ISSUE #4749）：与模型列表条目同形的占位条。 */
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
}

export function ModelTestView({
  onConsumeReprint,
  pendingReprint,
}: {
  /** 一次性载荷消费完的回调（#4841）：工作区持有 pending state，这里落定后清。 */
  onConsumeReprint?: () => void;
  /** 历史页「重试」折好的带参载荷（#4841）：工作区经页签栈送过来的一次性
   *  载荷 —— 视图挂载后应用一次即清空（沿用 pendingCanvasWorkflow 同款形状）。 */
  pendingReprint?: ModelTestRetryPayload | null;
}) {
  const c = useModelTest();
  const unencapsulated = useUnencapsulatedWorkflows(c.kind);
  /* 工作流库「测试」直送（#6358）：库里某条工作流点「测试」→ 切到本页并预选它
   * （预选走历史「重试」同一条预填通道，`c.reprintPrefill` 带 workflowId）。
   * 选中成功就只留一句来源提示；落不了位时把**原因**留在页面上（诉求原文：
   * 「如果不能跳转要说明原因」），读一次即消。 */
  const [openNotice, setOpenNotice] = useState<ModelTestOpenNotice | null>(null);
  /* 选中的本地工作流声明「尺寸取自首图」时，尺寸口不可配置（工坊链路本就不下发
   * 尺寸值），改为只读展示第一张参考图的实际像素。远端通道没有工作流声明，不受影响。 */
  const sizeFromReference =
    sizeSourceForMode(c.selectedWorkflow?.paramMap, c.mode) === "reference-image";
  /* 响应摘要的显示形态：默认格式化，可切回原始单行。 */
  const [excerptPretty, setExcerptPretty] = useState(true);
  /* 「大屏查看日志」弹窗目标：存打开那一刻的快照（与 HistoryList 同款），
   * 生成态变化不重挂弹窗、不重订 SSE（#4743）。 */
  const [logTarget, setLogTarget] = useState<QueueTaskLogTarget | null>(null);
  /* 输入方式（ISSUE #4769）：统一输入表单 ⇄ JSON 粘贴，两栏内容双向同步
   * （ISSUE #4922）：切到 JSON 把当前生效值（含默认档 / 工作流默认 / 重试
   * 预填）序列化成 { mode, inputs } 预填进文本框；切回统一输入把 JSON 里
   * 认得的键解析落回表单（解析失败留在 JSON 栏，错误落反馈位）。jsonText
   * 是纯展示态，留在视图层；解析与应用在 controller（applyJsonValues）。 */
  const [jsonMode, setJsonMode] = useState(false);
  const [jsonText, setJsonText] = useState("");
  /* 运行记录范围（#5716）：默认只看当前模型；切到「全部模型」跨模型对比。 */
  const [runScope, setRunScope] = useState<"all" | "current">("current");
  /* `c` 是 controller（每次渲染都是新对象），`onConsumeReprint` 是行内回调 —— 都不该
   * 进依赖（会让「载荷到达即消费一次」变成「每渲染消费一次」）。用最新值 ref 承接：
   * 写入放 effect，声明在消费 effect 之前，提交后同一拍就能读到本次渲染的那一份
   *（ISSUE #6444：原先靠 `oxlint-disable` 表达）。 */
  const latestRef = useRef({ c, onConsumeReprint });
  useEffect(() => {
    latestRef.current = { c, onConsumeReprint };
  });
  /* 历史页「重试」的带参载荷应用一次即清（#4841）：payload 非 null 的那次
   * 提交里切模式页签 + 预填统一输入；StrictMode 双跑同载荷重复应用无副作用。 */
  useEffect(() => {
    if (pendingReprint === undefined || pendingReprint === null) {
      return;
    }
    const latest = latestRef.current;
    latest.c.applyReprintPrefill(pendingReprint);
    latest.onConsumeReprint?.();
    // 载荷到达即消费一次；controller / 回调经 `latestRef` 取当次值，见上面的说明。
  }, [pendingReprint]);
  /* 工作流库「测试」直送（#6358）：读走一次性请求，判落位、应用同一条预填、
   * 落不了就把原因留下来。候选要等三份取数 settle 才有意义 —— 首帧还空着就
   * 下「没有候选」的结论会误报（与重试预填的 `workflowsReady` 同一条理由）。 */
  const locatorReady = c.catalogReady && !c.loading;
  useEffect(() => {
    if (!locatorReady) {
      return;
    }
    const request = takePendingModelTestOpen();
    if (request === null) {
      return;
    }
    const latest = latestRef.current.c;
    const target = modelTestTargetForWorkflow({
      candidates: latest.allCandidates,
      mode: request.mode,
      workflow: latest.workflowForLocate(request.workflowId),
    });
    latest.applyReprintPrefill({ workflowId: request.workflowId });
    setOpenNotice(
      target.ok
        ? { kind: "selected", text: "已选中这条工作流，确认参数后点「生成」即可测试。" }
        : { kind: "blocked", text: target.reasonText },
    );
    // 请求是一次性命令：读走即消费，不随会话 state 变化重跑（controller 经 `latestRef`）。
  }, [locatorReady]);
  const cancelled = c.error !== null && classifyModelTestError(c.error) === "已取消";
  const openLogScreen = () => {
    if (c.taskId === null || c.taskId === "") {
      return;
    }
    setLogTarget({
      id: c.taskId,
      /* 弹窗内的徽标会按 SSE 流自行翻面，这里只是打开那一刻的初值。 */
      status: c.generating
        ? "RUNNING"
        : c.error === null
          ? "SUCCEEDED"
          : cancelled
            ? "CANCELLED"
            : "FAILED",
      workflowName: c.selectedWorkflow?.name ?? c.selectedModel,
    });
  };

  const hasModel = c.selectedModel !== "";
  const identity = modelTestIdentity({
    candidateLabels: c.candidateLabels,
    kind: c.kind,
    mode: c.mode,
    selectedCandidate: c.selectedCandidate,
    selectedModel: c.selectedModel,
  });

  /* 页面树的条目装配（ISSUE #4916 / #4952）：跨三种用途取候选、按可测模式
     展开成条目；生成中徽标由 generatingModels 集合驱动（#4838 同一读数）。 */
  const treeCatalog = useModelTestTree();
  /* 还有候选可用时的「部分失败」提示（#5709）：左栏的错误态只在一条候选都
   * 没有时出现，这里负责「配置 / 工作流 / 契约缺了一份，但已加载的能用」。 */
  const catalogHasError =
    c.catalogErrors.config !== null ||
    c.catalogErrors.contracts !== null ||
    c.catalogErrors.workflows !== null;

  return (
    <DocumentFrame className="flex flex-col gap-5 px-4 pt-4 pb-10 sm:px-6 sm:pt-5" width="full">
      <PageHeader srTitle={pageHeaderTitle("model-test")} />

      {catalogHasError && treeCatalog.entries.length > 0 && (
        <ModelTestCatalogNotice
          errors={c.catalogErrors}
          onRetry={c.retryCatalog}
          retrying={c.catalogRetrying}
        />
      )}

      {/* 工作流库「测试」直送的结果（#6358）：选中了就说一句「点生成即可」，
          落不了位就说清是哪一条判据没过 —— 诉求原文是「如果不能跳转要说明原因」，
          静默停在空态等于什么都没说。点一下即消，不常驻占版面。 */}
      {openNotice !== null && (
        <div
          className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed ${
            openNotice.kind === "selected"
              ? "bg-info/10 text-info-strong"
              : "bg-warning/10 text-warning-strong"
          }`}
          data-testid="model-test-open-notice"
          role="status"
        >
          <span className="min-w-0 flex-1">{openNotice.text}</span>
          <Button
            className="h-auto shrink-0 p-0 text-xs underline"
            onClick={() => {
              setOpenNotice(null);
            }}
            variant="ghost"
          >
            知道了
          </Button>
        </div>
      )}

      {/* 历史页「重试」带来的预填提示（#4841）：亮出来源任务，说清下一步是
          「点生成才算重试」；用户改任意输入后预填层退场，这条也随之消失。 */}
      {c.reprintPrefill?.sourceTaskId !== undefined && (
        <p
          className="bg-info/10 text-info-strong flex items-center gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed"
          role="status"
        >
          <History className="size-4 shrink-0" data-icon="inline-start" />
          <span>
            已从历史任务
            <Hint label={c.reprintPrefill.sourceTaskId}>
              <code className="bg-canvas mx-1 rounded px-1 py-0.5 font-mono">
                {c.reprintPrefill.sourceTaskId.slice(0, 8)}
              </code>
            </Hint>
            预填参数 —— 确认后点「生成」开始重试；改动任意输入即恢复普通测试。
          </span>
        </p>
      )}

      <div className="flex flex-col items-start gap-4 lg:flex-row">
        {/* ── 左栏：用途 / 模式 / 模型 一棵树（拆成子组件 —— §12.13；
            空态与「生成中」徽标的说明见 `LeftColumn`）── */}
        <LeftColumn c={c} tree={treeCatalog} unencapsulated={unencapsulated} />

        {/* ── 中栏 + 右栏包一层（ISSUE #4978）：左栏在窄窗口下也侧立吸附，
            不再参与堆叠；右栏窄窗口落到表单下方，xl 起仍三栏并排。 ── */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-4 lg:flex-col xl:flex-row xl:items-start">
            {/* ── 中栏：统一输入 + 生成 CTA（未选模型时给三步引导）──
                max-h 与左栏同口径（ISSUE #4983/#4991）：xl 下三栏各自封顶在
                显示区域高度、超出在栏内滚动，页面本身不再出现滚动条。 */}
            <div className="flex min-w-0 flex-1 flex-col gap-4 xl:max-h-[calc(100dvh-96px)] xl:overflow-y-auto">
              {hasModel ? (
                <>
                  <ModelTestInputCard
                    c={c}
                    cancelled={cancelled}
                    jsonMode={jsonMode}
                    jsonText={jsonText}
                    onLocateModel={() => {
                      document
                        .getElementById("model-test-left-column")
                        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
                    }}
                    setJsonMode={setJsonMode}
                    setJsonText={setJsonText}
                    sizeFromReference={sizeFromReference}
                  />

                  {/* 多模型并排对比（#5716）：复用同一组表单值并行触发各格生成，
                      结果 / 耗时 / 状态 / 错误各格独立，单格可取消。 */}
                  <ModelTestComparePanel
                    candidates={c.candidates.map((candidate) => {
                      const value = candidateValue(candidate);
                      return { label: c.candidateLabels[value] ?? candidate.name, value };
                    })}
                    kind={c.kind}
                    mode={c.mode}
                    onCancel={c.cancelGenerate}
                    onRun={(sessionKeys) => {
                      for (const sessionKey of sessionKeys) {
                        void c.generate(sessionKey, c.values, c.referenceImages);
                      }
                    }}
                    runs={c.runs}
                    sessions={c.sessions}
                  />

                  {/* 执行日志放中栏：紧贴生成动作（进度 → 日志），列宽也容得下
                  等宽字体行，不再挤在窄右栏里 */}
                  <LogsCard
                    failed={c.error !== null && !cancelled}
                    logs={c.taskLogs}
                    onOpenScreen={c.taskId === null ? undefined : openLogScreen}
                  />
                  <ModelTestRunHistory
                    generating={c.generating}
                    onClear={c.clearRuns}
                    onRetry={(run) => {
                      /* 只恢复参数到表单（#5715）：真实调用仍要用户再点「生成」。 */
                      c.restoreRun(run);
                    }}
                    onScopeChange={setRunScope}
                    runs={runsForScope(
                      c.runs,
                      runScope,
                      modelTestSessionKey(c.kind, c.mode, c.selectedModel),
                    )}
                    scope={runScope}
                  />
                </>
              ) : (
                <OnboardingPanel c={c} />
              )}
            </div>

            {/* ── 右栏：产物 / 请求与响应（选中模型后才出现）── */}
            {hasModel && (
              <ModelTestResultPanel
                c={c}
                excerptPretty={excerptPretty}
                identity={identity}
                onExcerptPretty={setExcerptPretty}
              />
            )}
          </div>
        </div>
      </div>

      {/* 大屏查看日志弹窗（与历史记录 / 队列页同一份；task 为 null 时不渲染）。 */}
      <QueueTaskLogModal
        onClose={() => {
          setLogTarget(null);
        }}
        task={logTarget}
      />
    </DocumentFrame>
  );
}
