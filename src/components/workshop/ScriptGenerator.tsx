"use client";
import React from "react";
import { textHandler } from "~/lib/form-props";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { Textarea } from "~/components/ui/textarea";
import { SelectMenu } from "~/components/ui/select-menu";
import { FormField } from "~/components/ui/form-field";
import type { ProjectMeta, ProjectType } from "~/lib/workshop/types";
import { PROJECT_TYPE_LABELS } from "~/lib/workshop/types";
import { useLLM } from "~/components/workshop/LLMContext";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import {
  channelOptionValue,
  channelProviderLabel,
  channelSelectionDisplayValue,
  effectiveModelError,
  parseChannelOption,
  resolveChannelSelection,
} from "~/lib/workshop/channel-options";
import { streamChat } from "~/lib/llm/browser";
import { buildScriptMarkdownMessages } from "~/lib/llm/prompts";
import { errorMessage } from "~/lib/error-message";

type Props = {
  meta: ProjectMeta;
  onMetaChange: (m: ProjectMeta) => void;
  onScriptChange: (markdown: string) => void;
};

const PROJECT_TYPES: Array<ProjectType> = [
  "short_video",
  "micro_film",
  "animation",
  "ad",
  "comic",
  "other",
];

/** 剧本工具：输入灵感/梗概 → 产出完整剧本 markdown，直接写入剧本内容。
 * 拆解与场景维护属于后续阶段（角色卡 / 场景分镜），这里只负责产出与修改剧本。 */
