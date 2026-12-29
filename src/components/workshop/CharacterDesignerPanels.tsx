"use client";

/** 角色设计器的拆分展示件：标题区、一句话生成卡片与主从双栏（列表 + 卡编辑）。
 *  只吃 props 与回调，不取数；编排仍留在 `CharacterDesigner` 与子 hook。 */

import type { ReactNode } from "react";
import { textHandler } from "~/lib/form-props";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { channelProviderLabel } from "~/lib/workshop/channel-options";
import type { LLMProviderType } from "~/lib/llm/types";
import type { Character, StyleRef } from "~/lib/workshop/types";
import type { CharacterPortraitContext } from "~/components/workshop/CharacterPortraitStudio";
import { CharacterListRow } from "./CharacterDesignerParts";
import { CharacterCardEditor } from "./CharacterCardEditor";

export const CharacterDesignerHeader = ({
  count,
  onCreate,
}: {
  count: number;
  onCreate: () => void;
}) => {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h3 className="u-title">
          角色设计
          <span className="text-ink-muted">({count})</span>
        </h3>
        <p className="text-ink-soft mt-1 text-xs">
          左侧选择角色，右侧编辑形象、特征与参考；提示词会随字段自动合成。
        </p>
      </div>
      <Button
        className="border-border text-primary-strong hover:bg-subtle h-auto rounded-lg px-3 py-1.5"
        onClick={onCreate}
        size="xs"
        variant="outline"
      >
        + 新建角色
      </Button>
    </div>
  );
};

function hasQuickCreateLogs(
  genBusy: boolean,
  genProgress: string,
  genStatus: string,
  genError: string,
): boolean {
  return genBusy || genProgress !== "" || genStatus !== "" || genError !== "";
}

function quickCreateProgressLabel(
  genBusy: boolean,
  genProgress: string,
  genEffective: { model: string; provider: LLMProviderType },
): string | null {
  if (!genBusy) {
    return null;
  }
  if (genProgress !== "") {
    return "正在生成角色…";
  }
  return `正在调用 ${channelProviderLabel(genEffective.provider)} · ${genEffective.model || "当前配置"} 生成角色…`;
}

function hasGeneratorProgress(genBusy: boolean, genProgress: string): boolean {
  return genBusy && genProgress !== "";
}

function quickCreateStatusVisible(genStatus: string, genError: string): boolean {
  return genStatus !== "" && genError === "";
}

export const CharacterDesignerQuickCreate = ({
  brief,
  genBusy,
  genEffective,
  genError,
  genProgress,
  genStatus,
  hasScript,
  modelSelect,
  onBriefChange,
  onGenerate,
}: {
  brief: string;
  genBusy: boolean;
  genEffective: { model: string; provider: LLMProviderType };
  genError: string;
  genProgress: string;
  genStatus: string;
  hasScript: boolean;
  modelSelect: ReactNode;
  onBriefChange: (value: string) => void;
  onGenerate: () => void;
}) => {
  const progressLabel = quickCreateProgressLabel(genBusy, genProgress, genEffective);
  return (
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
        {modelSelect}
        <input
          onChange={textHandler(onBriefChange)}
          value={brief}
          /* Enter 触发 AI 生成（Shift+Enter 不触发）；生成中不响应。 */
          {...enterCommit({
            onCommit: () => {
              if (!genBusy) {
                onGenerate();
              }
            },
            excludeShift: true,
          })}
          className="border-border bg-bg focus:border-primary min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none"
          placeholder="例如：一位穿唐装的白发剑客，气质孤傲"
        />
        <Button
          className="h-auto rounded-lg px-3 py-2"
          disabled={!brief.trim() || genBusy}
          onClick={onGenerate}
          size="xs"
          variant={hasScript ? "outline" : "primary-solid"}
        >
          {genBusy ? "生成中…" : "AI 生成"}
        </Button>
      </div>
      {/* 一句话生成角色的执行日志（模型调用过程/原文/成功/失败，独立展示不与提取区混杂） */}
      {hasQuickCreateLogs(genBusy, genProgress, genStatus, genError) && (
        <div className="mt-2">
          {progressLabel !== null && <p className="text-primary-strong text-xs">{progressLabel}</p>}
          {hasGeneratorProgress(genBusy, genProgress) && (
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
          {quickCreateStatusVisible(genStatus, genError) && (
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
  );
};

export const CharacterDesignerMasterDetail = ({
  aiBusy,
  characters,
  genBusy,
  loraFiles,
  lorasLoading,
  onPolish,
  onRemove,
  onSelect,
  onUpdate,
  portrait,
  selectedCharacter,
  styles,
}: {
  aiBusy: boolean;
  characters: Array<Character>;
  genBusy: boolean;
  loraFiles: Array<string>;
  lorasLoading: boolean;
  onPolish: (character: Character) => void;
  onRemove: (id: string) => void;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<Character>) => void;
  portrait?: CharacterPortraitContext | undefined;
  selectedCharacter: Character | null;
  styles: Array<StyleRef>;
}) => {
  return (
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
                  onSelect(character.id);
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
            aiBusy={aiBusy}
            character={selectedCharacter}
            genBusy={genBusy}
            index={characters.indexOf(selectedCharacter) + 1}
            loraFiles={loraFiles}
            lorasLoading={lorasLoading}
            onPolish={() => {
              onPolish(selectedCharacter);
            }}
            onRemove={() => {
              onRemove(selectedCharacter.id);
            }}
            onUpdate={(patch) => {
              onUpdate(selectedCharacter.id, patch);
            }}
            portrait={portrait}
            styles={styles}
          />
        )}
      </div>
    </div>
  );
};
