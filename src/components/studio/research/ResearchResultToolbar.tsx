"use client";

/**
 * 素材库结果区的批量动作条（维度 C · Stage 3）：并排对比开关 / 批量下载 /
 * 批量入库 / 失败批量重试。共用视图与画风库两条结果区都渲染这同一份（硬规则 20）；
 * 只读入参 + 回调，不碰取数。没有可做的事（成品不足 2 且无失败格）时整条不渲染。
 */
import { Button } from "~/components/ui/button";
import { downloadUrl } from "~/lib/browser-io";

/** 工具栏看得见的一条成品 / 失败结果（键 = 结果格键，横评格是复合键）。 */
export type ResearchToolbarResult = {
  generationParams?: Readonly<Record<string, string>> | undefined;
  key: string;
  modelName?: string | undefined;
  name: string;
  negativePrompt?: string | undefined;
  prompt?: string | undefined;
  taskId?: string | undefined;
  url?: string | undefined;
};

export const ResearchResultToolbar = ({
  compare,
  done,
  failedCount,
  generating,
  onBatchAdd,
  onCompareChange,
  onRetryFailed,
  retryFailed,
}: {
  compare: boolean;
  /** 成品格（有 url 的）；下载与批量入库的对象。 */
  done: ReadonlyArray<ResearchToolbarResult>;
  failedCount: number;
  generating: boolean;
  /** 批量入库：交回调用方开弹窗（归属 / 分类在弹窗里统一选一次）。 */
  onBatchAdd: (results: ReadonlyArray<ResearchToolbarResult>) => void;
  onCompareChange: (on: boolean) => void;
  onRetryFailed: () => void;
  /** 调用方是否具备失败批量重试能力（没有就不给按钮）。 */
  retryFailed?: boolean;
}) => {
  if (done.length < 2 && failedCount === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {done.length >= 2 ? (
        <Button
          onClick={() => {
            onCompareChange(!compare);
          }}
          size="xs"
          variant={compare ? "default" : "outline"}
        >
          {compare ? "退出并排对比" : `并排对比（${String(done.length)}）`}
        </Button>
      ) : null}
      {done.length > 0 ? (
        <Button
          onClick={() => {
            done.forEach((item, index) => {
              if (item.url !== undefined) {
                downloadUrl(item.url, `${item.name}-${String(index + 1)}.png`);
              }
            });
          }}
          size="xs"
          variant="outline"
        >
          {`批量下载（${String(done.length)}）`}
        </Button>
      ) : null}
      {done.length > 0 ? (
        <Button
          onClick={() => {
            onBatchAdd(done);
          }}
          size="xs"
          variant="outline"
        >
          {`批量入库（${String(done.length)}）`}
        </Button>
      ) : null}
      {failedCount > 0 && retryFailed === true && !generating ? (
        <Button
          onClick={() => {
            onRetryFailed();
          }}
          size="xs"
          variant="outline"
        >
          {`重试全部失败（${String(failedCount)}）`}
        </Button>
      ) : null}
    </div>
  );
};
