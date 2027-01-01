"use client";

/**
 * `AssetUploadDialog` — 资产库手工上传的归属确认弹窗（FR-AL-04）：
 * 选中文件后先选归属（公共 / 项目 → 所属项目）、分类与子目录，再提交上传。
 * 项目档上传在这里选项目（归属由弹窗选），公共档沿用公共资产归属。
 * 上传结果结构化：全部成功才关窗；失败文件逐条列出文件名与原因，并保留
 * 「重试失败项」入口；子目录按与服务端同一规则（`normalizeFolderPath`）
 * 校验并在提交前显示错误。
 */
import { useState } from "react";
import { Check, Upload } from "lucide-react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useSidebarProjects } from "~/components/studio/hooks/use-sidebar-projects";
import { normalizeFolderPath } from "~/lib/media/asset-folders";

import { AssetCategorySubdirField, AssetProjectField, AssetScopeField } from "./AssetDialogFields";
import type { AssetCategoryKey, AssetScopeKey } from "./asset-categories";
import type {
  AssetUploadFailure,
  AssetUploadOptions,
  AssetUploadResult,
} from "./hooks/use-asset-library";

export type AssetUploadDialogProps = {
  category: AssetCategoryKey;
  files: Array<File>;
  onClose: () => void;
  onConfirm: (
    options: Required<Pick<AssetUploadOptions, "scope">> & AssetUploadOptions,
    files: Array<File>,
  ) => Promise<AssetUploadResult>;
  scope: AssetScopeKey;
  subdir: string | null;
  uploading: boolean;
};

function uploadDialogSummary(files: Array<File>): string {
  if (files.length === 0) {
    return "";
  }
  const names = files.slice(0, 3).map((file) => file.name);
  return `${names.join("、")}${files.length > names.length ? " 等" : ""} · 共 ${String(files.length)} 个文件`;
}

function canSubmitUpload(args: {
  fileCount: number;
  hasProject: boolean;
  projectId: string;
  scope: AssetScopeKey;
  subdirInvalid: boolean;
}): boolean {
  if (args.fileCount === 0 || args.subdirInvalid) {
    return false;
  }
  if (args.scope === "public") {
    return true;
  }
  return args.projectId !== "" && args.hasProject;
}

function nextUploadState(result: AssetUploadResult, pendingFiles: Array<File>) {
  const failed = result.failed;
  if (failed.length === 0) {
    return { failed, remaining: [] as Array<File> };
  }
  const failedIndexes = new Set(failed.map((failure) => failure.index));
  const remaining = pendingFiles.filter((_file, index) => failedIndexes.has(index));
  return { failed, remaining: remaining.length > 0 ? remaining : pendingFiles };
}

function submitLabel(busy: boolean, failCount: number, fileCount: number): string {
  if (busy) {
    return "上传中…";
  }
  if (failCount > 0) {
    return `重试失败项（${String(fileCount)} 个）`;
  }
  return `上传 ${String(fileCount)} 个文件`;
}

const UploadFailures = ({ failures }: { failures: Array<AssetUploadFailure> }) => (
  <div
    className="border-destructive/30 bg-subtle flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-xs"
    data-testid="asset-upload-failures"
    role="alert"
  >
    <p className="text-destructive font-medium">
      {String(failures.length)} 个文件上传失败（可重试失败项）：
    </p>
    <ul className="text-ink-muted flex flex-col gap-1">
      {failures.map((failure, index) => (
        <li className="break-all" key={`${failure.name}-${String(index)}`}>
          {failure.name}：{failure.message}
        </li>
      ))}
    </ul>
  </div>
);

export const AssetUploadDialog = (props: AssetUploadDialogProps) => {
  const { category, files, onClose, onConfirm, scope, subdir, uploading } = props;
  const projects = useSidebarProjects();
  const [scopeState, setScopeState] = useState<AssetScopeKey>(scope);
  const [projectId, setProjectId] = useState("");
  const [categoryState, setCategoryState] = useState<AssetCategoryKey>(category);
  const [subdirState, setSubdirState] = useState(subdir ?? "");
  /* 待上传的文件清单：部分失败后收敛到失败的那几个，「重试失败项」只重发它们。 */
  const [pendingFiles, setPendingFiles] = useState<Array<File>>(files);
  const [failures, setFailures] = useState<Array<AssetUploadFailure>>([]);
  const { busy, run } = useBusyAction();
  const activeProject = projects.find((project) => project.id === projectId) ?? null;
  const trimmedSubdir = subdirState.trim();
  const normalizedSubdir = trimmedSubdir === "" ? null : normalizeFolderPath(trimmedSubdir);
  const subdirInvalid = trimmedSubdir !== "" && normalizedSubdir === null;
  const canSubmit = canSubmitUpload({
    fileCount: pendingFiles.length,
    hasProject: activeProject !== null,
    projectId,
    scope: scopeState,
    subdirInvalid,
  });
  const isBusy = uploading || busy;
  const summary = uploadDialogSummary(pendingFiles);

  const submit = () => {
    if (!canSubmit || isBusy) {
      return;
    }
    void run(async () => {
      const result = await onConfirm(
        {
          category: categoryState,
          ...(scopeState === "project" ? { projectId } : {}),
          scope: scopeState,
          subdir: normalizedSubdir,
        },
        pendingFiles,
      );
      const next = nextUploadState(result, pendingFiles);
      setFailures(next.failed);
      if (next.failed.length === 0) {
        onClose();
        return;
      }
      setPendingFiles(next.remaining);
    });
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !isBusy) {
          onClose();
        }
      }}
      open={pendingFiles.length > 0}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>上传文件到资产库</DialogTitle>
          <DialogDescription>
            选择文件归属后上传；公共资产所有项目可引用，项目资产仅所选项目内可用。
          </DialogDescription>
          {summary !== "" && (
            <p className="text-ink-body text-2xs bg-subtle rounded-md px-3 py-2">
              本次上传：{summary}
            </p>
          )}
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <AssetScopeField idPrefix="asset-upload" onChange={setScopeState} value={scopeState} />
          {scopeState === "project" && (
            <AssetProjectField
              activeProject={activeProject}
              onChangeProject={setProjectId}
              onUsePublic={() => {
                setScopeState("public");
              }}
              projectId={projectId}
              projects={projects}
            />
          )}
          <AssetCategorySubdirField
            category={categoryState}
            idPrefix="asset-upload"
            onCategoryChange={setCategoryState}
            onSubdirChange={setSubdirState}
            subdirInvalid={subdirInvalid}
            subdirValue={subdirState}
            title={scopeState === "project" ? "③ 选择分类与子目录" : "② 选择分类与子目录"}
          />
          {failures.length > 0 && <UploadFailures failures={failures} />}
          <p className="bg-success/15 text-ink-body flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs">
            <Check aria-hidden className="text-success-strong size-4 shrink-0" />
            手工上传的资产没有生成参数快照，可随时按名称 / 分类归档复用
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <Button
            className="rounded-lg px-4"
            disabled={isBusy}
            onClick={onClose}
            size="xs"
            variant="outline"
          >
            取消
          </Button>
          <Button
            className="rounded-lg px-4"
            disabled={!canSubmit || isBusy}
            onClick={submit}
            size="xs"
          >
            <Upload aria-hidden className="size-4" data-icon="inline-start" />
            {submitLabel(isBusy, failures.length, pendingFiles.length)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