export function ScriptGenerator({ meta, onMetaChange, onScriptChange }: Props) {
  const [idea, setIdea] = React.useState("");
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const ai = useBusyAction();
  const [aiDraft, setAiDraft] = React.useState("");
  const [aiError, setAiError] = React.useState("");
  /** AI 生成成功提示（含本次实际使用的 本地/远端 模型） */
  const [aiStatus, setAiStatus] = React.useState("");
  /** AI 生成独立选择的 本地/远端 模型（下拉值"local::<m>" /"remote::<m>"；
   * 空串 = 未手动选择，沿用全局 config 的 provider/model）。 */
  const [genSel, setGenSel] = React.useState("");
  const { config, openSettings } = useLLM();

  /** 本次生成实际生效的 provider/model 与下拉展示值（换算见 channel-options）。 */
  const genEffective = resolveChannelSelection(genSel, config);
  const genSelectValue = channelSelectionDisplayValue(genSel, config);
  /* 文本模型级联（#4834 统一级联）：候选与测试模型页同一份；存储格式仍是
   * 通道值（local::<m> | remote::<m>，streamChat 的 provider/model 口径不变），
   * 这里做 candidateValue ⇄ 通道值的换算（未手选时展示全局生效模型）。 */
  const chatCatalog = useModelCatalog("chat", "");
  const genSelection = { mode: "", model: parseChannelOption(genSelectValue).model };

  async function handleAI() {
    if (!idea.trim()) {
      return;
    }
    if (!config) {
      openSettings();
      return;
    }
    /* 没有生效模型时不要带空 model 发请求（#5471）：就地给出可行动提示。 */
    const missing = effectiveModelError(genSel, config);
    if (missing !== null) {
      setAiError(missing);
      return;
    }
    // 生成剧本可独立于全局配置选 本地/远端 模型：genSel 为空则沿用全局 config。
    const { provider, model } = genEffective;
    setAiDraft("");
    setAiError("");
    setAiStatus("");
    try {
      const full = await ai.run(() =>
        streamChat({
          messages: buildScriptMarkdownMessages(meta, idea),
          // 显式 provider+model：命中所选模型独立连接参数时改走该参数（与角色卡一致）
          opts: model ? { provider, model } : undefined,
          onToken: (token) => {
            setAiDraft((draft) => draft + token);
          },
        }),
      );
      const markdown = full.trim();
      if (!markdown) {
        throw new Error("AI 未返回有效内容");
      }
      onScriptChange(markdown);
      setIdea("");
      setAiStatus(
        `已用 ${channelProviderLabel(provider)} · ${model || "当前配置"} 生成剧本，已写入剧本内容。`,
      );
    } catch (error: unknown) {
      setAiError(errorMessage(error, "生成剧本失败"));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* ── 项目信息（类型 / 基调 / 梗概，供生成时参考）──
          本项目信息卡常驻在 340px 右栏（剧本阶段），字段一律纵向堆叠：
          `sm:grid-cols-2` 按视口断点分列，在窄栏里只会把每个字段再压成一半。 */}
      <section className="border-border bg-surface rounded-xl border p-4">
        <h3 className="u-title mb-3">项目信息</h3>
        <div className="grid gap-3">
          <FormField label="类型" labelClassName="text-muted-foreground mb-1 text-xs">
            {(field) => (
              <SelectMenu
                {...field}
                className="bg-subtle! border-border! text-sm"
                /* SAFETY: 类型断言已复核 */
                labels={PROJECT_TYPE_LABELS as Record<string, string>}
                onChange={(value) => {
                  const type = PROJECT_TYPES.find((item) => item === value);
                  if (type !== undefined) {
                    onMetaChange({ ...meta, type });
                  }
                }}
                options={PROJECT_TYPES}
                placeholder="选择类型"
                value={meta.type}
              />
            )}
          </FormField>
          <FormField label="基调 / 情绪" labelClassName="text-muted-foreground mb-1 text-xs">
            {(field) => (
              <input
                {...field}
                className="border-border bg-bg focus:border-primary w-full rounded-lg border px-3 py-2 text-sm outline-none"
                onChange={(event) => {
                  onMetaChange({ ...meta, tone: event.target.value });
                }}
                placeholder="温暖治愈 / 悬疑紧张 / 史诗感"
                value={meta.tone}
              />
            )}
          </FormField>
          <FormField
            className="sm:col-span-2"
            label="一句话梗概"
            labelClassName="text-muted-foreground mb-1 text-xs"
          >
            {(field) => (
              <input
                {...field}
                className="border-border bg-bg focus:border-primary w-full rounded-lg border px-3 py-2 text-sm outline-none"
                onChange={(event) => {
                  onMetaChange({ ...meta, logline: event.target.value });
                }}
                placeholder="一个关于…的故事"
                value={meta.logline}
              />
            )}
          </FormField>
        </div>
      </section>

      {/* ── 生成剧本 ── */}
      <section className="border-border bg-surface rounded-xl border p-4">
        <h3 className="text-primary u-title flex items-center whitespace-nowrap">
          <Icon className="mr-1.5" name="sparkles" size={14} />
          生成剧本
        </h3>
        {/* 与角色卡一致：本次生成可独立选择 本地 / 远端 的哪个模型（#4834 统一级联）。
            模型选择单独占一行：它与标题并排时会被 340px 右栏压成逐字竖排。 */}
        <div className="mt-2">
          <ModelCascadeSelect
            emptyHint="short"
            kind="chat"
            onSelectionChange={(next) => {
              const candidate = chatCatalog.resolveCandidate(next.model);
              setGenSel(
                channelOptionValue(candidate?.local === false ? "remote" : "local", next.model),
              );
            }}
            selection={genSelection}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Textarea
            className="border-border bg-bg"
            onChange={textHandler(setIdea)}
            placeholder="输入一句话灵感或粘贴一段粗稿，直接生成完整剧本…"
            rows={3}
            value={idea}
          />
          <Button
            className="h-auto w-fit rounded-lg px-4 py-2"
            disabled={!idea.trim() || ai.busy}
            onClick={handleAI}
            variant="primary-solid"
          >
            {ai.busy ? (
              "AI 生成中…"
            ) : (
              <>
                <Icon className="mr-1" data-icon="inline-start" name="sparkles" size={13} />
                AI 生成剧本
              </>
            )}
          </Button>
          {ai.busy && aiDraft && (
            <pre className="bg-bg text-ink/80 max-h-48 overflow-auto rounded-lg p-3 text-xs leading-relaxed whitespace-pre-wrap">
              {aiDraft}
            </pre>
          )}
          {aiError && (
            <p className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-xs">
              {aiError}
            </p>
          )}
          {aiStatus && !aiError && <p className="text-primary text-xs">{aiStatus}</p>}
        </div>
      </section>
    </div>
  );
}
