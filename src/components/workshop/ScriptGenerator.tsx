"use client";
import React from "react";
import { textHandler } from "~/lib/form-props";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Disclosure } from "~/components/ui/disclosure";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { Textarea } from "~/components/ui/textarea";
import { SelectMenu } from "~/components/ui/select-menu";
import { FormField } from "~/components/ui/form-field";
import type { Character, ProjectMeta, ProjectType } from "~/lib/workshop/types";
import { PROJECT_TYPE_LABELS } from "~/lib/workshop/types";
import { normalizeGeneratedScriptTitle } from "~/lib/workshop/script-parser";
import { scriptVisualBibleConflicts } from "~/lib/workshop/visual-bible-conflicts";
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
  /** 已有角色卡：生成剧本时沿用既有设定并纳入提示词。 */
  characters?: Array<Character> | undefined;
  /** 左侧是否已有剧本：有内容时生成前先确认覆盖（#5949）。 */
  hasScript: boolean;
  meta: ProjectMeta;
  onMetaChange: (m: ProjectMeta) => void;
  /** 生成成功后把视线带回左侧剧本（滚动并聚焦内容区）。 */
  onRevealScript: () => void;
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

const VisualBibleFields = ({
  meta,
  onMetaChange,
}: {
  meta: ProjectMeta;
  onMetaChange: (m: ProjectMeta) => void;
}) => {
  return (
    <>
      <FormField
        className="sm:col-span-2"
        label="视觉圣经（可选）"
        labelClassName="text-ink-muted mb-1 text-xs"
      >
        {(field) => (
          <textarea
            {...field}
            className="border-border bg-bg focus:border-primary min-h-24 w-full rounded-lg border px-3 py-2 text-sm outline-none"
            onChange={(event) => {
              onMetaChange({ ...meta, visualBible: event.target.value });
            }}
            placeholder="跨镜头统一的画风、色调、镜头语言、角色/场景锚点…"
            value={meta.visualBible ?? ""}
          />
        )}
      </FormField>
      <FormField
        className="sm:col-span-2"
        label="额外负面清单（可选）"
        labelClassName="text-ink-muted mb-1 text-xs"
      >
        {(field) => (
          <textarea
            {...field}
            className="border-border bg-bg focus:border-primary min-h-20 w-full rounded-lg border px-3 py-2 text-sm outline-none"
            onChange={(event) => {
              onMetaChange({ ...meta, negativeExtra: event.target.value });
            }}
            placeholder="不想出现的内容，如：no neon, no text, no watermark"
            value={meta.negativeExtra ?? ""}
          />
        )}
      </FormField>
    </>
  );
};

type ScriptGeneratorCoreProps = Pick<Props, "characters" | "hasScript" | "meta" | "onScriptChange">;

