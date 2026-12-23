"use client";

/** 角色设计器的角色列表状态与增删改动作（选中项、提示词重算、rev 递增）。
 *  从主组件拆出，视图只负责组合展示件与两条流程 hook。 */

import { useState } from "react";
import type { Character, StyleRef } from "~/lib/workshop/types";
import { buildCharacterPrompt, buildCharacterNegative } from "~/lib/workshop/prompt-builder";
import { newCharacter } from "./use-character-flows";

export function useCharacterDesignerCharacters({
  characters,
  onCharactersChange,
  styles,
}: {
  characters: Array<Character>;
  onCharactersChange: (characters: Array<Character>) => void;
  styles: Array<StyleRef>;
}) {
  /* 主从双栏的选中项：缺省第一张角色卡；新增角色后自动切到新卡，删除后回落到新的第一张。 */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedCharacter =
    characters.find((character) => character.id === selectedId) ?? characters[0] ?? null;

  function update(id: string, patch: Partial<Character>) {
    onCharactersChange(
      characters.map((character) => {
        if (character.id !== id) {
          return character;
        }
        const next = {
          ...character,
          ...patch,
          /* 工坊手改 / AI 润色都抬高 rev：人工裁决的新鲜度判据靠它，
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

  return { add, remove, selectedCharacter, setSelectedId, update };
}
