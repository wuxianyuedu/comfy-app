"use client";

// ── 「测试模型能力」**视图**（规范 §17 第③层：只渲染 + 上抛）─────────────
// 三栏 Bento 布局：左栏 = 用途 / 模式 / 模型 合并成的一棵树（布局可切换，
// ISSUE #4916 / #4952）+ 通道提示；中栏 = 统一输入 + 生成 CTA + 进度 / 告警 +
// 执行日志；右栏 = 产物 / 请求与响应（ModelTestResultPanel）。候选 / 适配器 /
// 契约 / 生成动作都在
// `hooks/use-model-test.ts`（第②层）与 `model-test-config.ts`（第①层）；
// 本文件不出现 fetch / api.*。

import { useEffect, useRef, useState } from "react";
import { ModelTestPrefillBanner } from "./ModelTestPrefillBanner";
import { LeftColumn, OnboardingPanel } from "./ModelTestLeftPanel";
import {
  ModelTestCatalogNoticeBar,
  ModelTestLogModal,
  ModelTestOpenNoticeBanner,
  modelTestLogTarget,
  type ModelTestOpenNotice,
} from "./ModelTestWorkspaceOverlays";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer";
import { PageHeader } from "~/components/ui/page-header";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems";
import { resolveSizeSource } from "~/lib/workflow/workflow-size-source";
import { takePendingModelTestOpen } from "~/lib/workflow/model-test-open";
import type { QueueTaskLogTarget } from "~/components/studio/queue/QueueTaskLogModal";
import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import { ModelTestInputCard } from "./ModelTestInputCard";
import { ModelTestCenterSections } from "./ModelTestCenterSections";
import { modelTestTargetForWorkflow } from "./model-test-open-target";
import { useModelTest } from "./hooks/use-model-test";
import { useModelTestTree } from "./hooks/use-model-test-tree";
import { useUnencapsulatedWorkflows } from "./hooks/use-unencapsulated-workflows";
import { ModelTestResultPanel } from "./ModelTestResultPanel";
import { classifyModelTestError } from "./model-test-runs";

export const ModelTestView = ({
  onConsumeReprint,
  pendingReprint,
}: {
  /** 一次性载荷消费完的回调（#4841）：工作区持有 pending state，这里落定后清。 */
  onConsumeReprint?: () => void;
  /** 历史页「重试」折好的带参载荷（#4841）：工作区经页签栈送过来的一次性
   *  载荷 —— 视图挂载后应用一次即清空（沿用 pendingCanvasWorkflow 同款形状）。 */
  pendingReprint?: ModelTestRetryPayload | null;
}) => {
  const c = useModelTest();
  const unencapsulated = useUnencapsulatedWorkflows(c.kind);
  /* 工作流库「测试」直送（#6358）：库里某条工作流点「测试」→ 切到本页并预选它
   * （预选走历史「重试」同一条预填通道，`c.reprintPrefill` 带 workflowId）。
   * 选中成功就只留一句来源提示；落不了位时把**原因**留在页面上（诉求原文：
   * 「如果不能跳转要说明原因」），读一次即消。 */
  const [openNotice, setOpenNotice] = useState<ModelTestOpenNotice | null>(null);
  /* 生效的尺寸来源（工作流级 `paramMap.sizeSource` > 模式契约 `sizeSource`）：
   *  非空时尺寸口不可配置（工坊链路本就不下发尺寸值），改为只读展示那张来源图的实际像素。 */
  const sizeSource = resolveSizeSource({
    contractSizeSource: c.contractSizeSource,
    mode: c.mode,
    paramMap: c.selectedWorkflow?.paramMap,
  });
  /* 响应摘要的显示形态：默认格式化，可切回原始单行。 */
  const [excerptPretty, setExcerptPretty] = useState(true);
  /* 「大屏查看日志」弹窗目标：存打开那一刻的快照（与 HistoryList 同款），
   * 生成态变化不重挂弹窗、不重订 SSE（#4743）。 */
  const [logTarget, setLogTarget] = useState<QueueTaskLogTarget | null>(null);
  /* 输入方式（ISSUE #4769）：统一输入表单 ⇄ JSON 粘贴，两栏内容双向同步
   * （ISSUE #4922）：切到 JSON 把当前生效值（含默认档 / 工作流默认 / 重试
   * 预填）序列化成 { mode, inputs } 预填进文本框；切回统一输入把 JSON 里
   * 认得的键解析落回表单（解析失败留在 JSON 栏，错误落反馈位）。输入方式
   * 本身由 controller 持有（另含仅本地工作流候选可用的「原生 IO」）；jsonText
   * 是纯展示态，留在视图层；解析与应用在 controller（applyJsonValues）。 */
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
    const target = modelTestLogTarget(c, cancelled);
    if (target !== null) {
      setLogTarget(target);
    }
  };

  const hasModel = c.selectedModel !== "";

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

      <ModelTestCatalogNoticeBar
        errors={c.catalogErrors}
        onRetry={c.retryCatalog}
        retrying={c.catalogRetrying}
        visible={catalogHasError && treeCatalog.entries.length > 0}
      />

      <ModelTestOpenNoticeBanner
        notice={openNotice}
        onDismiss={() => {
          setOpenNotice(null);
        }}
      />

      <ModelTestPrefillBanner payload={c.reprintPrefill} />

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
                    inputMode={c.inputMode}
                    jsonText={jsonText}
                    setInputMode={c.setInputMode}
                    setJsonText={setJsonText}
                    sizeSource={sizeSource}
                  />

                  <ModelTestCenterSections
                    c={c}
                    cancelled={cancelled}
                    onOpenLogScreen={openLogScreen}
                    runScope={runScope}
                    setRunScope={setRunScope}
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
                onExcerptPretty={setExcerptPretty}
              />
            )}
          </div>
        </div>
      </div>

      {/* 大屏查看日志弹窗（与历史记录 / 队列页同一份；task 为 null 时不渲染）。 */}
      <ModelTestLogModal
        onClose={() => {
          setLogTarget(null);
        }}
        task={logTarget}
      />
    </DocumentFrame>
  );
};
