import { useMemo } from "react";
import { HistoryProductsSection } from "./HistoryProductsSection";
import { readSpriteSheetParams } from "~/lib/media/sprite-sheet-params";
import { Skeleton } from "~/components/ui/skeleton";
import { fetchTaskWorkflow, revealTaskFolder } from "~/lib/history-detail-actions";
import { isPlainRecord } from "~/lib/is-record";
import {
  deriveReferenceImages,
  deriveTaskOrigin,
  deriveWorkflowParams,
  deriveWorkshopParams,
} from "./history-detail-derive";
import { detailErrorText } from "./history-list-derive";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { useHistoryDetailActions } from "./hooks/use-history-detail-actions";
import type { TaskDetail } from "./history-types";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { DetailHeader } from "./HistoryDetailModalParts";
import { HistoryDetailModalSections } from "./HistoryDetailModalSections";

type HistoryDetailModalProps = {
  detail: TaskDetail | null;
  /** 详情读取失败（#5697）：null = 没失败。与「不存在」分开。 */
  detailError?: string | null;
  detailId: string | null;
  detailLoading: boolean;
  /** 详情确实不存在（服务端 NOT_FOUND）—— 与「读取失败」分开（#5697）。 */
  detailMissing?: boolean;
  /** 模式契约注册表（只含用户改过的模式）：工坊参数按「任务模式 + 生效契约」枚举。
   * 为 null 时回落内置默认契约。 */
  modeContracts?: ReadonlyArray<ModeContract> | null;
  onClose: () => void;
  /** 重试读取详情（#5697）：失败态的出口。 */
  onRetryDetail?: () => void;
  /** 本任务所用工作流的 IO 定义：参数可读名从它的`label` 查（任务行里只存了
   * pin 名）。工作流已被删除时是空表，参数名如实回落 pin 名。 */
  workflowIO: WorkflowIOMap;
};