/** 剧本生成的状态与动作：从视图组件抽出，避免组件函数超过视图热点行数上限。 */
function useScriptGenerator({
  characters,
  hasScript,
  meta,
  onScriptChange,
}: ScriptGeneratorCoreProps) {
  const [idea, setIdea] = React.useState("");
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const ai = useBusyAction();
  const [aiDraft, setAiDraft] = React.useState("");
  const [aiError, setAiError] = React.useState("");
  /** AI 生成成功提示（含本次实际使用的 本地/远端 模型） */
  const [aiStatus, setAiStatus] = React.useState("");
  /** 已有剧本时，生成前先确认覆盖。 */
  const [confirmRewrite, setConfirmRewrite] = React.useState(false);
  /** AI 生成独立选择的 本地/远端 模型（下拉值"local::<m>" /"remote::<m>"；
   * 空串 = 未手动选择，沿用全局 config 的 provider/model）。 */
  const [genSel, setGenSel] = React.useState("");
  const { config, openSettings } = useLLM();

  /** 本次生成实际生效的 provider/model 与下拉展示值（换算见 channel-options）。 */
  const genEffective = resolveChannelSelection(genSel, config);
  const genSelectValue = channelSelectionDisplayValue(genSel, config);
  /* 文本模型级联：候选与测试模型页同一份；存储格式仍是
   * 通道值（local::<m> | remote::<m>，streamChat 的 provider/model 口径不变），
   * 这里做 candidateValue ⇄ 通道值的换算（未手选时展示全局生效模型）。 */
  const chatCatalog = useModelCatalog("chat", "");
  const genSelection = { mode: "", model: parseChannelOption(genSelectValue).model };

  /** 真正的生成动作：确认覆盖之后才走到这里。 */
  async function runGenerate() {
    const { provider, model } = genEffective;
    setAiDraft("");
    setAiError("");
    setAiStatus("");
    try {
      const full = await ai.run(() =>
        streamChat({
          messages: buildScriptMarkdownMessages(meta, idea, { characters }),
          // 显式 provider+model：命中所选模型独立连接参数时改走该参数（与角色卡一致）
          opts: model ? { provider, model } : undefined,
          onToken: (token) => {
            setAiDraft((draft) => draft + token);
          },
        }),
      );
      const rawMarkdown = full.trim();
      if (!rawMarkdown) {
        throw new Error("AI 未返回有效内容");
      }
      const markdown = normalizeGeneratedScriptTitle(rawMarkdown, meta.title);
      const conflicts = scriptVisualBibleConflicts(markdown, meta);
      /* 流式回调可能没有覆盖到最后一段（或某些实现一次性回传全文）：
       * 成功时把完整稿再写一遍，供「本次生成全文」展开核对。 */
      setAiDraft(markdown);
      onScriptChange(markdown);
      setIdea("");
      setAiStatus(
        `已用 ${channelProviderLabel(provider)} · ${model || "当前配置"} 生成剧本，已写入剧本内容。${
          conflicts.length > 0 ? ` 视觉圣经提示：${conflicts.join("；")}` : ""
        }`,
      );
    } catch (error: unknown) {
      setAiError(errorMessage(error, "生成剧本失败"));
    }
  }

  function handleAI() {
    if (!idea.trim()) {
      return;
    }
    if (!config) {
      openSettings();
      return;
    }
    /* 没有生效模型时不要带空 model 发请求：就地给出可行动提示。 */
    const missing = effectiveModelError(genSel, config);
    if (missing !== null) {
      setAiError(missing);
      return;
    }
    /* 已有剧本：生成会整份覆盖，先让人确认。 */
    if (hasScript) {
      setConfirmRewrite(true);
      return;
    }
    void runGenerate();
  }

  return {
    ai,
    aiDraft,
    aiError,
    aiStatus,
    chatCatalog,
    confirmRewrite,
    genSelection,
    handleAI,
    idea,
    runGenerate,
    setConfirmRewrite,
    setGenSel,
    setIdea,
  };
}

/** 剧本工具：输入灵感/梗概 → 产出完整剧本 markdown，直接写入剧本内容。
 * 拆解与场景维护属于后续阶段（角色卡 / 场景分镜），这里只负责产出与修改剧本。 */
