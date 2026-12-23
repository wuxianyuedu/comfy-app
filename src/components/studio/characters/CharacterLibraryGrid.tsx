"use client";

import { Skeleton } from "~/components/ui/skeleton";
import { CharacterCard } from "./CharacterCard";
import { CharacterPager } from "./CharacterPager";
import { CharacterListStates } from "./CharacterLibraryParts";
import { CHARACTER_PAGE_SIZE } from "./hooks/use-character-paging";
import type {
  CharacterLibraryController,
  CharacterListItem,
} from "./hooks/use-character-library-types";

type CharacterPagingView = {
  next: () => void;
  pageCount: number;
  pageItems: Array<CharacterListItem>;
  prev: () => void;
  safePage: number;
};

export type CharacterLibraryGridProps = {
  controller: CharacterLibraryController;
  onOpenSeed: () => void;
  onToggleCharacter: (id: string, shiftKey?: boolean) => void;
  paging: CharacterPagingView;
  selectingCharacters: boolean;
  total: number;
};

/** 角色库网格：加载骨架 / 空态与错误态 / 分页卡片网格。 */
export const CharacterLibraryGrid = ({
  controller: c,
  onOpenSeed,
  onToggleCharacter,
  paging,
  selectingCharacters,
  total,
}: CharacterLibraryGridProps) => {
  return (
    <>
      {c.loading ? (
        <div aria-label="加载中" className="grid grid-cols-2 gap-3.5 lg:grid-cols-4" role="status">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton className="aspect-3/4 rounded-xl" key={index} />
          ))}
        </div>
      ) : c.items.length === 0 ? (
        <CharacterListStates
          empty={c.empty}
          error={c.listError}
          onRetry={c.retryList}
          onSeed={onOpenSeed}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {paging.pageItems.map((item) => (
            <CharacterCard
              cancellingGeneration={c.isCancelBusy(item.id)}
              character={item}
              key={item.id}
              onCancelGeneration={c.cancelOne}
              onOpenDetail={c.openDetail}
              onRemove={c.openRemove}
              onToggleSelection={onToggleCharacter}
              selected={c.selectedCharacterIdSet.has(item.id)}
              selectionMode={selectingCharacters}
            />
          ))}
          <div className="col-span-full">
            <CharacterPager
              onNext={paging.next}
              onPrev={paging.prev}
              page={paging.safePage}
              pageCount={paging.pageCount}
              pageSize={CHARACTER_PAGE_SIZE}
              total={total}
            />
          </div>
        </div>
      )}
    </>
  );
};