export const HistoryDetailModal = ({
  detailId,
  detail,
  detailError = null,
  detailLoading,
  detailMissing = false,
  workflowIO,
  modeContracts,
  onClose,
  onRetryDetail,
}: HistoryDetailModalProps) => {
  const actions = useHistoryDetailActions({
    openFolder: revealTaskFolder,
    fetchWorkflow: fetchTaskWorkflow,
  });

  /* 派生按依赖 memo 化（#5124）：`deriveWorkflowParams` 对每个 IO 线性查表、
   * 无提交值时扫整份 workflow 快照，`deriveWorkshopParams` 还会再算一遍参考图。
   * 父级每次重渲都重算这整套，detail / workflowIO 不变时纯属白干。 */
  const origin = useMemo(() => deriveTaskOrigin(detail), [detail]);
  /* 参考图（ISSUE #4855 / #4910）：派生层统一并集任务行 `referenceImages` 列、
   * `params.inputImage` / `params.referenceImages` 与 workflowInputs 反推
   * （存量任务行没落列，靠反推补），去重保序后逐张展示，用户不必再回列表
   * 猜「参考图是哪张」。 */
  const referenceImages = useMemo(() => deriveReferenceImages(detail), [detail]);
  /* 按来源分块：工坊发起的任务多摆一块「工坊参数」（工坊对外值），工作流直接
   * 发起的任务只有「工作流参数」—— 判据见`deriveTaskOrigin`。 */
  const workshopParams = useMemo(
    () =>
      origin === "workshop"
        ? deriveWorkshopParams(
            detail,
            detail?.type ?? null,
            modeContracts,
            workflowIO,
            referenceImages,
          )
        : [],
    [detail, modeContracts, origin, referenceImages, workflowIO],
  );
  const workflowParams = useMemo(
    () => deriveWorkflowParams(detail, workflowIO, detail?.type ?? null),
    [detail, workflowIO],
  );
  /* 原始 JSON 展示文本在渲染期序列化，折叠时也会算一遍：topLevelEntries 已由
   * workflowParams 缓存，这里把它包住，父组件因无关状态重渲时不再重复 stringify。 */
  const rawJsonText = useMemo(
    () => JSON.stringify(Object.fromEntries(workflowParams.topLevelEntries), null, 2),
    [workflowParams.topLevelEntries],
  );
  const firstImage = Array.isArray(detail?.images) ? detail.images[0] : undefined;
  /* 精灵图序列（ISSUE #6613）：任务 params 带 sprite 才是能播的产物，读不出仍当普通图。 */
  const sprite = useMemo(() => readSpriteSheetParams(detail?.params), [detail?.params]);

  if (detailId === null || detailId === "") {
    return null;
  }
  // 局部 const 让闭包 / IIFE 内的空值窄化在 TS 中稳定成立。
  const current = detail;
  const { rows: paramRows, topLevelEntries, hasAny: hasParams } = workflowParams;
  /* 快照是 DB 的 JSON 列（unknown）：先确认它是对象、`source` 是字符串再读，
   *  其余（null / 旧数据 / 非字符串）都按「磁盘回退快照」显示。 */
  const snapshot = current?.workflowSnapshot;
  const snapSource =
    isPlainRecord(snapshot) && typeof snapshot["source"] === "string"
      ? snapshot["source"]
      : undefined;
  const sourceLabel =
    snapSource === "backfill"
      ? "历史记录回填快照"
      : snapSource === "execution"
        ? "执行时自动捕获的独立快照"
        : "磁盘回退快照";

  /* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给`ui/dialog`：此前自绘遮罩 +
 手写`onClick` 关闭，Esc 没接、焦点不锁也不归还。 */
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label="任务详情"
        className="bg-transparent p-0 ring-0"
        popupClassName="max-w-280"
        showCloseButton={false}
      >
        <div
          className={`border-border bg-surface flex ${OVERLAY_MAX_HEIGHT} w-full max-w-280 flex-col overflow-hidden rounded-2xl border`}
        >
          <DetailHeader
            actions={actions}
            current={current}
            firstImage={firstImage}
            onClose={onClose}
            sourceLabel={sourceLabel}
          />
          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            {detailLoading ? (
              /* 骨架屏（ISSUE #4749）：与产物图网格同形的占位块。 */
              <div
                aria-label="加载中"
                className="grid grid-cols-2 gap-3 sm:grid-cols-3"
                role="status"
              >
                {[0, 1, 2].map((i) => (
                  <Skeleton className="aspect-square rounded-xl" key={i} />
                ))}
              </div>
            ) : current ? (
              <div className="flex flex-col gap-5">
                <HistoryProductsSection
                  images={current.images}
                  referenceImages={referenceImages}
                  sprite={sprite}
                />

                {/* 参考图（ISSUE #4855）：与「产物」同款网格，可点开看大图；文件名经
                    mediaPreviewUrl 走 /api/images 代理回读（type=input，与上传回显同一通道）。 */}
                <HistoryDetailModalSections
                  current={current}
                  hasParams={hasParams}
                  paramRows={paramRows}
                  rawJsonText={rawJsonText}
                  referenceImages={referenceImages}
                  topLevelEntries={topLevelEntries}
                  workshopParams={workshopParams}
                />
              </div>
            ) : detailError === null ? (
              /* 未找到 ≠ 读取失败：同形给「标题 + 说明 + 出口」（#6104），
                 不再用一行散文让弹层看起来卡住。 */
              <div className="flex flex-col items-start gap-3" data-history-detail-missing="true">
                <div>
                  <p className="text-ink-strong text-sm font-medium">
                    {detailErrorText(true).title}
                  </p>
                  <p className="text-ink-muted mt-1 text-sm">{detailErrorText(true).hint}</p>
                </div>
                <Button onClick={onClose} size="sm" variant="ghost">
                  关闭
                </Button>
              </div>
            ) : (
              /* 读取失败 ≠ 不存在（#5697）：此前两者共用一句「未找到任务。」——
                 请求失败也被说成「这条任务没了」，用户以为记录被删了。失败给
                 「重试」，确实不存在（服务端 NOT_FOUND）才说「不存在」。 */
              <div className="flex flex-col items-start gap-3" data-history-detail-error="true">
                <div>
                  <p className="text-ink-strong text-sm font-medium">
                    {detailErrorText(detailMissing).title}
                  </p>
                  <p className="text-ink-muted mt-1 text-sm">
                    {detailErrorText(detailMissing).hint}
                  </p>
                  {detailError !== "" && (
                    <p className="text-ink-faint text-2xs mt-1">（{detailError}）</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!detailMissing && onRetryDetail !== undefined && (
                    <Button onClick={onRetryDetail} size="sm" variant="outline">
                      重试
                    </Button>
                  )}
                  <Button onClick={onClose} size="sm" variant="ghost">
                    关闭
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
