"use client";

import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { CharacterDetailModal } from "./CharacterDetailModal";
import { CharacterEditDialog } from "./CharacterEditDialog";
import { CharacterGenerateDialog } from "./CharacterGenerateDialog";
import { CharacterSeedDialog } from "./CharacterSeedDialog";
import { PortraitDeleteConfirm } from "./CharacterLibraryParts";
import type { CharacterLibraryController } from "./hooks/use-character-library-types";
import type { CharacterLibraryDialogsState } from "./hooks/use-character-library-dialogs";

export type CharacterLibraryDialogsProps = {
  controller: CharacterLibraryController;
  dialogs: CharacterLibraryDialogsState;
};

/** 角色库的全部弹层：预置、批量生图、详情、手工建档、角色删除确认、候选删除确认。 */
export const CharacterLibraryDialogs = ({
  controller: c,
  dialogs: d,
}: CharacterLibraryDialogsProps) => {
  return (
    <>
      {/* 预置角色弹窗 */}
      <CharacterSeedDialog
        onClose={d.closeSeed}
        onSubmit={d.submitSeed}
        open={d.seedOpen}
        pending={c.seeding}
      />

      {/* 批量生图弹窗（工作流选择 + 本批数量） */}
      <CharacterGenerateDialog
        onClose={d.closeGenerate}
        onlyCharacterName={d.generateTarget?.name ?? null}
        onSubmit={d.submitGenerate}
        open={d.generateOpen}
        pending={c.enqueuing}
        targetIds={d.generateTargetIds}
        workflows={c.workflows}
        workflowsLoading={c.workflowsLoading}
      />

      {/* 角色详情弹窗（完整描述 + 全部标签 + 候选立绘） */}
      <CharacterDetailModal
        cancellingGeneration={c.isCancelBusy(c.detailId ?? "")}
        character={c.detail}
        deletingPortraits={c.deletingPortraits}
        history={c.history}
        historyError={c.historyError}
        historyLoading={c.historyLoading}
        onCancelGeneration={(id) => {
          void c.cancelOne(id);
        }}
        onClose={d.closeDetail}
        onDeleteSelectedPortraits={d.openPortraitDelete}
        onEdit={d.openEdit}
        onRegenerate={d.openRegenerate}
        onRemove={c.openRemove}
        onRetryHistory={c.retryHistory}
        onScore={(id) => {
          void c.scoreOne(id);
        }}
        onTogglePortraitSelection={c.togglePortraitSelection}
        open={c.detailId !== null}
        regenerating={c.enqueuing}
        scoring={c.scoring}
        selectedPortraitUrls={c.selectedPortraitUrls}
      />

      {/* 手工建档弹窗（新建 / 编辑，create / update 的消费方） */}
      <CharacterEditDialog
        initial={d.editInitial}
        key={d.editTargetId ?? "new"}
        onClose={d.closeEdit}
        onSubmit={d.submitEdit}
        open={d.editOpen}
        pending={d.editTargetId === null ? c.creating : c.updating}
      />

      {/* 角色删除确认（非阻塞，与资产库同一纪律） */}
      <ConfirmDialog
        confirmLabel="删除"
        danger
        description={
          d.removeTargetCharacter === null
            ? ""
            : `即将删除「${d.removeTargetCharacter.name}」。角色立绘文件将一并从磁盘清除；来源任务不受影响。`
        }
        onClose={c.cancelRemove}
        onConfirm={c.confirmRemove}
        open={c.removeTarget !== null}
        title="删除这个角色？"
      />

      {/* 详情候选删除确认（非阻塞，与角色 / 资产库同一纪律） */}
      <PortraitDeleteConfirm
        count={c.selectedPortraitUrls.length}
        deleting={c.deletingPortraits}
        name={c.detail?.name ?? null}
        onClose={d.portraitClose}
        onConfirm={d.portraitConfirm}
        open={d.portraitDeleteOpen}
      />
    </>
  );
};
