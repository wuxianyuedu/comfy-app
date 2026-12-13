"use client";

/**
 * 角色设计主从双栏（`CharacterDesigner`）：左侧角色列表、右侧卡编辑 + 生成 / 提取编排。
 *
 * 三件纯展示件与两条属性字符串小工具在 `./CharacterDesignerParts`，卡编辑面板在
 * `./CharacterCardEditor` —— 本文件只留编排（选中态、生成与提取流程、增删动作）。
 * 依赖显式注入（`extract` / `portrait` 由工坊 controller 传入），未注入时按遗留
 * 独立使用场景降级。
 */

import React from "react";
import { textHandler } from "~/lib/form-props";
import { EmptyState } from "~/components/ui/empty-state";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { useCharacterLoraOptions } from "./hooks/use-character-lora-options";
import type { Character, StyleRef } from "~/lib/workshop/types";
import { buildCharacterPrompt, buildCharacterNegative } from "~/lib/workshop/prompt-builder";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import {
  channelOptionValue,
  channelProviderLabel,
  parseChannelOption,
} from "~/lib/workshop/channel-options";
import type { CharacterPortraitContext } from "~/components/workshop/CharacterPortraitStudio";
import { useLLM } from "~/components/workshop/LLMContext";
import {
  newCharacter,
  useCharacterAiFlow,
  useCharacterExtractFlow,
} from "./hooks/use-character-flows";
import { ExtractToolbar } from "~/components/workshop/ExtractToolbar";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { ExitReminder, exitReminderSignal } from "~/components/ui/use-exit-reminder";
import { CharacterListRow } from "./CharacterDesignerParts";
import { CharacterCardEditor } from "./CharacterCardEditor";
import type { ExtractSession, ExtractSessionActions } from "./hooks/use-workshop-pipeline";

type Props = {
  characters: Array<Character>;
  /** 提取会话（busy/progress/日志）已收归工坊 controller，经 props 注入；
   * 未注入（遗留/独立使用场景）时退化为本组件内的局部会话。 */
  extract?: { actions: ExtractSessionActions; session: ExtractSession };
  onCharactersChange: (c: Array<Character>) => void;
  /** 定妆照会话与生成通道配置（同样收归 controller，经 props 注入）。
   * 未注入时不渲染定妆照区块，遗留/独立使用场景不受影响。 */
  portrait?: CharacterPortraitContext;
  /** 工坊流水线的剧本 markdown(既有状态,经 props 传入,不改变数据归属) */
  scriptMarkdown?: string;
  styles: Array<StyleRef>; // available Skill styles
};

/** 判断导入内容是否为 JSON(角色卡 JSON 走结构化解析,其余按剧本 markdown 解析) */
/** 把角色描述字符串拆成下拉选项数组（兼容中/英文逗号、顿号与空白分隔）。
 * 旧项目里保存的角色可能缺新字段（如 temperament），入参按可缺失兜底。 */

