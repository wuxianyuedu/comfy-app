"use client";
import React from "react";
import { clamp } from "~/lib/clamp";
import { numberHandler, textHandler } from "~/lib/form-props";
import { Hint } from "~/components/ui/hint";
import { SelectMenu } from "~/components/ui/select-menu";
import { Skeleton } from "~/components/ui/skeleton";
import { EmptyState } from "~/components/ui/empty-state";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { Disclosure } from "~/components/ui/disclosure";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { AttributeMultiSelect } from "~/components/workshop/AttributeMultiSelect";
import { useCharacterLoraOptions } from "./hooks/use-character-lora-options";
import { CHARACTER_ATTRIBUTES, type AttributeOptionSet } from "~/lib/workshop/character-options";
import type { Character, StyleRef } from "~/lib/workshop/types";
import { buildCharacterPrompt, buildCharacterNegative } from "~/lib/workshop/prompt-builder";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import {
  channelOptionValue,
  channelProviderLabel,
  parseChannelOption,
} from "~/lib/workshop/channel-options";
import {
  CharacterPortraitStudio,
  type CharacterPortraitContext,
} from "~/components/workshop/CharacterPortraitStudio";
import { CharacterReviewButton } from "~/components/workshop/CharacterReviewButton";
import { CharacterPerformanceRef } from "~/components/workshop/CharacterPerformanceRef";
import { useLLM } from "~/components/workshop/LLMContext";
import {
  newCharacter,
  useCharacterAiFlow,
  useCharacterExtractFlow,
} from "./hooks/use-character-flows";
import { ExtractToolbar } from "~/components/workshop/ExtractToolbar";
import { IndexDot } from "~/components/workshop/IndexDot";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { ExitReminder, exitReminderSignal } from "~/components/ui/use-exit-reminder";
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
function splitAttr(text: string | undefined | null): Array<string> {
  return (text ?? "")
    .split(/[、,，，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}
/** 把下拉选项数组合并回角色描述字符串 */
function joinAttr(items: Array<string>): string {
  return items.join("、");
}

/** 取某属性维度的配置（服装/外貌/性格/气质/风格） */
function attrSet(id: string): AttributeOptionSet {
  /* 「找不到就用首项」：首项与表的非空性是同一件事，
   * 抽取一次即可（`CHARACTER_ATTRIBUTES` 是常量，必有首项）。 */
  const fallback = CHARACTER_ATTRIBUTES[0];
  return CHARACTER_ATTRIBUTES.find((a) => a.id === id) ?? fallback;
}

/** 角色的 LoRA 绑定块（绑定下拉 + 强度输入）：从主组件切出（函数长度硬闸，§12.13）。 */
function CharacterLoraBinding({
  character,
  loraFiles,
  lorasLoading,
  update,
}: {
  character: Character;
  loraFiles: Array<string>;
  lorasLoading: boolean;
  update: (id: string, patch: Partial<Character>) => void;
}) {
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_96px]">
      <div>
        <span className="text-muted-foreground mb-1 block text-xs">绑定 LoRA（可选）</span>
        {lorasLoading ? (
          /* 骨架条（ISSUE #4749）：LoRA 清单加载中的触发器占位；文案与另两处
           * 「进行中」同用 primary（#5950）。 */
          <div className="flex flex-col gap-1.5">
            <span className="text-primary-strong text-2xs">正在读取 LoRA 清单…</span>
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
        ) : (
          <SelectMenu
            className="border-border! bg-subtle! text-sm"
            onChange={(value) => {
              update(character.id, {
                loraName: value || undefined,
                ...(value ? {} : { loraStrength: undefined }),
              });
            }}
            options={loraFiles}
            placeholder="不绑定（用工作流图内配置）"
            value={character.loraName ?? ""}
          />
        )}
      </div>
      {character.loraName !== undefined && character.loraName !== "" && (
        <div>
          <span className="text-muted-foreground mb-1 block text-xs">强度</span>
          <Input
            disabled={!character.loraName}
            inputMode="decimal"
            onChange={numberHandler((v) => {
              update(character.id, {
                loraStrength: clamp(v, 0, 2),
              });
            }, 1)}
            value={character.loraStrength === undefined ? "1" : String(character.loraStrength)}
          />
        </div>
      )}
    </div>
  );
}

/** 左列的角色行：缩略图 / 名字 / 一句描述，负责「当前在编辑谁」与快速切换。
 *  纯展示 + 回调，不取数。 */
