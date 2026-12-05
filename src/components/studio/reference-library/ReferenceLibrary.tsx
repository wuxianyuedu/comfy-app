"use client";

/** 参考素材库（ISSUE #5331）：本机三库浏览 + 三槽配方 + 本地生图。 */
import { useState } from "react";
import { Copy, Download, FolderOpen, RefreshCcw, RotateCcw } from "lucide-react";

import { copyText, downloadUrl } from "~/lib/browser-io";
import { copyFailureText } from "~/components/ui/use-copy-feedback";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { ReadErrorState } from "~/components/ui/read-error-state";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { Input } from "~/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { PageHeader } from "~/components/ui/page-header";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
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
  /* 槽内素材预览（#5813）：点缩略图放大核对，不离开页面。 */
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
            <div
              aria-label="正在加载参考素材"
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
              role="status"
            >
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <div
                  className="border-border bg-subtle flex flex-col gap-1 rounded-xl border p-1.5"
                  key={i}
                >
                  <Skeleton className="aspect-square rounded-lg" />
                  <Skeleton className="h-3 w-3/4" />
                  <div className="flex gap-1">
                    {[0, 1, 2].map((j) => (
                      <Skeleton className="h-6 flex-1 rounded-md" key={j} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : c.error !== null && c.items.length === 0 ? (
            /* 读失败 ≠ 还没导入数据（#6096）：旧版这里直接落「参考素材库还没有导入数据
             * + 打开数据目录核对文件」，把服务端异常说成「你的东西不在」，用户去翻目录做
             * 无关修复。给原因 + 重试。 */
            <ReadErrorState description={c.error} minHeightClass="min-h-40" onRetry={c.refresh} />
          ) : c.items.length === 0 ? (
            <EmptyState
              action={
                c.q.trim() === "" ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button onClick={c.refresh} size="sm" variant="outline">
                      <RefreshCcw className="size-4" data-icon="inline-start" />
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
                      <FolderOpen className="size-4" data-icon="inline-start" />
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
                  {/* 素材名是这张卡唯一的身份文本，按「本屏主角」给档
                      （14px + strong + medium，与资产库同类卡一致）；
                      下方槽位按钮保持 text-2xs，形成字号阶梯（#6109）。 */}
                  <TruncatedText className="text-ink-strong truncate text-sm font-medium">
                    {item.name}
                  </TruncatedText>
                  <div className="flex gap-1">
                    {(["portrait", "costume", "pose"] as const).map((role) => (
                      <Button
                        className="text-2xs px-1.5"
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
              第 {c.page + 1} / {c.totalPages} 页 · 共 {c.total} 条
            </span>
            <Button disabled={!c.hasMore} onClick={c.nextPage} size="xs" variant="outline">
              下一页
            </Button>
          </div>
        </div>

        {/* ── 右栏：三槽配方 + 生成 ── */}
        <aside className="w-full shrink-0 lg:w-80">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-ink-soft text-sm font-semibold">角色配方槽</p>
            <div className="flex items-center gap-1">
              <Button
                disabled={c.recipeText === ""}
                onClick={() => {
                  void copyRecipe();
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                <Copy className="size-4" data-icon="inline-start" />
                复制提示词
              </Button>
              <Button
                disabled={Object.keys(c.slots).length === 0}
                onClick={c.clearAllSlots}
                size="xs"
                type="button"
                variant="ghost"
              >
                清空全部
              </Button>
            </div>
          </div>
          <div className="border-border flex flex-col gap-2 rounded-xl border p-3">
            {(["portrait", "costume", "pose"] as const).map((role) => {
              const slot = c.slots[role];
              return (
                <div className="flex items-center gap-2" key={role}>
                  <span className="text-ink-faint w-10 text-xs">{SLOT_LABEL[role]}</span>
                  {slot ? (
                    <>
                      <Button
                        aria-label={`预览 ${slot.label}`}
                        className="size-10 shrink-0 overflow-hidden rounded-lg p-0"
                        onClick={() => {
                          setPreview({ label: slot.label, path: slot.localPath });
                        }}
                        size="xs"
                        type="button"
                        variant="ghost"
                      >
                        <MediaThumbnail
                          alt={slot.label}
                          className="size-10 object-cover"
                          src={slot.localPath}
                        />
                      </Button>
                      <TruncatedText className="text-ink-muted min-w-0 flex-1 truncate text-xs">
                        {slot.label}
                      </TruncatedText>
                      <Button
                        className="px-1.5"
                        onClick={() => {
                          c.clearSlot(role);
                        }}
                        size="xs"
                        type="button"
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
              <div className="flex flex-wrap items-center gap-1 p-1.5">
                <Button
                  onClick={() => {
                    downloadUrl(c.resultPath ?? "", `reference-${String(Date.now())}.png`);
                  }}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <Download className="size-4" data-icon="inline-start" />
                  下载
                </Button>
                <Button
                  onClick={() => {
                    void openResultFolder();
                  }}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <FolderOpen className="size-4" data-icon="inline-start" />
                  打开目录
                </Button>
                <Button
                  disabled={c.generating || c.recipeText === ""}
                  onClick={() => {
                    void c.generate();
                  }}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <RotateCcw className="size-4" data-icon="inline-start" />
                  再生成
                </Button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {preview !== null && (
        <Dialog
          onOpenChange={(next) => {
            if (!next) {
              setPreview(null);
            }
          }}
          open
        >
          <DialogContent className="max-w-3xl">
            <DialogTitle>{preview.label}</DialogTitle>
            <MediaThumbnail
              alt={preview.label}
              className={`${EMBEDDED_SCROLL_MAX_HEIGHT} w-full object-contain`}
              src={preview.path}
            />
          </DialogContent>
        </Dialog>
      )}
    </DocumentFrame>
  );
}
