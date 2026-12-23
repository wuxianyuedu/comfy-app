"use client";

import { useState } from "react";
import type { CharacterFormValues } from "../CharacterEditDialog";
import { resolveGenerateTargetIds } from "../CharacterLibraryParts";
import type { CharacterListItem, CharacterLibraryController } from "./use-character-library-types";

/** 角色库各弹层（预置 / 批量生图 / 详情 / 手工建档 / 两种删除确认）的本地状态与动作。 */
export type CharacterLibraryDialogsState = {
  closeDetail: () => void;
  closeEdit: () => void;
  closeGenerate: () => void;
  closeSeed: () => void;
  editInitial: CharacterFormValues | null;
  editOpen: boolean;
  editTargetId: string | null;
  generateOpen: boolean;
  generateTarget: CharacterListItem | null;
  generateTargetIds: Array<string>;
  openCreate: () => void;
  openEdit: (id: string) => void;
  openGenerate: () => void;
  openPortraitDelete: () => void;
  openRegenerate: (id: string) => void;
  openSeed: () => void;
  portraitClose: () => void;
  portraitConfirm: () => void;
  portraitDeleteOpen: boolean;
  removeTargetCharacter: CharacterListItem | null;
  seedOpen: boolean;
  submitEdit: (values: CharacterFormValues) => Promise<boolean>;
  submitGenerate: (workflowId: string, limit: number, ids: Array<string>) => void;
  submitSeed: (count: number) => void;
};

export function useCharacterLibraryDialogs(input: {
  controller: CharacterLibraryController;
  selectingCharacters: boolean;
}): CharacterLibraryDialogsState {
  const { controller: c, selectingCharacters } = input;
  const [seedOpen, setSeedOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  /** 详情里点「重新生图」时记录目标角色（弹窗标题与单发语义用）。 */
  const [regenerateTargetId, setRegenerateTargetId] = useState<string | null>(null);
  /** 手工建档弹窗：editTargetId 非空 = 编辑该角色（初值在 editInitial）；
   *  null = 新建。初值在点「编辑」那一刻从详情行固化，不随后续刷新漂。 */
  const [editTargetId, setEditTargetId] = useState<string | null>(null);
  const [editInitial, setEditInitial] = useState<CharacterFormValues | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  /** 详情候选删除的 ConfirmDialog 开关（沿用角色库的非阻塞确认纪律）。 */
  const [portraitDeleteOpen, setPortraitDeleteOpen] = useState(false);

  const removeTargetCharacter = c.items.find((item) => item.id === c.removeTarget) ?? null;
  const generateTarget = c.items.find((item) => item.id === regenerateTargetId) ?? null;
  const generateTargetIds = resolveGenerateTargetIds(
    regenerateTargetId,
    selectingCharacters,
    c.selectedCharacterIds,
  );

  /** 手工建档提交：编辑走 update（只改档案三字段，名字锁定），新建走 create。 */
  const submitEdit = async (values: CharacterFormValues): Promise<boolean> => {
    const ok =
      editTargetId === null
        ? await c.createCharacter(values)
        : await c.updateCharacter(editTargetId, {
            archetype: values.archetype,
            description: values.description,
            gender: values.gender,
          });
    if (ok) {
      setEditOpen(false);
      setEditTargetId(null);
    }
    return ok;
  };

  /** 打开「编辑」：初值取自当前详情行（详情弹窗开着 ⇒ 数据已在）。 */
  const openEdit = (id: string) => {
    const row = c.detail;
    if (row === null || row.id !== id) {
      return;
    }
    setEditTargetId(id);
    setEditInitial({
      archetype: row.archetype,
      description: row.description,
      gender: row.gender,
      name: row.name,
    });
    setEditOpen(true);
  };

  const openCreate = () => {
    setEditTargetId(null);
    setEditInitial(null);
    setEditOpen(true);
  };

  const closeEdit = () => {
    setEditOpen(false);
    setEditTargetId(null);
  };

  const openGenerate = () => {
    setRegenerateTargetId(null);
    setGenerateOpen(true);
  };

  const openRegenerate = (id: string) => {
    setRegenerateTargetId(id);
    setGenerateOpen(true);
  };

  const closeGenerate = () => {
    setGenerateOpen(false);
    setRegenerateTargetId(null);
  };

  const closeDetail = () => {
    c.closeDetail();
    setPortraitDeleteOpen(false);
  };

  const submitSeed = (count: number) => {
    void c.seed(count).then((ok) => {
      if (ok) {
        setSeedOpen(false);
      }
    });
  };

  const submitGenerate = (workflowId: string, limit: number, ids: Array<string>) => {
    void c.enqueueGeneration(workflowId, limit, ids).then((ok) => {
      if (ok) {
        closeGenerate();
      }
    });
  };

  const portraitConfirm = () => {
    void c.deleteSelectedPortraits().then((ok) => {
      if (ok) {
        setPortraitDeleteOpen(false);
      }
    });
  };

  return {
    closeDetail,
    closeEdit,
    closeGenerate,
    closeSeed: () => {
      setSeedOpen(false);
    },
    editInitial,
    editOpen,
    editTargetId,
    generateOpen,
    generateTarget,
    generateTargetIds,
    openCreate,
    openEdit,
    openGenerate,
    openPortraitDelete: () => {
      setPortraitDeleteOpen(true);
    },
    openRegenerate,
    openSeed: () => {
      setSeedOpen(true);
    },
    portraitClose: () => {
      setPortraitDeleteOpen(false);
    },
    portraitConfirm,
    portraitDeleteOpen,
    removeTargetCharacter,
    seedOpen,
    submitEdit,
    submitGenerate,
    submitSeed,
  };
}
