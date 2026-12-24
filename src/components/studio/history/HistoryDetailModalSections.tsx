"use client";

import { ViewableImage } from "~/components/ui/image-viewer";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Disclosure } from "~/components/ui/disclosure";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { mediaPreviewUrl } from "~/lib/media/media-url";
import { isImageFilenameValue, isPromptParamRow, kvValueText } from "./history-detail-derive";
import type { deriveWorkflowParams, deriveWorkshopParams } from "./history-detail-derive";
import type { TaskDetail } from "./history-types";

export type HistoryDetailModalSectionsProps = {
  current: TaskDetail;
  hasParams: boolean;
  paramRows: ReturnType<typeof deriveWorkflowParams>["rows"];
  rawJsonText: string;
  referenceImages: Array<string>;
  topLevelEntries: ReturnType<typeof deriveWorkflowParams>["topLevelEntries"];
  workshopParams: ReturnType<typeof deriveWorkshopParams>;
};

type PromptCellProps = { text: string };
type ParamImageProps = { name: string };

/** 提示词这类长文案在参数表里的展示格：定高 + 纵向滚动。 */
const PromptValueCell = ({ text }: PromptCellProps) => {
  return (
    <span className="text-ink-bright block h-24 overflow-y-auto break-words whitespace-pre-wrap">
      {text}
    </span>
  );
};

/** 图片参数值：小缩略图 + 文件名。 */
const ParamImageValue = ({ name }: ParamImageProps) => {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="border-border-subtle size-14 shrink-0 overflow-hidden rounded-md border">
        <ViewableImage
          alt={`参数图片 ${name}`}
          className="h-full w-full object-cover"
          label={`参数图片 ${name}`}
          src={mediaPreviewUrl(name)}
        />
      </span>
      <span className="min-w-0 flex-1 break-words">{name}</span>
    </span>
  );
};

