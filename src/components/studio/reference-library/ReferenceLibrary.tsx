"use client";

/** 参考素材库（ISSUE #5331）：本机三库浏览 + 三槽配方 + 本地生图。 */
import { FolderOpen, RefreshCcw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { Input } from "~/components/ui/input";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { PageHeader } from "~/components/ui/page-header";
import { SelectChip } from "~/components/ui/select-chip";
import type { ReferenceRole } from "~/components/studio/assets/reference-recipe";

import { useToast } from "~/components/studio/ToastProvider";

import { useReferenceLibrary } from "./hooks/use-reference-library";

const SLOT_LABEL: Record<ReferenceRole, string> = {
  portrait: "人像",
  costume: "服装",
  pose: "姿势",
  extra: "附加参考",
};

export function ReferenceLibrary() {
  const c = useReferenceLibrary();
  const toast = useToast();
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
          <div aria-label="参考素材库分类" className="mb-3 flex flex-wrap gap-2" role="radiogroup">
            {c.kinds.map((k) => (
              <SelectChip
                key={k.key}
                onClick={() => {
                  c.setKind(k.key);
                }}
                selected={c.kind === k.key}
                shape="pill"
              >
                {k.label}
              </SelectChip>
            ))}
          </div>
          <Input
            aria-label="搜索参考素材"
            className="mb-3"
            onChange={(e) => {
              c.setQ(e.target.value);
            }}
            placeholder="搜索姿势 / 服装 / 人像名称…"
            value={c.q}
          />

          {c.loading ? (
            <p className="text-ink-muted py-8 text-center text-sm">载入中…</p>
          ) : c.items.length === 0 ? (
            <EmptyState
              action={
                c.q.trim() === "" ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button onClick={c.refresh} size="sm" variant="outline">
                      <RefreshCcw className="size-3.5" data-icon="inline-start" />
                      刷新
                    </Button>
                    <Button
                      disabled={c.revealing}
                      onClick={() => {
                        void revealDataDir();
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <FolderOpen className="size-3.5" data-icon="inline-start" />
                      {c.revealing ? "打开中…" : "打开数据目录"}
                    </Button>
                  </div>
                ) : (
                  <Button onClick={c.clearSearch} size="sm" variant="outline">
                    清空搜索
                  </Button>
                )
              }
              className="py-8"
              description={c.empty.hint}
              minHeightClass="min-h-40"
              title={c.empty.title}
            />
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {c.items.map((item) => (
                <div
                  className="border-border bg-subtle flex flex-col gap-1 rounded-xl border p-1.5"
                  key={item.id}
                >
                  <div className="bg-panel-deep aspect-square overflow-hidden rounded-lg">
                    <MediaThumbnail
                      alt={item.name}
                      className="size-full object-cover"
                      src={item.localPath}
                    />
                  </div>
                  <p className="text-ink-faint text-2xs truncate">{item.name}</p>
                  <div className="flex gap-1">
                    {(["portrait", "costume", "pose"] as const).map((role) => (
                      <Button
                        className="text-2xs size-auto h-auto px-1.5 py-0.5"
                        key={role}
                        onClick={() => {
                          c.assign(role, item);
                        }}
                        size="xs"
                        variant="outline"
                      >
                        {SLOT_LABEL[role]}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 flex items-center justify-center gap-2">
            <Button disabled={c.page === 0} onClick={c.prevPage} size="xs" variant="outline">
              上一页
            </Button>
            <span className="text-ink-faint text-xs">
              第 {c.page + 1} 页 · 本页 {c.total} 条
            </span>
            <Button disabled={c.total < 60} onClick={c.nextPage} size="xs" variant="outline">
              下一页
            </Button>
          </div>
        </div>

        {/* ── 右栏：三槽配方 + 生成 ── */}
        <aside className="w-full shrink-0 lg:w-80">
          <p className="text-ink-soft mb-2 text-sm font-semibold">角色配方槽</p>
          <div className="border-border flex flex-col gap-2 rounded-xl border p-3">
            {(["portrait", "costume", "pose"] as const).map((role) => {
              const slot = c.slots[role];
              return (
                <div className="flex items-center gap-2" key={role}>
                  <span className="text-ink-faint w-10 text-xs">{SLOT_LABEL[role]}</span>
                  {slot ? (
                    <>
                      <span className="text-ink-muted min-w-0 flex-1 truncate text-xs">
                        {slot.label}
                      </span>
                      <Button
                        className="size-auto h-auto px-1.5"
                        onClick={() => {
                          c.clearSlot(role);
                        }}
                        size="xs"
                        variant="ghost"
                      >
                        清除
                      </Button>
                    </>
                  ) : (
                    <span className="text-ink-fainter text-xs">未选择</span>
                  )}
                </div>
              );
            })}
          </div>

          {c.recipeText !== "" && (
            <div className="border-border bg-subtle/40 mt-3 rounded-xl border p-3">
              <p className="text-ink-faint text-2xs">组装出的参考提示词</p>
              <p className="text-ink-muted mt-1 text-xs leading-relaxed">{c.recipeText}</p>
            </div>
          )}

          <Button
            className="mt-3 w-full"
            disabled={c.generating || c.recipeText === ""}
            onClick={() => {
              void c.generate();
            }}
          >
            {c.generating ? "生成中…" : "按配方生图（本机 ComfyUI）"}
          </Button>

          {c.resultPath !== null && (
            <div className="border-border mt-3 overflow-hidden rounded-xl border">
              <MediaThumbnail alt="生成结果" className="w-full object-cover" src={c.resultPath} />
            </div>
          )}
        </aside>
      </div>
    </DocumentFrame>
  );
}
