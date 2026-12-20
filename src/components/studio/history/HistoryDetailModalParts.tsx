import { Folder, X } from "lucide-react";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { taskStatusLabel } from "~/lib/task-state";
import {
  modelLabelOf,
  modeLabelOf,
  STATUS_BADGE_CLASS,
  taskDurationTextOf,
} from "./history-list-derive";
import type { useHistoryDetailActions } from "./hooks/use-history-detail-actions";
import type { TaskDetail } from "./history-types";
import { Button } from "~/components/ui/button";

/**
 * 历史任务详情弹窗 —— 纯展示层（规范 17 §17.2 第③层）：图片网格 + 工坊参数（工坊发起时）+ 工作流参数 + 打开目录/下载工作流。
 * 不再有独立提示词块与「生成参数」卡：它们与参数表重复（同一提示词出现两次），且只看硬编码键名，
 * 反而过滤掉种子等关键参数；现在一切参数按来源分块，名字取工作流 IO 作者标签（workflowIO）。
 * 派生在 history-detail-derive.ts、动作在 hooks/use-history-detail-actions.ts、网络在 lib/…；本文件只排版与上抛。
 * 「重试 / 评分收藏 / 放大重绘」等编辑性入口已从这里撤走（相关记录）：详情只看——
 * 重试走任务卡（带参预填测试模型），评分收藏与放大重绘不再有这个弹窗入口。
 */
/**
 * 详情头部：标题 / 状态 / 模式模型 / 生成耗时 + 目录与工作流动作。
 * 从 `HistoryDetailModal` 抽出，避免主组件函数超过 400 行硬闸（规范 §12.13）。
 */
export const DetailHeader = ({
  actions,
  current,
  firstImage,
  onClose,
  sourceLabel,
}: {
  actions: ReturnType<typeof useHistoryDetailActions>;
  current: TaskDetail | null;
  firstImage: TaskDetail["images"][number] | undefined;
  onClose: () => void;
  sourceLabel: string;
}) => {
  return (
    <div className="border-border-subtle relative flex items-center justify-between gap-3 border-b px-6 pt-4 pb-3.5">
      {/* 左侧两行（相关记录）：标题 + 状态一行，「模式 + 模型名」一行 ——
          与历史列表卡首行同一套身份信息（modeLabelOf / modelLabelOf 同一出处），
          进详情后仍能认出这是哪次提交、用的什么模型。 */}
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-ink-bright text-lg leading-snug font-bold">
          任务详情
          {current ? (
            <span
              className={`ml-2.5 inline-flex items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-2 align-middle text-xs font-medium ${STATUS_BADGE_CLASS[current.status] ?? "bg-subtle text-ink-muted"}`}
            >
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {taskStatusLabel(current.status)}
            </span>
          ) : null}
        </h3>
        {current ? (
          <div className="flex items-center gap-2">
            <span className="bg-subtle text-ink-muted text-2xs shrink-0 rounded-full px-2 py-0.5">
              {modeLabelOf(current.type)}
            </span>
            <TruncatedText className="text-ink-strong min-w-0 truncate text-xs font-medium">
              {modelLabelOf(current)}
            </TruncatedText>
            {taskDurationTextOf(current) !== null && (
              <Hint label="生成耗时（领取 → 终态；旧任务无领取时刻时含排队时间）">
                <span className="bg-subtle text-ink-muted text-2xs shrink-0 rounded px-1.5 py-0.5 tabular-nums">
                  耗时 {taskDurationTextOf(current)}
                </span>
              </Hint>
            )}
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <Hint
          label="在系统文件管理器中打开本次生成的目录（图片 / 视频 / 音频 / workflow.json / manifest.json 都在这里）"
          wrap
        >
          <Button
            className="border-border text-ink-muted hover:border-border-strong hover:text-ink gap-1.5 rounded-lg px-2.5 text-xs font-medium"
            disabled={current === null || current.id === "" || actions.openFolderBusy}
            onClick={() => {
              if (current === null || current.id === "") {
                return;
              }
              void actions.openFolder(current.id);
            }}
            size="xs"
            variant="outline"
          >
            <Folder data-icon="inline-start" size={12} />
            打开目录
          </Button>
        </Hint>
        {firstImage !== undefined && firstImage.localPath !== "" && (
          <div className="flex items-center gap-2">
            <Hint
              label="下载本次执行实际用到的工作流 JSON（含当时的节点与参数，工作流模板后续改动也不影响复现）"
              wrap
            >
              <Button
                className="border-border text-ink-muted hover:border-border-strong hover:text-ink rounded-lg px-2.5 text-xs font-medium"
                disabled={actions.downloading}
                onClick={() => {
                  if (current === null || current.id === "") {
                    return;
                  }
                  void actions.downloadWorkflow(current.id);
                }}
                size="xs"
                variant="outline"
              >
                下载工作流
              </Button>
            </Hint>
            <Hint label={sourceLabel}>
              <span className="bg-subtle text-ink-muted text-3xs hidden rounded px-1.5 py-0.5 sm:inline">
                {sourceLabel}
              </span>
            </Hint>
          </div>
        )}
        <Button
          aria-label="关闭"
          className="text-ink-muted hover:text-ink-bright"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <X data-icon="inline-start" size={16} />
        </Button>
      </div>
    </div>
  );
};