function CharacterListRow({
  character,
  index,
  onSelect,
  selected,
}: {
  character: Character;
  index: number;
  onSelect: () => void;
  selected: boolean;
}) {
  const summary = [character.ageGender, character.costume]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(" · ");
  const portraitUrl = character.portraitUrl?.trim() ?? "";
  return (
    <Button
      aria-current={selected ? "true" : undefined}
      aria-label={`选择角色 ${character.name || "未命名角色"}`}
      className={[
        "flex h-auto w-full items-center justify-start gap-2.5 rounded-lg border px-2 py-2 text-left font-normal transition-colors",
        selected
          ? "u-selection bg-surface hover:bg-subtle"
          : "border-transparent hover:bg-subtle focus-visible:border-border",
      ].join(" ")}
      onClick={onSelect}
      type="button"
      variant="ghost"
    >
      {portraitUrl === "" ? (
        <span className="bg-subtle text-ink-faint text-2xs grid size-10 shrink-0 place-items-center rounded-md tabular-nums">
          {String(index).padStart(2, "0")}
        </span>
      ) : (
        <MediaThumbnail
          alt=""
          className="border-border size-10 shrink-0 rounded-md border object-cover"
          src={portraitUrl}
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="text-ink block truncate text-xs font-medium">
          {character.name || "未命名角色"}
        </span>
        <span className="text-muted-foreground text-2xs block truncate">
          {summary || "待补充角色描述"}
        </span>
      </span>
    </Button>
  );
}

type CharacterCardEditorProps = {
  aiBusy: boolean;
  character: Character;
  genBusy: boolean;
  index: number;
  loraFiles: Array<string>;
  lorasLoading: boolean;
  onPolish: () => void;
  onRemove: () => void;
  onUpdate: (patch: Partial<Character>) => void;
  portrait?: CharacterPortraitContext;
  styles: Array<StyleRef>;
};

/** 右列的角色编辑器：只渲染当前选中的角色，字段按语义分组。
 *  从主组件切出（§12.13 函数长度闸），不取数、不写库。 */
function CharacterCardEditor({
  aiBusy,
  character,
  genBusy,
  index,
  loraFiles,
  lorasLoading,
  onPolish,
  onRemove,
  onUpdate,
  portrait,
  styles,
}: CharacterCardEditorProps) {
  return (
    <section className="border-border bg-surface min-w-0 rounded-xl border">
      <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <IndexDot index={index} />
        <input
          aria-label="角色名"
          className="text-ink hover:border-border focus:border-primary min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm font-semibold outline-none"
          onChange={(event) => {
            onUpdate({ name: event.target.value });
          }}
          placeholder="角色名"
          value={character.name}
        />
        <Hint label="用 LLM 补全外貌/服装/性格" wrap>
          <Button
            className="border-primary/40 text-primary-strong hover:bg-primary-soft h-auto rounded-md px-2 py-1"
            disabled={aiBusy || genBusy}
            onClick={onPolish}
            size="xs"
            variant="outline"
          >
            {aiBusy ? (
              "…"
            ) : (
              <>
                <Icon className="mr-1" data-icon="inline-start" name="sparkles" size={16} />
                AI 润色
              </>
            )}
          </Button>
        </Hint>
        <CharacterReviewButton character={character} />
        <Button
          aria-label="删除角色"
          className="text-muted-foreground hover:text-danger-strong"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          <Icon data-icon="inline-start" name="trash" size={16} />
        </Button>
      </div>

      <div className="p-4">
        {/* 角色卡 = 角色描述 + 定妆照（#4834）：描述字段统一在「角色描述」一组，
            生成出的提示词与定妆照在下面各自成块。 */}
        <p className="text-muted-foreground text-2xs">角色描述</p>
        <div className="mt-1.5 grid gap-3 sm:grid-cols-2">
          <Field
            label="年龄/性别"
            onChange={(value) => {
              onUpdate({ ageGender: value });
            }}
            placeholder="25岁 女性"
            value={character.ageGender}
          />

          {/* 服装 / 外貌特征 / 性格 / 气质 / 风格 —— 穷举式多选下拉 */}
          <AttributeMultiSelect
            groups={attrSet("costume").groups}
            label={attrSet("costume").label}
            onChange={(items) => {
              onUpdate({ costume: joinAttr(items) });
            }}
            placeholder="如：唐装、风衣…"
            value={splitAttr(character.costume)}
          />
          <AttributeMultiSelect
            groups={attrSet("appearance").groups}
            label={attrSet("appearance").label}
            onChange={(items) => {
              onUpdate({ appearance: joinAttr(items) });
            }}
            placeholder="如：短发、双眼皮…"
            value={splitAttr(character.appearance)}
          />
          <AttributeMultiSelect
            groups={attrSet("personality").groups}
            label={attrSet("personality").label}
            onChange={(items) => {
              onUpdate({ personality: joinAttr(items) });
            }}
            placeholder="如：冷静、开朗…"
            value={splitAttr(character.personality)}
          />
          <AttributeMultiSelect
            groups={attrSet("temperament").groups}
            label={attrSet("temperament").label}
            onChange={(items) => {
              onUpdate({ temperament: joinAttr(items) });
            }}
            placeholder="如：清冷孤傲、知性…"
            value={splitAttr(character.temperament)}
          />
          <AttributeMultiSelect
            groups={attrSet("styleTags").groups}
            label={attrSet("styleTags").label}
            onChange={(items) => {
              onUpdate({ styleTags: items });
            }}
            placeholder="如：厚涂、国风…"
            value={character.styleTags ?? []}
          />
        </div>

        {/* 关联的风格技能 */}
        <div className="mt-3">
          <span className="text-muted-foreground mb-1 block text-xs">艺术风格（Skill）</span>
          <SelectMenu
            className="border-border! bg-subtle! text-sm"
            labels={Object.fromEntries(
              styles.map((style) => [style.slug, `${style.icon} ${style.name}`]),
            )}
            onChange={(value) => {
              onUpdate({ skillSlug: value || undefined });
            }}
            options={styles.map((style) => style.slug)}
            placeholder="不指定（使用风格标签）"
            value={character.skillSlug ?? ""}
          />
        </div>

        {/* 绑定 LoRA（FR-QA-02③ · #2622）：值在提交时落到工作流的
            「lora-name」契约口（LoraLoader 的 lora_name）；工作流没连
            该口 → unmatched 提示，用其图内 LoRA 配置。 */}
        <CharacterLoraBinding
          character={character}
          loraFiles={loraFiles}
          lorasLoading={lorasLoading}
          update={(id, patch) => {
            if (id === character.id) {
              onUpdate(patch);
            }
          }}
        />

        {/* 生成出的提示词预览：默认折叠 —— 它是派生读数，不占主编辑区；
            展开后能看到正向与负向两份最终提示词。 */}
        <Disclosure
          className="text-muted-foreground mt-3 text-xs font-medium"
          marker="caret"
          trigger="生成提示词预览（自动合成）"
        >
          <div className="bg-subtle mt-1.5 rounded-lg p-3">
            <p className="text-muted-foreground text-2xs mb-1">正向提示词</p>
            <p className="text-ink/80 text-xs leading-relaxed wrap-break-word">
              {character.positivePrompt || "填写角色信息后自动生成…"}
            </p>
            {character.negativePrompt && (
              <p className="text-muted-foreground/70 mt-2 text-xs leading-relaxed wrap-break-word">
                <span className="font-medium">负向：</span>
                {character.negativePrompt}
              </p>
            )}
          </div>
        </Disclosure>

        {/* 定妆照：按上方提示词生成 / 导入，多次结果留作候选供挑选 */}
        {portrait && <CharacterPortraitStudio character={character} portrait={portrait} />}

        {/* 表演参考（ISSUE #5325）：视频类参照，AI run 也会生成；人可在界面看 / 替换 / 清空 */}
        <CharacterPerformanceRef
          character={character}
          onUpdate={(id, patch) => {
            if (id === character.id) {
              onUpdate(patch);
            }
          }}
        />
      </div>
    </section>
  );
}

export function CharacterDesigner({
  characters,
  styles,
  onCharactersChange,
  scriptMarkdown,
  extract,
  portrait,
}: Props) {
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
        const style = styles.find((style) => style.slug === next.skillSlug);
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
            <span className="text-muted-foreground">({characters.length})</span>
          </h3>
          <p className="text-muted-foreground mt-1 text-xs">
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
            <p className="text-muted-foreground text-2xs mt-1 leading-relaxed">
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
                  <pre className="text-muted-foreground text-2xs mt-1 max-h-40 overflow-y-auto leading-relaxed break-all whitespace-pre-wrap">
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
              <div className="text-muted-foreground text-2xs flex items-center justify-between px-1.5 pt-0.5 pb-1.5">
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
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  onChange: (v: string) => void;
  placeholder?: string;
  value: string;
}) {
  return (
    <FormField label={label} labelClassName="text-muted-foreground mb-1 text-xs">
      {(a11y) => (
        <input
          {...a11y}
          className="border-border bg-bg focus:border-primary w-full rounded-md border px-2 py-1.5 text-xs outline-none"
          onChange={textHandler(onChange)}
          placeholder={placeholder}
          value={value}
        />
      )}
    </FormField>
  );
}
