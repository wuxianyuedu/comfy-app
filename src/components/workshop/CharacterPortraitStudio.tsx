"use client";

// ── 角色定妆照区块（规范 17 §17.2 第③层：只渲染 + 上抛）────────────────────
// 定妆照 = 按角色提示词生成的「人物基准图」，后续分镜图以它作参考图。
// 一次生图常常不满意，故本区块保留历次结果（本地 / 远端 / 外部导入）供挑选，
// 挑中的一张写在角色上（character.portraitUrl）。业务与网络全在
// hooks/use-character-portrait.ts 与 lib/workshop/character-portrait-client.ts。

import { Button } from "~/components/ui/button";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { ShotSizePicker } from "~/components/workshop/ShotSizePicker";
import type {
  PortraitSession,
  PortraitSessionActions,
} from "~/components/workshop/hooks/use-character-portrait";
import { portraitCandidates } from "~/lib/workshop/character-portrait";
import type { Character } from "~/lib/workshop/types";
import { ModelCascadeSelect, type ModelSelection } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { usePortraitHistory } from "./hooks/use-portrait-history";
import {
  canGeneratePortrait,
  isPortraitBusy,
  PortraitCandidates,
  PortraitGateHints,
  PortraitSessionPanel,
  portraitGenerateLabel,
  portraitGenerateTarget,
  portraitImportLabel,
  portraitPositivePrompt,
  resolvePortraitFocus,
} from "./CharacterPortraitStudioParts";

/** 定妆照区块需要的全部上下文：会话（controller 常驻）+ 模型选择（#4834）。 */
export type CharacterPortraitContext = {
  actions: PortraitSessionActions;
  /** 本入口的模型选择（统一级联；候选含本地工作流与远端模型）。 */
  modelSelection: ModelSelection;
  onModelSelectionChange: (next: ModelSelection) => void;
  onOpenModelAdapters: () => void;
  session: PortraitSession;
};

type Props = {
  character: Character;
  portrait: CharacterPortraitContext;
};

/** 单张角色卡里的「定妆照」区块：生成 / 导入 / 挑选。 */
export const CharacterPortraitStudio = ({ character, portrait }: Props) => {
  const { session, actions, modelSelection, onModelSelectionChange, onOpenModelAdapters } =
    portrait;
  /* 导入定妆照：隐藏 input + 选完复位收进`ui/file-picker`。 */
  const importPicker = useFilePicker({
    accept: "image/*",
    onPick: (file) => {
      void actions.importFile(character, file);
    },
  });

  /** 会话消息只挂在发起它的那张卡上，别的角色卡不重复展示同一份进度与日志。 */
  const { busy, focused, importing } = resolvePortraitFocus(session, character.id);
  /* 模型候选（#4834 统一级联）：按选中模型分流本地工作流 / 远端 API 两条通道。 */
  const catalog = useModelCatalog("image", modelSelection.mode);
  const selectedCandidate = catalog.resolveCandidate(modelSelection.model);
  /* 旧草稿 / 外部写入的角色可能没有 positivePrompt（ISSUE #5527）：缺字段按空串，
   * 只是「不可生成」，不许把整段打挂。 */
  const positivePrompt = portraitPositivePrompt(character);
  const hasPrompt = positivePrompt.trim() !== "";
  const canGenerate = canGeneratePortrait(hasPrompt, session, selectedCandidate);

  const { history, historyFailed, historyOpen, historyRows, loadHistory, sessionLogRows } =
    usePortraitHistory(session.log);

  const candidates = portraitCandidates(character);

  return (
    /* SAFETY: 类型断言已复核 */
    <div className="bg-subtle mt-3 rounded-lg p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="text-ink-muted text-xs font-medium">定妆照</p>
        {/* 模型选择（#4834 统一级联）：定妆照只出「文生图」一档模式；候选含
            本地工作流（按模型标签显示）与远端 API 模型，生成时按候选分流。 */}
        <ModelCascadeSelect
          emptyHint="short"
          kind="image"
          modes={["T2I"]}
          onSelectionChange={onModelSelectionChange}
          selection={modelSelection}
        />
        <ShotSizePicker
          disabled={session.busy}
          onChange={(size) => {
            actions.patch({ size });
          }}
          value={session.size}
        />
        <Button
          className="h-auto rounded-md px-3 py-1.5"
          disabled={!canGenerate}
          onClick={() => {
            void actions.generate(character, portraitGenerateTarget(selectedCandidate));
          }}
          size="xs"
          variant="primary-solid"
        >
          {portraitGenerateLabel(busy, candidates.length)}
        </Button>
        <Button
          className="border-border text-ink hover:bg-surface h-auto rounded-md px-3 py-1.5"
          disabled={isPortraitBusy(session)}
          onClick={importPicker.open}
          size="xs"
          variant="outline"
        >
          {portraitImportLabel(importing)}
        </Button>
        <FilePicker {...importPicker.inputProps} />
      </div>

      <PortraitGateHints
        hasPrompt={hasPrompt}
        onOpenModelAdapters={onOpenModelAdapters}
        selectedCandidate={selectedCandidate}
      />

      <PortraitSessionPanel
        busy={busy}
        focused={focused}
        history={history}
        historyFailed={historyFailed}
        historyOpen={historyOpen}
        historyRows={historyRows}
        loadHistory={loadHistory}
        session={session}
        sessionLogRows={sessionLogRows}
      />

      {/* 候选：历次生成与导入的图都在这里，点一张即定为定妆照 */}
      <PortraitCandidates
        actions={actions}
        candidates={candidates}
        character={character}
        session={session}
      />
    </div>
  );
};
