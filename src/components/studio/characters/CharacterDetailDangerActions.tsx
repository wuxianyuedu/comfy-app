"use client";

import { Trash2, UserRoundX } from "lucide-react";
import { Button } from "~/components/ui/button";
import type { CharacterDetailModalProps } from "./CharacterDetailModalParts";

type CharacterDetail = NonNullable<CharacterDetailModalProps["character"]>;

export const CharacterDangerActions = ({
  character,
  deletingPortraits,
  onDeleteSelectedPortraits,
  onRemove,
  selectedPortraitUrls,
}: {
  character: CharacterDetail;
  deletingPortraits: boolean;
  onDeleteSelectedPortraits: () => void;
  onRemove: (id: string) => void;
  selectedPortraitUrls: Array<string>;
}) => (
  /* ── 危险操作区（相关记录 P1-a）── 两个删除对象不同（整角色 vs 勾选的候选立绘），
     不再与主操作同排、不再同名近义：各自点明对象、换可区分图标、走软底 danger。
     「重新生图」保持这一屏唯一实心（PRODUCT.md 原则 3）。 */
  <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t pt-3">
    <span className="text-ink-fainter text-2xs">危险操作</span>
    <Button
      onClick={() => {
        onRemove(character.id);
      }}
      size="sm"
      type="button"
      variant="danger"
    >
      <UserRoundX aria-hidden className="size-4" data-icon="inline-start" />
      删除角色
    </Button>
    <Button
      disabled={selectedPortraitUrls.length === 0 || deletingPortraits}
      onClick={() => {
        onDeleteSelectedPortraits();
      }}
      size="sm"
      type="button"
      variant="danger"
    >
      <Trash2 aria-hidden className="size-4" data-icon="inline-start" />
      {deletingPortraits ? "删除中…" : `删除 ${selectedPortraitUrls.length} 张候选立绘`}
    </Button>
  </div>
);