export const ScriptGenerator = ({
  characters,
  hasScript,
  meta,
  onMetaChange,
  onRevealScript,
  onScriptChange,
}: Props) => {
  const {
    ai,
    aiDraft,
    aiError,
    aiStatus,
    chatCatalog,
    confirmRewrite,
    genSelection,
    handleAI,
    idea,
    runGenerate,
    setConfirmRewrite,
    setGenSel,
    setIdea,
  } = useScriptGenerator({ characters, hasScript, meta, onScriptChange });
  return (
    <div className="flex flex-col gap-5">
      {/* ── 生成剧本（主操作先出场；项目信息是可选的生成参考）── */}
      <section className="border-border bg-surface rounded-xl border p-4">
        <h3 className="text-primary-strong u-title flex items-center whitespace-nowrap">
          <Icon className="mr-1.5" name="sparkles" size={16} />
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
        <div className="mt-3 flex flex-col gap-2">
          <Textarea
            className="border-border bg-bg"
            onChange={textHandler(setIdea)}
            placeholder="输入一句话灵感或粘贴一段粗稿，直接生成完整剧本…"
            rows={3}
            value={idea}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="h-auto w-fit rounded-lg px-4 py-2"
              disabled={!idea.trim() || ai.busy}
              onClick={handleAI}
              variant="outline"
            >
              {ai.busy ? (
                "AI 生成中…"
              ) : (
                <>
                  <Icon className="mr-1" data-icon="inline-start" name="sparkles" size={16} />
                  AI 生成剧本
                </>
              )}
            </Button>
            <span className="text-ink-faint text-2xs leading-relaxed">
              生成结果会写入左侧剧本，可再编辑。
            </span>
          </div>
          {idea.trim() === "" && !ai.busy && (
            <p className="text-ink-faint text-2xs leading-relaxed">
              先写一句灵感或粘贴粗稿，再生成；不填项目信息也能直接生成。
            </p>
          )}
          {ai.busy && aiDraft && (
            <pre className="bg-bg text-ink/80 max-h-48 overflow-auto rounded-lg p-3 text-xs leading-relaxed whitespace-pre-wrap">
              {aiDraft}
            </pre>
          )}
          {!ai.busy && aiDraft !== "" && (
            <Disclosure
              defaultOpen={false}
              marker="chevron"
              panelClassName="mt-2"
              trigger={<span className="text-ink-soft text-xs">本次生成全文</span>}
            >
              <pre className="bg-bg text-ink/80 max-h-48 overflow-auto rounded-lg p-3 text-xs leading-relaxed whitespace-pre-wrap">
                {aiDraft}
              </pre>
            </Disclosure>
          )}
          {aiError && (
            <div className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-xs">
              <p>{aiError}</p>
              <p className="mt-1">修改灵感后，再点一次「AI 生成剧本」重试。</p>
            </div>
          )}
          {aiStatus && !aiError && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-primary-strong text-xs">{aiStatus}</p>
              <Button onClick={onRevealScript} size="xs" variant="link">
                在左侧查看剧本 →
              </Button>
            </div>
          )}
        </div>
      </section>

      {/* ── 生成参考信息（类型 / 基调 / 梗概，可选）──
          本项目信息卡常驻在 340px 右栏（剧本阶段），字段一律纵向堆叠：
          `sm:grid-cols-2` 按视口断点分列，在窄栏里只会把每个字段再压成一半。
          默认折叠：真实必填的只有上面的灵感框，参考信息不该先拦住主操作（#5949）。 */}
      <section className="border-border bg-surface rounded-xl border p-4">
        <Disclosure
          defaultOpen={false}
          marker="chevron"
          panelClassName="mt-3"
          trigger={<span className="u-title">生成参考信息（可选）</span>}
        >
          <p className="text-ink-faint text-2xs leading-relaxed">
            类型 / 基调 / 梗概只影响生成结果，不填也能直接生成。
          </p>
          <div className="mt-3 grid gap-3">
            <FormField label="类型" labelClassName="text-ink-muted mb-1 text-xs">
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
            <FormField label="基调 / 情绪" labelClassName="text-ink-muted mb-1 text-xs">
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
              labelClassName="text-ink-muted mb-1 text-xs"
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
            <VisualBibleFields meta={meta} onMetaChange={onMetaChange} />
          </div>
        </Disclosure>
      </section>

      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="覆盖并生成"
        danger
        description="AI 生成结果会覆盖左侧现有剧本；生成后仍可再编辑。"
        onClose={() => {
          setConfirmRewrite(false);
        }}
        onConfirm={() => {
          setConfirmRewrite(false);
          void runGenerate();
        }}
        open={confirmRewrite}
        title="用 AI 结果覆盖现有剧本？"
      />
    </div>
  );
};