/** 详情正文的参数区：参考图、错误、工坊参数、工作流参数与原始 JSON。 */
export const HistoryDetailModalSections = ({
  current,
  hasParams,
  paramRows,
  rawJsonText,
  referenceImages,
  topLevelEntries,
  workshopParams,
}: HistoryDetailModalSectionsProps) => {
  return (
    <>
      {referenceImages.length > 0 && (
        <div>
          <div className="flex items-center gap-2">
            {/* 字号走具名档 text-xs：字面 px 档有棘轮闸（只许降不许升），
                          新增调用点必须用 @theme 具名档（契约 §Typography）。 */}
            <p className="text-ink-muted text-xs font-semibold">参考图</p>
            <span className="text-ink-fainter text-2xs ml-auto">
              {`${String(referenceImages.length)} 张`}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {referenceImages.map((name, index) => (
              <div
                className="border-border-subtle relative overflow-hidden rounded-xl border"
                key={`${String(index)}:${name}`}
              >
                <ViewableImage
                  alt={`参考图 ${index + 1}`}
                  className="h-44 w-full object-cover"
                  label={`参考图 ${index + 1}`}
                  src={mediaPreviewUrl(name)}
                />
                <TruncatedText className="bg-surface-2 text-ink text-2xs absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded px-2 py-0.5">
                  {name}
                </TruncatedText>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 提示词与「生成参数」（种子 / 步数 / CFG）都走下面的参数块：
 提示词本来就是工作流的 IO 参数（工坊发起时是「工坊参数」），
 种子这类也一样 —— 单独再摆一份只会与参数表重复，而那份卡片
 还会把种子从参数表里过滤掉（用户实测：「参数乱糟糟的」）。 */}

      {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据 */}
      {current.error !== undefined && current.error !== null && current.error !== "" && (
        <div className="bg-destructive/10 text-destructive rounded-lg p-2.5 text-xs">
          错误：{current.error}
        </div>
      )}

      {/* 工坊参数：工坊对外值（提示词 / 反向 / 首尾帧 / 帧数）单独
 摆一块 —— 它们不是工作流的 IO 端口，混在同一张表里会让
 「哪些是工坊给的、哪些是工作流收的」分不清。 */}
      {workshopParams.length > 0 && (
        <div>
          <p className="text-ink-muted mb-2.5 text-xs font-semibold">工坊参数</p>
          <KeyValueRows
            className="border-border rounded-xl"
            items={workshopParams.map((row) => ({
              id: row.id,
              key: row.label,
              value:
                row.value === undefined ? (
                  <span className="text-ink-fainter">未提供</span>
                ) : (
                  /* 「默认值」角标与值同行、放行首：堆在值下方时行高被
                                  相邻长值撑开会吊在半空，读起来像别的单元格的注脚。 */

                  <span className="flex items-start gap-1">
                    {row.source === "default" ? (
                      <span className="bg-subtle text-ink-fainter text-2xs shrink-0 rounded px-1.5 py-0.5">
                        默认值
                      </span>
                    ) : null}
                    {isPromptParamRow(row.id) ? (
                      /* 提示词定高滚动：长提示词不再把弹窗拉长。 */
                      <PromptValueCell text={kvValueText(row.value)} />
                    ) : isImageFilenameValue(row.value) ? (
                      /* 图片参数值：缩略图 + 文件名。 */
                      <ParamImageValue name={row.value} />
                    ) : (
                      kvValueText(row.value)
                    )}
                  </span>
                ),
              title: row.label,
            }))}
            keyClassName="bg-canvas text-ink-muted w-56 max-w-none px-4 py-3.5 font-sans text-xs font-medium"
            keyWrap
            layout="table"
            mono={false}
            valueClassName="text-ink px-4 py-3.5 text-xs"
          />
        </div>
      )}

      {hasParams && (
        <div>
          <p className="text-ink-muted mb-2.5 text-xs font-semibold">工作流参数</p>

          {paramRows.length > 0 && (
            <KeyValueRows
              className="border-border rounded-xl"
              items={paramRows.map((row) => ({
                id: row.id,
                /* 显示工作流 IO 的作者标签（「prompt」而不是
                             `replace`）；查不到标签时它自己就是 pin 名。 */
                key: row.label,
                value:
                  row.value === undefined ? (
                    <span className="text-ink-fainter">未提供</span>
                  ) : (
                    <span className="flex items-start gap-1">
                      {row.source === "default" ? (
                        <span className="bg-subtle text-ink-fainter text-2xs shrink-0 rounded px-1.5 py-0.5">
                          默认值
                        </span>
                      ) : null}
                      {/* 提示词同样定高滚动：按 IO 作者
                                   标签也能识别（`replace` 的标签是 `prompt`）。 */}
                      {isPromptParamRow(row.id, row.name, row.label) ? (
                        <PromptValueCell text={kvValueText(row.value)} />
                      ) : isImageFilenameValue(row.value) ? (
                        /* 图片参数值：缩略图 + 文件名。 */
                        <ParamImageValue name={row.value} />
                      ) : (
                        kvValueText(row.value)
                      )}
                    </span>
                  ),
                /* 悬停补上原始 pin 名：排查问题 / 对 ComfyUI 报错时
                             用的是程序名，作者改的名字对不上。 */
                title: `${row.label}（${row.name}）`,
              }))}
              keyClassName="bg-canvas text-ink-muted w-56 max-w-none px-4 py-3.5 font-sans text-xs font-medium"
              keyWrap
              layout="table"
              mono={false}
              valueClassName="text-ink px-4 py-3.5 text-xs"
            />
          )}
          {topLevelEntries.length > 0 && (
            <Disclosure
              className="border-border bg-canvas-deep text-ink-muted hover:text-ink-strong h-11 rounded-xl border px-4 text-xs font-medium"
              marker="caret"
              trigger={`原始 JSON · ${topLevelEntries.length + (paramRows.length ? 1 : 0)} 个字段`}
            >
              <pre className="border-border-subtle text-ink-faint text-2xs max-w-full border-t p-3 break-all whitespace-pre-wrap">
                {rawJsonText}
              </pre>
            </Disclosure>
          )}
        </div>
      )}
    </>
  );
};
