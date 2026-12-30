"use client";

/**
 * 「添加 / 编辑模型」弹窗（规范 17 §17.2 第③层，#3501）。
 *
 * 一条模型声明「属于哪个供应商」+ 自己的**接口格式** / 窗口 / 输出上限 / 输入类型 /
 * 能力 / 推理映射；Base URL 与 API Key 属于供应商，不在这里重复填（历史行若带模型级
 * 接口覆盖，保存时原样保留，见 `modelSaveDraft`）。
 *
 * 接口格式为什么在模型上（#3517）：同一供应商下文本 / 图片 / 视频模型可能各用一套
 * 协议（`chat/completions` vs `responses` vs `v1/messages`），供应商级只有一个选择时
 * 必然有一条链探不通。弹窗把「格式 + 供应商 Base URL」拼出的最终请求地址直接显示，
 * 用户不用心算路径段。
 *
 * 图像 / 视频模型按用途分叉渲染（#3618 补充）：它们的「API 格式」下拉、
 * 智能配置、上下文窗口 / 输出上限、高级配置这些文本协议的配置全部不出现，
 * 换成按用途给词表的「接口端点」下拉（#3656：词表 `REMOTE_MEDIA_ENDPOINT_OPTIONS`，
 * 落库在模型级适配器存档 `RemoteModelAdaptersDoc.endpointPath`（#3622/#3659 的
 * 同一份存储）；没选 = 用途默认第一项，最终请求地址在提示里展示）。
 *
 * 交互态与提交在 `use-provider-model-dialogs`（第②层），字段规则在
 * `~/lib/llm/provider-form`（纯函数）。
 */

import { useState } from "react";