export const CharacterDesigner = ({
  characters,
  styles,
  onCharactersChange,
  scriptMarkdown,
  extract,
  portrait,
}: Props) => {
  const [brief, setBrief] = React.useState("");
  /* 主从双栏的选中项：缺省第一张角色卡；新增角色后自动切到新卡，删除后回落到新的第一张。 */
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const selectedCharacter =
    characters.find((character) => character.id === selectedId) ?? characters[0] ?? null;
  const { config, openSettings } = useLLM();
  /* 文本模型级联（#4834）：一句话生成 / AI 润色共用 genSel 一个选择；
   * 候选与测试模型页同一份，存储格式仍是通道值（local::<m> | remote::<m>）。 */
  const chatCatalog = useModelCatalog("chat", "");

  /* 角色 LoRA 绑定的候选（模型库 loras 目录，#2622 FR-QA-02③）。 */
  const { options: loraFiles, loading: lorasLoading } = useCharacterLoraOptions();

  /* 提取/导入 与 一句话生成/AI 润色 两个分域各自沉在 sub-hook
   * （与 useStoryboardExtractFlow 同族）；依赖显式注入，返回形状与
   * 原内联实现逐字段一致。 */
  const {
    extractChannelValue,
    setExtractChannelValue,
    extractBusy,
    extractStatus,
    extractProgress,
    extractError,
    extractionLog,
    hasScript,
    handleExtract,
    handleImportFile,
  } = useCharacterExtractFlow({
    characters,
    styles,
    onCharactersChange,
    scriptMarkdown,
    extract,
    config,
    openSettings,
  });
  const {
    genEffective,
    genSelectValue,
    gen,
    genProgress,
    genStatus,
    genError,
    setGenSel,
    handleAIGenerate,
    handleAICard,
    aiAction,
  } = useCharacterAiFlow({
    characters,
    styles,
    onCharactersChange,
    update,
    brief,
    setBrief,
    config,
    openSettings,
  });

  function update(id: string, patch: Partial<Character>) {
    onCharactersChange(
      characters.map((character) => {
        if (character.id !== id) {
          return character;
        }
        const next = {
          ...character,
          ...patch,
          /* 工坊手改 / AI 润色都抬高 rev（#2623）：人工裁决的新鲜度判据靠它，
           * 旧裁决随 rev 变大自动失效。 */
          rev: (character.rev ?? 0) + 1,
        };
        // Recompute prompts
        const style = styles.find((candidate) => candidate.slug === next.skillSlug);
        next.positivePrompt = buildCharacterPrompt(next, style);
        next.negativePrompt = buildCharacterNegative(next, style);
        if (style?.defaultParams) {
          next.params = { ...style.defaultParams };
        }
        return next;
      }),
    );
  }

  function remove(id: string) {
    const next = characters.filter((character) => character.id !== id);
    onCharactersChange(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? null);
    }
  }

  function add() {
    const created = newCharacter();
    onCharactersChange([...characters, created]);
    setSelectedId(created.id);
  }

  return (
    /* 容器挂「有会丢的东西」的信号：角色列表非空就说明这一屏有用户敲出来的内容，
       切到别的阶段 / 别的视图时它们会随之消失。判据在 CSS（`globals.css`
       的 `[data-exit-reminder]:has(~ [data-dirty])`），这里只负责把信号摆出来 ——
       组件本身零状态、零定时器（详见 `ui/use-exit-reminder` 的文件头）。 */
    <div className="flex-col gap-4" {...exitReminderSignal(characters.length > 0)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="u-title">
            角色设计
            <span className="text-ink-muted">({characters.length})</span>
          </h3>
          <p className="text-ink-soft mt-1 text-xs">
            左侧选择角色，右侧编辑形象、特征与参考；提示词会随字段自动合成。
          </p>
        </div>
        <Button
          className="border-border text-primary-strong hover:bg-subtle h-auto rounded-lg px-3 py-1.5"
          onClick={add}
          size="xs"
          variant="outline"
        >
          + 新建角色
        </Button>
      </div>

      {/* 提示条是 `[data-dirty]` 的**后继兄弟** —— 选择器用的是 `~`，
          挂到祖先上就永远命不中（那正是这条判据最容易的静默失效方式）。 */}
      <ExitReminder className="text-ink-faint text-2xs px-1 leading-relaxed">
        切走这一阶段后这里的角色会被清空。
      </ExitReminder>

      {/* 快速创建：一句话生成 / 从剧本提取，两块并列；有角色之后也不收起来
          （继续加人是最常见的动作）。 */}
      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        <div className="border-border bg-surface rounded-xl border p-3">
          <div className="mb-2">
            <p className="text-primary-strong flex items-center text-xs font-medium">
              <Icon className="mr-1" name="sparkles" size={16} />
              用一句话生成角色
            </p>
            <p className="text-ink-soft text-2xs mt-1 leading-relaxed">
              临时补人，不依赖剧本设定；
              {hasScript
                ? "当前已有剧本，推荐优先用「从剧本提取角色」。"
                : "当前没有剧本，可先从这里生成。"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ModelCascadeSelect
              emptyHint="short"
              kind="chat"
              onSelectionChange={(next) => {
                const candidate = chatCatalog.resolveCandidate(next.model);
                setGenSel(
                  channelOptionValue(candidate?.local === false ? "remote" : "local", next.model),
                );
              }}
              selection={{ mode: "", model: parseChannelOption(genSelectValue).model }}
            />
            <input
              onChange={textHandler(setBrief)}
              value={brief}
              /* Enter 触发 AI 生成（Shift+Enter 不触发）；生成中不响应。 */
              {...enterCommit({
                onCommit: () => {
                  if (!gen.busy) {
                    void handleAIGenerate();
                  }
                },
                excludeShift: true,
              })}
              className="border-border bg-bg focus:border-primary min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none"
              placeholder="例如：一位穿唐装的白发剑客，气质孤傲"
            />
            <Button
              className="h-auto rounded-lg px-3 py-2"
              disabled={!brief.trim() || gen.busy}
              onClick={handleAIGenerate}
              size="xs"
              variant={hasScript ? "outline" : "primary-solid"}
            >
              {gen.busy ? "生成中…" : "AI 生成"}
            </Button>
          </div>
          {/* 一句话生成角色的执行日志（模型调用过程/原文/成功/失败，独立展示不与提取区混杂） */}
          {(gen.busy || genProgress || genStatus || genError) && (
            <div className="mt-2">
              {gen.busy && (
                <p className="text-primary-strong text-xs">
                  {genProgress
                    ? "正在生成角色…"
                    : `正在调用 ${channelProviderLabel(genEffective.provider)} · ${
                        genEffective.model || "当前配置"
                      } 生成角色…`}
                </p>
              )}
              {gen.busy && genProgress && (
                <Disclosure
                  className="text-primary-strong bg-bg/60 text-2xs rounded-lg px-3 py-2"
                  defaultOpen
                  marker="caret"
                  trigger="生成过程"
                >
                  <pre className="text-ink-soft text-2xs mt-1 max-h-40 overflow-y-auto leading-relaxed break-all whitespace-pre-wrap">
                    {genProgress}
                  </pre>
                </Disclosure>
              )}
              {genStatus && !genError && (
                <p className="text-primary-strong mt-1 text-xs">{genStatus}</p>
              )}
              {genError && (
                <p className="bg-destructive/10 text-destructive mt-1 rounded-lg px-3 py-2 text-xs">
                  {genError}
                </p>
              )}
            </div>
          )}
        </div>

        {/* 从剧本提取角色：独立区块，分组下拉（工具/本地/远端）+ 提取 */}
        <ExtractToolbar
          busy={extractBusy}
          channelValue={extractChannelValue}
          description={
            hasScript
              ? "沿用剧本已写好的设定；当前有剧本，推荐先走这条。"
              : "暂无剧本文本；先写剧本，或用左侧一句话生成临时补人。"
          }
          emphasize={hasScript}
          errorText={extractError}
          executionLog={extractionLog}
          extractDisabled={!hasScript}
          extractDisabledReason="未获取到剧本文本(在「剧本」阶段编写后可提取)。仍可用「外部导入」载入角色卡 JSON 或人物清单。"
          logStage="character"
          modelEmptyHint="short"
          onChannelValueChange={(value) => {
            setExtractChannelValue(value);
          }}
          onExtract={() => {
            void handleExtract();
          }}
          onImportFile={(file) => {
            void handleImportFile(file);
          }}
          progressText={extractProgress}
          statusText={extractStatus}
          title="从剧本提取角色"
        />
      </div>

      {characters.length === 0 ? (
        <EmptyState
          action={
            <Button onClick={add} size="xs" variant="outline">
              添加第一个角色
            </Button>
          }
          className="py-10 text-sm"
          description="还没有角色。可以从剧本提取、用一句话生成，或手动新建后填写形象与特征。"
          minHeightClass="min-h-40"
          title="还没有角色"
          variant="page"
        />
      ) : (
        /* 主从双栏：左侧角色列表负责总览与切换，右侧只编辑当前选中项。 */
        <div className="grid min-w-0 gap-3 xl:grid-cols-[240px_minmax(0,1fr)]">
          <aside aria-label="角色列表" className="min-w-0">
            <div className="border-border bg-surface rounded-xl border p-2">
              <div className="text-ink-muted text-2xs flex items-center justify-between px-1.5 pt-0.5 pb-1.5">
                <span>角色</span>
                <span className="tabular-nums">{characters.length}</span>
              </div>
              <div className="flex flex-col gap-1">
                {characters.map((character, index) => (
                  <CharacterListRow
                    character={character}
                    index={index + 1}
                    key={character.id}
                    onSelect={() => {
                      setSelectedId(character.id);
                    }}
                    selected={selectedCharacter?.id === character.id}
                  />
                ))}
              </div>
            </div>
          </aside>
          <div className="min-w-0">
            {selectedCharacter !== null && (
              <CharacterCardEditor
                aiBusy={aiAction.isBusy(selectedCharacter.id)}
                character={selectedCharacter}
                genBusy={gen.busy}
                index={characters.indexOf(selectedCharacter) + 1}
                loraFiles={loraFiles}
                lorasLoading={lorasLoading}
                onPolish={() => {
                  void handleAICard(selectedCharacter);
                }}
                onRemove={() => {
                  remove(selectedCharacter.id);
                }}
                onUpdate={(patch) => {
                  update(selectedCharacter.id, patch);
                }}
                portrait={portrait}
                styles={styles}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
