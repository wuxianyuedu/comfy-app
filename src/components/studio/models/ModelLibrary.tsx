"use client";

import { ModelDetailPanel } from "./ModelLibraryDetailParts";
import { ModelFolderNav, ModelList, ModelListSkeleton } from "./ModelLibraryListParts";

import { useState } from "react";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { textHandler } from "~/lib/form-props";
import { Icon } from "~/components/ui/icon";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Button, ButtonLink } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { SelectMenu } from "~/components/ui/select-menu";
import { Spinner } from "~/components/ui/spinner";
import { EmptyState } from "~/components/ui/empty-state";
import { PageHeader } from "~/components/ui/page-header";
import { pageHeaderTitle } from "../panels/NavItems.tsx";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";

import { DocumentFrame } from "../shell/ViewContainer.tsx";
import { ViewActions } from "../panels/ViewActions.tsx";
import { useModelLibrary } from "../hooks/use-model-library.ts";
import { MODEL_SORTS, type ModelRow, isModelSortKey } from "./model-library-config";
import { useToast } from "../panels/ToastProvider.tsx";

/**
 * 工作室模型库 —— 视图层（规范 17 §17.2 第③层）。
 * 列表拉取与目录选择在 hooks/use-model-library.ts，派生计算与常量在
 * model-library-config.ts。本文件只渲染；对外导出名与 props 保持不变。
 *
 * 布局（ISSUE #3368）：左侧一列目录、右侧是该目录的紧凑模型列表。
 * 所有 ComfyUI 目录默认启用，不再提供「模型目录配置」与类型筛选 chip。
 * #5817 起：行可选中并打开右侧详情（完整路径 / 体积 / 类型 / 可用性 / 最近扫描 /
 * 工作流引用），右键菜单提供复制与文件管理器动作；排序档在顶栏。
 */
export const ModelLibrary = () => {
  const c = useModelLibrary();
  const toast = useToast();
  const copy = useCopyFeedback({
    onFailure: () => {
      toast.error(copyFailureText());
    },
    onSuccess: () => {
      toast.success("已复制");
    },
  });
  const [deleteTarget, setDeleteTarget] = useState<ModelRow | null>(null);

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="wide"
    >
      <PageHeader srTitle={pageHeaderTitle("models")} />

      <ViewActions>
        <InputGroup className="w-40 shrink-0 sm:w-56">
          <InputGroupAddon>
            <Icon aria-hidden className="opacity-60" name="search" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="搜索模型名称"
            onChange={textHandler(c.setQ)}
            placeholder="搜索模型名称…"
            value={c.q}
          />
        </InputGroup>
        <SelectMenu
          aria-label="模型排序"
          className="w-24 shrink-0"
          labels={Object.fromEntries(MODEL_SORTS.map((item) => [item.key, item.label]))}
          onChange={(value) => {
            if (isModelSortKey(value)) {
              c.setSort(value);
            }
          }}
          options={MODEL_SORTS.map((item) => item.key)}
          value={c.sort}
        />
        {!c.loading && c.refreshing && (
          <span className="text-ink-faint flex items-center gap-1.5 text-xs">
            <Spinner className="size-3.5" />
            同步中…
          </span>
        )}
      </ViewActions>

      {c.loading ? (
        <ModelListSkeleton />
      ) : c.loadError === null ? (
        c.models.length === 0 ? (
          <EmptyState
            action={
              c.comfyuiPathConfigured ? (
                <Button disabled={c.refreshing} onClick={c.rescan} size="sm" variant="outline">
                  重新扫描
                </Button>
              ) : (
                <ButtonLink
                  className="h-auto gap-1.5 px-4 py-2"
                  href="/settings"
                  variant="primary-solid"
                >
                  <Icon data-icon="inline-start" name="settings" size={16} />
                  去设置
                </ButtonLink>
              )
            }
            description={
              c.comfyuiPathConfigured
                ? "把模型文件放进 ComfyUI 的模型目录后，重新扫描即可在此查看。"
                : "还没有配置 ComfyUI 安装路径。在「设置」里填写路径后，模型库会自动扫描所有目录。"
            }
            minHeightClass="min-h-75"
            title={c.comfyuiPathConfigured ? "模型库里还没有模型" : "ComfyUI 还没有配置"}
          />
        ) : (
          <div className="flex gap-4">
            <ModelFolderNav
              activeFolder={c.activeFolder}
              folders={c.folders}
              onSelect={c.setActiveFolder}
            />
            <div className="min-w-0 flex-1">
              {c.filtered.length === 0 ? (
                <EmptyState
                  action={
                    <Button
                      onClick={() => {
                        c.setQ("");
                      }}
                      size="sm"
                      variant="outline"
                    >
                      清空搜索
                    </Button>
                  }
                  description={`当前目录里没有匹配「${c.q}」的模型。`}
                  minHeightClass="min-h-40"
                  title="没有匹配的模型"
                />
              ) : (
                <ModelList
                  items={c.filtered}
                  onCopyFileName={(model) => {
                    copy(model.fileName);
                  }}
                  onCopyPath={(model) => {
                    copy(model.filePath ?? "");
                  }}
                  onOpenFolder={(model) => {
                    c.revealPath(model.folderPath ?? "", "模型所在目录");
                  }}
                  onRevealFile={(model) => {
                    c.revealPath(model.filePath ?? "", "模型文件");
                  }}
                  onSelect={c.selectModel}
                  selectedId={c.selectedModel?.id ?? null}
                />
              )}
            </div>
            {c.selectedModel !== null && (
              <ModelDetailPanel
                model={c.selectedModel}
                onClose={() => {
                  c.selectModel(null);
                }}
                onCopyFileName={() => {
                  copy(c.selectedModel?.fileName ?? "");
                }}
                onCopyPath={() => {
                  copy(c.selectedModel?.filePath ?? "");
                }}
                onOpenFolder={() => {
                  c.revealPath(c.selectedModel?.folderPath ?? "", "模型所在目录");
                }}
                onRequestDelete={() => {
                  if (c.selectedModel !== null) {
                    setDeleteTarget(c.selectedModel);
                  }
                }}
                onRetryReferences={c.retryReferences}
                onRevealFile={() => {
                  c.revealPath(c.selectedModel?.filePath ?? "", "模型文件");
                }}
                references={c.references}
                referencesError={c.referencesError}
                referencesLoading={c.referencesLoading}
                referencesUnknown={c.referencesUnknown}
                removing={c.removing}
              />
            )}
          </div>
        )
      ) : (
        <div className="flex min-h-75 flex-col items-center justify-center gap-3">
          <p className="text-ink-strong text-sm">{c.loadError}</p>
          <Button onClick={c.retry} variant="outline">
            重试
          </Button>
        </div>
      )}

      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="删除模型"
        danger
        description={
          deleteTarget === null
            ? ""
            : `将永久删除「${deleteTarget.fileName}」${deleteTarget.filePath === null ? "" : `（${deleteTarget.filePath}）`}。\n该操作不可撤销，磁盘上的模型文件会一并删除。`
        }
        initialFocus="cancel"
        onClose={() => {
          setDeleteTarget(null);
        }}
        onConfirm={() => {
          if (deleteTarget !== null) {
            c.removeModel(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        open={deleteTarget !== null}
        pending={c.removing}
        title="删除模型"
      />
    </DocumentFrame>
  );
};