import { ChevronDownIcon, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { textHandler } from "~/lib/form-props";
import {
  LLM_API_FORMATS,
  LLM_API_FORMAT_LABELS,
  REMOTE_MEDIA_ENDPOINT_OPTIONS,
  formatContextWindow,
  joinApiUrl,
  requestUrlForFormat,
} from "~/lib/llm/provider-types";
import { REMOTE_MODEL_KINDS, REMOTE_MODEL_KIND_LABELS } from "~/lib/llm/types";

import type { ModelDialog, ProviderModelDialogs } from "../hooks/use-provider-model-dialogs";
import type { SettingsProviders } from "../hooks/use-settings-providers";
import { ModelAdvancedFieldset } from "./ProviderModelDialogParts";

/** 额外请求体字段折叠块的静态文案（模块级常量：JSX 属性不塞长串）。 */
const EXTRA_BODY_HINT =
  '透传进请求体，覆盖运行时默认组装；空 = 不发送。按厂商文档原样抄即可，例如：{"extra_body":{"response_format":{"type":"json_object"}}}';

const EXTRA_BODY_PLACEHOLDER =
  '{\n  "extra_body": { "response_format": { "type": "json_object" } }\n}';

/** 「额外请求体字段（JSON · 透传）」折叠块（#3626）：**文本 / 图像 / 视频三种 kind
 *  都出现**（厂商扩展不分协议）。这一格整体未配置 = 请求体零变化；配了就原样盖进
 *  请求体、覆盖运行时默认组装同名键。从主函数拆出来（规范 §12.13 函数长度硬闸）。 */
function formErrorOf(error: string | null | undefined): string | null {
  return error ?? null;
}

const ModelExtraBodyFieldset = ({
  d,
  defaultOpen,
}: {
  d: ProviderModelDialogs;
  defaultOpen: boolean;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <fieldset className="border-border mb-3 rounded-xl border p-3">
      <Button
        aria-expanded={open}
        className="text-ink/80 hover:text-ink -mx-1 h-auto rounded px-1 py-0.5 text-sm font-medium"
        onClick={() => {
          setOpen((prev) => !prev);
        }}
        variant="ghost"
      >
        <ChevronDownIcon
          aria-hidden
          className={`size-3.5 transition-transform ${open ? "" : "-rotate-90"}`}
          data-icon="inline-start"
        />
        额外请求体字段（JSON · 透传）
      </Button>

      {open && (
        <FormField
          className="mt-3"
          error={formErrorOf(d.modelErrors.extraBody)}
          hint={EXTRA_BODY_HINT}
          id="model-extra-body"
          label="额外请求体字段"
        >
          {(a11y) => (
            <Textarea
              {...a11y}
              className="border-border bg-surface-2 text-ink placeholder:text-ink-muted/50 focus-visible:border-primary h-auto min-h-20 rounded-lg px-3 py-2 font-mono text-xs leading-relaxed"
              onChange={textHandler((extraBody) => {
                d.patchModelForm({ extraBody });
              })}
              placeholder={EXTRA_BODY_PLACEHOLDER}
              rows={4}
              spellCheck={false}
              value={d.modelForm.extraBody}
            />
          )}
        </FormField>
      )}
    </fieldset>
  );
};
function modelDialogTitleOf(dialog: NonNullable<ModelDialog>): string {
  return dialog.mode === "edit" ? "编辑模型" : "添加模型";
}

function modelDialogDerived(
  d: ProviderModelDialogs,
  dialog: NonNullable<ModelDialog>,
  p: SettingsProviders,
) {
  const providerId = dialog.mode === "add" ? dialog.providerId : dialog.model.providerId;
  const provider = p.providers.find((candidate) => candidate.id === providerId);
  const providerBaseUrl = provider?.baseUrl ?? "";
  const isChat = d.modelForm.kind === "chat";
  const mediaOptions: ReadonlyArray<string> =
    d.modelForm.kind === "chat" ? [] : REMOTE_MEDIA_ENDPOINT_OPTIONS[d.modelForm.kind];
  const mediaEndpointUrl =
    !isChat && d.modelForm.endpointPath !== ""
      ? joinApiUrl(providerBaseUrl, d.modelForm.endpointPath)
      : "";
  return {
    isChat,
    mediaEndpointUrl,
    mediaOptions,
    provider,
    providerBaseUrl,
    requestUrl: requestUrlForFormat(providerBaseUrl, d.modelForm.apiFormat),
    windowPreview: formatContextWindow(Number(d.modelForm.contextWindow) || null),
  };
}

export const ProviderModelDialog = ({
  d,
  dialog,
  p,
}: {
  d: ProviderModelDialogs;
  /** 非空由调用方保证：仅在弹窗打开时渲染。 */
  dialog: NonNullable<ModelDialog>;
  p: SettingsProviders;
}) => {
  /* 图像 / 视频（#3656）：「接口端点」是下拉（词表 `REMOTE_MEDIA_ENDPOINT_OPTIONS`，
   * 生效值在表单里，库里没配 = 用途默认第一项）；下拉的触发框与选项只显示词表
   * 路径段本身（/v1 起那段），完整请求地址由下方「实际请求地址」提示承担（#3671）
   * —— 同一信息不念两遍，也不让整串地址挤爆一行。 */
  const {
    isChat,
    mediaEndpointUrl,
    mediaOptions,
    provider,
    providerBaseUrl,
    requestUrl,
    windowPreview,
  } = modelDialogDerived(d, dialog, p);
  const dialogTitle = modelDialogTitleOf(dialog);

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          d.closeModelDialog();
        }
      }}
      open
    >
      <DialogContent
        aria-label={dialogTitle}
        className="bg-transparent p-0 ring-0"
        popupClassName="max-w-lg"
        showCloseButton={false}
      >
        {/* 高度封顶要给上沿留出空隙（#3618 已落在 master，本分支沿用同一解）：
            弹窗居中定位，内容顶到 `100vh-4rem` 时上下只剩 1rem，顶部被
            3rem 的顶栏吃掉后看起来「顶着窗口上沿」；收到 `100vh-12rem`
            后上下各保底 5rem。 */}
        <div className="border-border bg-surface max-h-[calc(100vh-12rem)] w-full max-w-lg overflow-y-auto rounded-2xl border p-5 shadow-2xl">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="u-title">{dialogTitle}</h3>
              {provider && (
                <Hint label={`所属供应商：${provider.name}`}>
                  <p className="text-ink-muted text-2xs mt-0.5 truncate">
                    所属供应商：{provider.name}
                  </p>
                </Hint>
              )}
            </div>
            <Button
              aria-label="关闭"
              className="text-ink-muted hover:text-ink shrink-0"
              onClick={() => {
                d.closeModelDialog();
              }}
              size="icon-sm"
              variant="ghost"
            >
              <X aria-hidden className="size-4" data-icon="inline-start" />
            </Button>
          </div>

          {/* 智能配置：按模型名推断窗口 / 输出上限 / 输入类型 / 能力。打开时
              改模型 ID 会自动重算；关掉则完全手填。仅文本模型（#3618 补充）：
              图像 / 视频模型没有窗口 / 输出上限这些配置项。 */}
          {isChat && (
            <div className="border-border bg-surface-row mb-3 flex items-center gap-3 rounded-lg border px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-ink text-sm font-medium">智能配置</p>
                <p className="text-ink-soft text-2xs">
                  按模型 ID 推断上下文窗口、输出上限与输入类型（可再手动调整）
                </p>
              </div>
              <Switch
                aria-label="智能配置"
                checked={d.modelForm.smartConfig}
                onCheckedChange={(checked) => {
                  d.patchModelForm({ smartConfig: checked });
                }}
              />
            </div>
          )}

          <FormField
            className="mb-3"
            error={formErrorOf(d.modelErrors.name)}
            id="model-id"
            label="模型 ID"
            required
          >
            {(a11y) => (
              <Input
                {...a11y}
                className="border-border bg-surface-2 text-ink placeholder:text-ink-muted/60 focus-visible:border-primary h-auto rounded-lg px-3 py-2 text-sm"
                onChange={textHandler((name) => {
                  d.patchModelForm({ name });
                })}
                placeholder="上游要求的模型名，例如 claude-sonnet-4-5 或 gpt-4o"
                value={d.modelForm.name}
              />
            )}
          </FormField>

          <FormField className="mb-3" id="model-kind" label="用途">
            {(a11y) => (
              <SelectMenu
                {...a11y}
                autoFitFromOptions={false}
                className="text-sm"
                fullWidth
                labels={REMOTE_MODEL_KIND_LABELS}
                onChange={(next) => {
                  const kind = REMOTE_MODEL_KINDS.find((candidate) => candidate === next);
                  if (kind !== undefined) {
                    /* 用途切换连带端点词表换一套（#3656）：生效路径回到新用途的
                     * 默认第一项，旧用途选中的路径不该带到新用途上。 */
                    d.patchModelForm({
                      kind,
                      endpointPath:
                        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                        kind === "chat" ? "" : (REMOTE_MEDIA_ENDPOINT_OPTIONS[kind][0] ?? ""),
                    });
                  }
                }}
                options={REMOTE_MODEL_KINDS}
                popoverMinWidth={160}
                value={d.modelForm.kind}
              />
            )}
          </FormField>

          {isChat ? (
            <FormField
              className="mb-3"
              hint={
                providerBaseUrl === "" ? (
                  "所属供应商还没有 Base URL：先在供应商详情里填好，这里会显示最终请求地址"
                ) : (
                  <span>
                    实际请求地址：<code className="text-ink/80">{requestUrl}</code>
                  </span>
                )
              }
              id="model-api-format"
              label="API 格式"
            >
              {(a11y) => (
                <SelectMenu
                  {...a11y}
                  autoFitFromOptions={false}
                  className="text-sm"
                  fullWidth
                  labels={LLM_API_FORMAT_LABELS}
                  onChange={(next) => {
                    const apiFormat = LLM_API_FORMATS.find((format) => format === next);
                    if (apiFormat !== undefined) {
                      d.patchModelForm({ apiFormat });
                    }
                  }}
                  options={LLM_API_FORMATS}
                  popoverMinWidth={260}
                  value={d.modelForm.apiFormat}
                />
              )}
            </FormField>
          ) : (
            /* 图像 / 视频（#3656）：没有文本协议的「API 格式」下拉 —— 三种文本
             * 格式对图像 / 视频端点都无意义。「接口端点」按用途给下拉（词表
             * `REMOTE_MEDIA_ENDPOINT_OPTIONS`），没选 = 第一项（生效值在表单里，
             * 打开弹窗就已带上），下方提示展示按 Base URL 拼出的最终请求地址。 */
            <FormField
              className="mb-3"
              hint={
                providerBaseUrl === "" ? (
                  "所属供应商还没有 Base URL：先在供应商详情里填好，这里会显示最终请求地址"
                ) : (
                  <span>
                    实际请求地址：<code className="text-ink/80">{mediaEndpointUrl}</code>
                  </span>
                )
              }
              id="model-endpoint"
              label="接口端点"
            >
              {(a11y) => (
                <SelectMenu
                  {...a11y}
                  autoFitFromOptions={false}
                  className="text-sm"
                  fullWidth
                  onChange={(next) => {
                    d.patchModelForm({ endpointPath: next });
                  }}
                  options={mediaOptions}
                  popoverMinWidth={320}
                  value={d.modelForm.endpointPath}
                />
              )}
            </FormField>
          )}

          {isChat && (
            <div className="mb-3 grid grid-cols-2 gap-3">
              <FormField
                error={formErrorOf(d.modelErrors.contextWindow)}
                hint={
                  windowPreview === EMPTY_PLACEHOLDER
                    ? "常见文本模型 128K～1M；留空 = 未知"
                    : `约 ${windowPreview}`
                }
                id="model-context-window"
                label="上下文窗口"
              >
                {(a11y) => (
                  <Input
                    {...a11y}
                    className="border-border bg-surface-2 text-ink placeholder:text-ink-muted/60 focus-visible:border-primary h-auto rounded-lg px-3 py-2 text-sm"
                    inputMode="numeric"
                    onChange={textHandler((contextWindow) => {
                      d.patchModelForm({ contextWindow });
                    })}
                    placeholder="例如 200000"
                    value={d.modelForm.contextWindow}
                  />
                )}
              </FormField>
              <FormField
                error={formErrorOf(d.modelErrors.maxOutputTokens)}
                hint="单次回答最多生成多少 token"
                id="model-max-output"
                label="最大输出 Token"
              >
                {(a11y) => (
                  <Input
                    {...a11y}
                    className="border-border bg-surface-2 text-ink placeholder:text-ink-muted/60 focus-visible:border-primary h-auto rounded-lg px-3 py-2 text-sm"
                    inputMode="numeric"
                    onChange={textHandler((maxOutputTokens) => {
                      d.patchModelForm({ maxOutputTokens });
                    })}
                    placeholder="例如 8192"
                    value={d.modelForm.maxOutputTokens}
                  />
                )}
              </FormField>
            </div>
          )}

          {isChat && <ModelAdvancedFieldset d={d} defaultOpen={dialog.mode === "edit"} />}

          <ModelExtraBodyFieldset
            d={d}
            defaultOpen={dialog.mode === "edit" && d.modelForm.extraBody.trim() !== ""}
          />

          {d.modelError !== null && d.modelError !== "" && (
            <p className="bg-destructive/10 text-danger-strong mt-2 rounded-lg px-3 py-2 text-xs">
              {d.modelError}
            </p>
          )}
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              className="text-ink-muted dark:text-ink dark:hover:bg-ink/30 bg-surface-2 dark:bg-ink/25 dark:border-ink/40 mr-auto h-auto rounded-lg px-3 py-2 text-sm hover:bg-[color-mix(in_oklch,var(--color-surface-2),black_8%)]"
              onClick={() => {
                d.resetModelForm();
              }}
              variant="outline"
            >
              重置
            </Button>
            <Button
              className="text-ink-muted h-auto rounded-lg px-4 py-2 text-sm"
              onClick={() => {
                d.closeModelDialog();
              }}
              variant="outline"
            >
              取消
            </Button>
            <Button
              className="h-auto rounded-lg px-4 py-2 text-sm font-semibold"
              disabled={p.busy}
              onClick={() => {
                void d.submitModel();
              }}
            >
              {p.busy ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
