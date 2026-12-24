"use client";

/** 参考素材库：本机三库浏览 + 三槽配方 + 本地生图。 */
import { useState } from "react";

import { copyText } from "~/lib/browser-io";
import { copyFailureText } from "~/components/ui/use-copy-feedback";

import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems.tsx";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { PageHeader } from "~/components/ui/page-header";

import { useToast } from "~/components/studio/panels/ToastProvider.tsx";

import { useReferenceLibrary } from "./hooks/use-reference-library";
import {
  ReferenceGallery,
  ReferenceKindFilter,
  ReferencePreviewDialog,
  ReferenceRecipePanel,
} from "./ReferenceLibraryParts";

export const ReferenceLibrary = () => {
  const c = useReferenceLibrary();
  const toast = useToast();
  /* 槽内素材预览：点缩略图放大核对，不离开页面。 */
  const [preview, setPreview] = useState<{ label: string; path: string } | null>(null);
  const copyRecipe = async () => {
    const ok = await copyText(c.recipeText);
    if (ok) {
      toast.info("已复制参考提示词");
    } else {
      toast.error(copyFailureText("提示词"));
    }
  };
  const openResultFolder = async () => {
    const res = await c.openResultFolder();
    if (res.ok) {
      toast.info(res.detail);
    } else {
      toast.error(res.detail);
    }
  };
  const revealDataDir = async () => {
    const res = await c.revealDataDir();
    if (res.ok) {
      toast.info(res.detail);
    } else {
      toast.error(res.detail);
    }
  };
  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle("referenceLibrary")} />

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* ── 左栏：三库切换 + 搜索 + 网格 ── */}
        <div className="min-w-0 flex-1">
          <ReferenceKindFilter
            kind={c.kind}
            kinds={c.kinds}
            onKindChange={c.setKind}
            onQueryChange={c.setQ}
            q={c.q}
          />
          <ReferenceGallery
            empty={c.empty}
            error={c.error}
            hasMore={c.hasMore}
            items={c.items}
            loading={c.loading}
            onAssign={c.assign}
            onClearSearch={c.clearSearch}
            onNextPage={c.nextPage}
            onPrevPage={c.prevPage}
            onRefresh={c.refresh}
            onRevealDataDir={() => {
              void revealDataDir();
            }}
            page={c.page}
            q={c.q}
            revealing={c.revealing}
            total={c.total}
            totalPages={c.totalPages}
          />
        </div>

        {/* ── 右栏：三槽配方 + 生成 ── */}
        <ReferenceRecipePanel
          generating={c.generating}
          onClearAll={c.clearAllSlots}
          onClearSlot={c.clearSlot}
          onCopyRecipe={() => {
            void copyRecipe();
          }}
          onGenerate={() => {
            void c.generate();
          }}
          onOpenResultFolder={() => {
            void openResultFolder();
          }}
          onPreview={setPreview}
          recipeText={c.recipeText}
          resultPath={c.resultPath}
          slots={c.slots}
        />
      </div>

      <ReferencePreviewDialog
        onClose={() => {
          setPreview(null);
        }}
        preview={preview}
      />
    </DocumentFrame>
  );
};
