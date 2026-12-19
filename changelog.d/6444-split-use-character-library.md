## Changed

- **拆文件第四十四刀：`studio/characters/hooks/use-character-library.ts` 699 → 三份**。
  - `use-character-library-types.ts`（154 行）：**类型契约** —— 四个行类型
    （`CharacterListItem` / `CharacterDetail` / `WorkflowRow` / `CharacterHistoryRow`）与
    `CharacterLibraryController`，纯类型叶子，被主 hook 与子 hook 共同引用。
  - `use-character-library-parts.ts`（141 行）：**子 hook** —— `useCharacterSelections` /
    `useCharacterDialogActions` / `useCharacterDetailExtras` 与 `DetailExtrasInput`。
  - `use-character-library.ts`（438 行）：两个常量与主 hook `useCharacterLibrary`，从类型叶子
    取控制器类型、从 parts 件导入三个子 hook，并按原路径转出类型。

## Fixed

- **一条挂账归零**：`max-lines`（699 → 438 / 154 / 141）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
`~/components/studio/characters/hooks/use-character-library` 的导入面零改动（控制器类型与
行类型都从入口转出）。
