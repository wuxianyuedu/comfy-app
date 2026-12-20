"use client";

/**
 * 「实际使用」测试弹窗（规范 17 §17.2 第③层）。
 * 按用途真实调用一次，路径 / 提示词 / 尺寸 / 额外字段均可自定义；图片 / 视频
 * 消耗提供方额度（弹窗内有预告）。交互态与动作由 `useUsageTestDialogs` 承载。
 */

import {
  MEDIA_URL_NOTICE,
  USAGE_FIELD_PRESETS,
  hasUsageFieldKey,
} from "~/lib/llm/usage-test-config";
import type { UsageTestKind } from "~/lib/llm/usage-test-client";
import { AlertTriangle, Check, Hourglass, Plus, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { Hint } from "~/components/ui/hint";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";

import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { fixed } from "~/lib/number-format";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";
import type { UsageTestDialogs, UsageTestDialogState } from "../hooks/use-usage-test-dialogs";
import { UsageVideoModeQuickPick, UsageFieldEditor } from "./UsageTestDialogParts";

const USAGE_TEST_KIND_LABELS: Record<UsageTestKind, string> = {
  chat: "文本",
  image: "图片",
  video: "视频",
};
/** 调用结果面板：成功与失败、文本 / 图片 / 视频，以及未完成任务的「继续等待」出口。 */
const UsageTestResultPanel = ({
  c,
  d,
  usageTest,
  result,
}: {
  c: ReadySettingsPageController;
  d: UsageTestDialogs;
  /** 非空由调用方保证：仅在有结果且不在调用中时渲染。 */
  result: NonNullable<UsageTestDialogState["result"]>;
  usageTest: NonNullable<UsageTestDialogState>;
}) => {
  return (
    <>
      <div className="mb-3">
        {result.ok ? (
          <>
            <p className="bg-success/10 text-success-strong mb-2 rounded-lg px-3 py-2 text-xs">
              {result.detail}
              {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据 */}
              {result.elapsedMs !== null &&
                result.elapsedMs !== undefined &&
                ` · 耗时 ${fixed(result.elapsedMs / 1000, 1) ?? "0"}s`}
            </p>
            {result.chatText !== undefined && result.chatText !== "" && (
              <p className="border-border/50 bg-surface-row max-h-40 overflow-y-auto rounded-lg border p-3 text-xs whitespace-pre-wrap">
                {result.chatText}
              </p>
            )}
            {result.imageUrl !== undefined && result.imageUrl !== "" && (
              <MediaThumbnail
                alt="生成结果"
                className="border-border/50 max-h-56 w-full rounded-lg border"
                src={result.imageUrl}
              />
            )}
            {result.videoUrl !== undefined && result.videoUrl !== "" && (
              <Hint label="在系统默认浏览器中打开生成的视频">
                <Button
                  className="text-primary-strong h-auto items-center gap-1 p-0 text-xs font-medium"
                  onClick={() => {
                    void c.openExternalUrl(result.videoUrl ?? "");
                  }}
                  variant="link"
                >
                  打开生成的视频
                </Button>
              </Hint>
            )}
            {result.savedPath !== undefined && result.savedPath !== "" && (
              <Hint label="本次产出的内容已在本地 temp 子目录保存一份">
                <p className="border-border/50 bg-surface-row text-ink-muted text-2xs mt-2 rounded-lg border px-3 py-2 break-all">
                  已保存到本地：
                  <span className="font-mono">{result.savedPath}</span>
                </p>
              </Hint>
            )}
            {result.pending === true &&
              result.taskId !== undefined &&
              result.taskId !== "" &&
              !usageTest.querying && (
                <div className="bg-warning/10 text-warning-strong mt-2 rounded-lg px-3 py-2 text-xs">
                  <p className="flex items-center gap-1.5 font-medium">
                    <Hourglass className="size-4 shrink-0" />
                    <span>
                      视频仍在生成中（不是失败），已提交到提供方， 生成通常需数十秒到几分钟。
                    </span>
                  </p>
                  <p className="text-ink-muted mt-1 break-all">任务 ID：{result.taskId}</p>
                  <Button
                    className="mt-2 h-auto items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    disabled={usageTest.querying}
                    onClick={() => {
                      void d.continueUsageWait();
                    }}
                    variant="warning-solid"
                  >
                    {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据 */}
                    {usageTest.querying ? (
                      <Spinner className="text-primary-foreground size-3" />
                    ) : (
                      "继续等待并获取结果"
                    )}
                  </Button>
                </div>
              )}
          </>
        ) : (
          /* 失败结果就地给「为什么 + 怎么重试」（#5990 P3，§3.16.2 第 8 条）：
             重试入口是页脚那枚「执行测试」，这里点名指过去。 */
          <p className="bg-destructive/10 text-danger-strong rounded-lg px-3 py-2 text-xs break-all">
            调用失败：{result.detail}。检查提示词 / 尺寸 / 额外字段后点「执行测试」重试。
          </p>
        )}
      </div>
    </>
  );
};
export const UsageTestDialog = ({
  c,
  d,
  usageTest,
}: {
  c: ReadySettingsPageController;
  d: UsageTestDialogs;
  /** 非空由调用方保证：仅在弹窗打开时渲染。 */
  usageTest: NonNullable<UsageTestDialogState>;
}) => {
  /* 关闭语义（Esc / 点遮罩）交给 `ui/dialog`：此前自绘遮罩 div + 手写
     `onClick`，Esc 与焦点归还都没有。 */
  /* mode 快捷选择的当前值：fields 里的 mode 值合法（在预设清单内、非坏值）
   * 才回填 ToggleGroup，否则给空数组（全不选）。 */
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          d.closeUsageTest();
        }
      }}
      open
    >
      {/* 本弹窗自绘关闭按钮（见下方 header）——必须关掉基元的内置那枚，
          否则会渲染出两枚重叠的 ✕（见 `ui/dialog` 的 `showCloseButton`）。 */}
      <DialogContent
        aria-label={`实际调用测试 · ${USAGE_TEST_KIND_LABELS[usageTest.kind]}`}
        className="bg-transparent p-0 ring-0"
        popupClassName="max-w-md"
        showCloseButton={false}
      >
        <div
          className={`border-border bg-surface ${OVERLAY_MAX_HEIGHT} w-full max-w-md overflow-y-auto rounded-2xl border p-5 shadow-2xl`}
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="u-title">实际调用测试 · {USAGE_TEST_KIND_LABELS[usageTest.kind]}</h3>
            <Button
              aria-label="关闭"
              className="text-ink-muted hover:text-ink"
              onClick={() => {
                d.closeUsageTest();
              }}
              size="icon-sm"
              variant="ghost"
            >
              <X className="size-4" data-icon="inline-start" />
            </Button>
          </div>

          {/* 接口地址 / 端点路径 / API Key 不再展示：
                弹窗打开时按条目配置预填（openUsageTest），API Key 留空
                即回落条目密钥——高级定制仍可在模型编辑弹窗里改。 */}
          <FormField className="mb-3" id="usage-test-prompt" label="提示词">
            {(a11y) => (
              <Textarea
                {...a11y}
                className="border-border text-ink bg-surface-2 resize-y"
                onChange={(event) => {
                  d.patchUsageTest({ prompt: event.target.value });
                }}
                rows={2}
                value={usageTest.prompt}
              />
            )}
          </FormField>

          {usageTest.kind === "image" && (
            <>
              <FormField className="mb-3" id="usage-test-size" label="尺寸">
                {(a11y) => (
                  <Input
                    {...a11y}
                    className="border-border text-ink bg-surface-2"
                    onChange={(event) => {
                      d.patchUsageTest({ size: event.target.value });
                    }}
                    placeholder="1024x1024"
                    type="text"
                    value={usageTest.size}
                  />
                )}
              </FormField>
            </>
          )}

          {usageTest.kind === "video" && (
            <>
              <FormField className="mb-3" id="usage-test-size" label="尺寸（可选，留空 = 不传）">
                {(a11y) => (
                  <Input
                    {...a11y}
                    className="border-border text-ink bg-surface-2"
                    onChange={(event) => {
                      d.patchUsageTest({ size: event.target.value });
                    }}
                    placeholder="如 720P（Agnes Flash 固定值）或 1280x704"
                    type="text"
                    value={usageTest.size}
                  />
                )}
              </FormField>
            </>
          )}

          {/* 这一处**没有单一控件**（下方是逐字段的行编辑器），所以标签行
              只是小标题 —— 不传 `id`，`FormField` 用 `useId` 兜一份不参与
              关联的 id（`htmlFor` 指向不存在的元素没有副作用，但也不该硬写
              一个假的）。说明文字走 `hint`。 */}
          <FormField
            className="mb-2"
            hint={
              <>
                每个字段用「字段名 + 值」两格填，替代原先手填整段 JSON；值可为 文本 / 数字 /
                图片（点「上传」选本地图片，或点「链接」直接粘贴公网图片地址）。 数值自动按数字 /
                布尔解析（如 seed 填 42 即数字）。
                {usageTest.kind !== "chat" && (
                  <>
                    {" "}
                    <AlertTriangle className="mr-0.5 inline size-4 align-middle" />
                    {MEDIA_URL_NOTICE}
                  </>
                )}
              </>
            }
            label="请求体额外字段"
          />

          {usageTest.kind === "video" && <UsageVideoModeQuickPick d={d} usageTest={usageTest} />}

          <UsageFieldEditor d={d} usageTest={usageTest} />

          {(usageTest.kind === "image" || usageTest.kind === "video") && (
            <div className="mb-3">
              <p className="text-ink-soft text-2xs mb-1.5">
                固定名称字段可一键添加，无需手输拼错 （images / first_frame / seed 等）：
              </p>
              <div className="flex flex-wrap gap-1.5">
                {USAGE_FIELD_PRESETS.map((preset) => {
                  const already = hasUsageFieldKey(usageTest.fields, preset.key);
                  return (
                    <Hint
                      key={preset.key}
                      label={already ? `已有 ${preset.key} 字段行，直接改那行即可` : preset.hint}
                    >
                      <Button
                        className={`text-2xs rounded-full px-2 ${already ? "bg-primary/5 border-primary/50 text-primary" : "text-ink-muted hover:text-ink border-border"}`}
                        onClick={() => {
                          d.addPresetField(preset.key);
                        }}
                        size="xs"
                        variant="outline"
                      >
                        <Plus className="size-4" data-icon="inline-start" /> {preset.key}
                        {already && (
                          <span className="ml-0.5 inline-flex items-center">
                            <Check className="size-4" />
                          </span>
                        )}
                      </Button>
                    </Hint>
                  );
                })}
              </div>
            </div>
          )}

          {(usageTest.kind === "image" || usageTest.kind === "video") && (
            <p className="bg-warning/10 text-warning-strong text-2xs mb-3 flex items-start gap-1.5 rounded-lg px-3 py-2">
              <AlertTriangle className="size-4 shrink-0" />
              <span>会真实调用生成接口并消耗提供方额度。</span>
            </p>
          )}

          {usageTest.running && (
            <p className="text-ink-muted mb-3 flex items-center gap-2 text-xs">
              <Spinner />
              正在按实际用法调用…
            </p>
          )}

          {usageTest.querying && !usageTest.running && (
            <p className="bg-info/10 text-info-strong mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
              <Spinner />
              正在继续等待视频生成完成…（不会重复提交）
            </p>
          )}

          {usageTest.result && !usageTest.running && (
            <UsageTestResultPanel c={c} d={d} result={usageTest.result} usageTest={usageTest} />
          )}

          <div className="mt-4 flex justify-end gap-2">
            <Button
              className="text-ink-muted h-auto rounded-lg px-4 py-2 text-sm"
              onClick={() => {
                d.closeUsageTest();
              }}
              variant="outline"
            >
              关闭
            </Button>
            <Button
              className="h-auto rounded-lg px-4 py-2 text-sm font-semibold"
              disabled={usageTest.running || usageTest.querying || !usageTest.prompt.trim()}
              onClick={() => {
                void d.runUsageTest();
              }}
            >
              {usageTest.querying ? "等待中…" : usageTest.running ? "调用中…" : "执行测试"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
