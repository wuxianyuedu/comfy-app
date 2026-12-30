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
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import { useCharacterLoraOptions } from "./hooks/use-character-lora-options";
import type { Character, StyleRef } from "~/lib/workshop/types";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog, type ModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { channelOptionValue, parseChannelOption } from "~/lib/workshop/channel-options";
import type { CharacterPortraitContext } from "~/components/workshop/CharacterPortraitStudio";
import { useLLM } from "~/components/workshop/LLMContext";
import { useCharacterAiFlow, useCharacterExtractFlow } from "./hooks/use-character-flows";
import { useCharacterDesignerCharacters } from "./hooks/use-character-designer-characters";
import { ExtractToolbar } from "~/components/workshop/ExtractToolbar";
import { ExitReminder, exitReminderSignal } from "~/components/ui/use-exit-reminder";
import type { ExtractSession, ExtractSessionActions } from "./hooks/use-workshop-pipeline";
import {
  CharacterDesignerHeader,
  CharacterDesignerMasterDetail,
  CharacterDesignerQuickCreate,
} from "./CharacterDesignerPanels";

type Props = {
  characters: Array<Character>;
  /** 提取会话（busy/progress/日志）已收归工坊 controller，经 props 注入；
   * 未注入（遗留/独立使用场景）时退化为本组件内的局部会话。 */
  extract?: { actions: ExtractSessionActions; session: ExtractSession };
  onCharactersChange: (c: Array<Character>) => void;
  /** 定妆照会话与生成通道配置（同样收归 controller，经 props 注入）。
   * 未注入时不渲染定妆照区块，遗留/独立使用场景不受影响。 */
  portrait?: CharacterPortraitContext;
  /** 项目类型：动画项目给角色提取追加写清发色 / 瞳色等外貌口径 */
  projectType?: string;
  /** 工坊流水线的剧本 markdown(既有状态,经 props 传入,不改变数据归属) */
  scriptMarkdown?: string;
  styles: Array<StyleRef>; // available Skill styles
  /** 视觉圣经（已知设定，含角色识别色）：提取角色时喂给模型。 */
  visualBible?: string | undefined;
};

/** 一句话生成区里的文本模型级联：候选解析与通道值换算收在调用处，
 *  `ModelCascadeSelect` 保持受控。 */
const CharacterChatModelSelect = ({
  chatCatalog,
  genSelectValue,
  setGenSel,
}: {
  chatCatalog: ModelCatalog;
  genSelectValue: string;
  setGenSel: (value: string) => void;
}) => {
  return (
    <ModelCascadeSelect
      emptyHint="short"
      kind="chat"
      onSelectionChange={(next) => {
        const candidate = chatCatalog.resolveCandidate(next.model);
        setGenSel(channelOptionValue(candidate?.local === false ? "remote" : "local", next.model));
      }}
      selection={{ mode: "", model: parseChannelOption(genSelectValue).model }}
    />
  );
};

/** 判断导入内容是否为 JSON(角色卡 JSON 走结构化解析,其余按剧本 markdown 解析) */
/** 把角色描述字符串拆成下拉选项数组（兼容中/英文逗号、顿号与空白分隔）。
 * 旧项目里保存的角色可能缺新字段（如 temperament），入参按可缺失兜底。 */

export const CharacterDesigner = ({
  characters,
  styles,
  onCharactersChange,
  scriptMarkdown,
  visualBible,
  projectType,
  extract,
  portrait,
}: Props) => {
  const [brief, setBrief] = React.useState("");
  const { selectedCharacter, setSelectedId, add, remove, update } = useCharacterDesignerCharacters({
    characters,
    onCharactersChange,
    styles,
  });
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
    visualBible,
    projectType,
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

  return (
    /* 容器挂「有会丢的东西」的信号：角色列表非空就说明这一屏有用户敲出来的内容，
       切到别的阶段 / 别的视图时它们会随之消失。判据在 CSS（`globals.css`
       的 `[data-exit-reminder]:has(~ [data-dirty])`），这里只负责把信号摆出来 ——
       组件本身零状态、零定时器（详见 `ui/use-exit-reminder` 的文件头）。 */
    <div className="flex-col gap-4" {...exitReminderSignal(characters.length > 0)}>
      <CharacterDesignerHeader count={characters.length} onCreate={add} />

      {/* 提示条是 `[data-dirty]` 的**后继兄弟** —— 选择器用的是 `~`，
          挂到祖先上就永远命不中（那正是这条判据最容易的静默失效方式）。 */}
      <ExitReminder className="text-ink-faint text-2xs px-1 leading-relaxed">
        切走这一阶段后这里的角色会被清空。
      </ExitReminder>

      {/* 快速创建：一句话生成 / 从剧本提取，两块并列；有角色之后也不收起来
          （继续加人是最常见的动作）。 */}
      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        <CharacterDesignerQuickCreate
          brief={brief}
          genBusy={gen.busy}
          genEffective={genEffective}
          genError={genError}
          genProgress={genProgress}
          genStatus={genStatus}
          hasScript={hasScript}
          modelSelect={
            <CharacterChatModelSelect
              chatCatalog={chatCatalog}
              genSelectValue={genSelectValue}
              setGenSel={setGenSel}
            />
          }
          onBriefChange={setBrief}
          onGenerate={() => {
            void handleAIGenerate();
          }}
        />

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
        <CharacterDesignerMasterDetail
          aiBusy={selectedCharacter !== null && aiAction.isBusy(selectedCharacter.id)}
          characters={characters}
          genBusy={gen.busy}
          loraFiles={loraFiles}
          lorasLoading={lorasLoading}
          onPolish={(character) => {
            void handleAICard(character);
          }}
          onRemove={remove}
          onSelect={setSelectedId}
          onUpdate={update}
          portrait={portrait}
          selectedCharacter={selectedCharacter}
          styles={styles}
        />
      )}
    </div>
  );
};
