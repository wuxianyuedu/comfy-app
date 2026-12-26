"use client";

/**
 * `AssetUploadDialog` — 资产库手工上传的归属确认弹窗（FR-AL-04）：
 * 选中文件后先选归属（公共 / 项目 → 所属项目）、分类与子目录，再提交上传。
 * 项目档上传在这里选项目（归属由弹窗选），公共档沿用公共资产归属。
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
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import { SelectChip } from "~/components/ui/select-chip";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useSidebarProjects } from "~/components/studio/hooks/use-sidebar-projects";
import { cn } from "~/lib/utils";

import {
  ASSET_CATEGORIES,
  ASSET_SCOPES,
  assetCategoryLabel,
  isAssetScopeKey,
  type AssetCategoryKey,
  type AssetScopeKey,
} from "./asset-categories";
import type { AssetUploadOptions } from "./hooks/use-asset-library";

export type AssetUploadDialogProps = {
  category: AssetCategoryKey;
  files: Array<File>;
  onClose: () => void;
  onConfirm: (
    options: Required<Pick<AssetUploadOptions, "scope">> & AssetUploadOptions,
  ) => Promise<void>;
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
}): boolean {
  if (args.fileCount === 0) {
    return false;
  }
  if (args.scope === "public") {
    return true;
  }
  return args.projectId !== "" && args.hasProject;
}

export const AssetUploadDialog = ({
  category,
  files,
  onClose,
  onConfirm,
  scope,
  subdir,
  uploading,
}: AssetUploadDialogProps) => {
  const projects = useSidebarProjects();
  const [scopeState, setScopeState] = useState<AssetScopeKey>(scope);
  const [projectId, setProjectId] = useState("");
  const [categoryState, setCategoryState] = useState<AssetCategoryKey>(category);
  const [subdirState, setSubdirState] = useState(subdir ?? "");
  const { busy, run } = useBusyAction();
  const activeProject = projects.find((project) => project.id === projectId) ?? null;
  const canSubmit = canSubmitUpload({
    fileCount: files.length,
    hasProject: activeProject !== null,
    projectId,
    scope: scopeState,
  });
  const isBusy = uploading || busy;
  const summary = uploadDialogSummary(files);

  const submit = () => {
    if (!canSubmit || uploading || busy) {
      return;
    }
    void run(() =>
      onConfirm({
        category: categoryState,
        ...(scopeState === "project" ? { projectId } : {}),
        scope: scopeState,
        subdir: subdirState.trim() === "" ? null : subdirState.trim(),
      }),
    );
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !isBusy) {
          onClose();
        }
      }}
      open={files.length > 0}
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
          <div className="flex flex-col gap-2">
            <p className="text-ink-soft text-sm font-semibold">① 选择归属</p>
            <RadioGroup
              className="grid grid-cols-2 gap-3"
              onValueChange={(value) => {
                const next = String(value);
                if (isAssetScopeKey(next)) {
                  setScopeState(next);
                }
              }}
              value={scopeState}
            >
              {ASSET_SCOPES.map((option) => {
                const active = scopeState === option.key;
                return (
                  <Label
                    className={cn(
                      "flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors",
                      active
                        ? "border-selection-edge bg-selection-tone"
                        : "border-border-subtle hover:bg-subtle",
                    )}
                    htmlFor={`asset-upload-scope-${option.key}`}
                    key={option.key}
                  >
                    <span className="flex items-center gap-2">
                      <RadioGroupItem id={`asset-upload-scope-${option.key}`} value={option.key} />
                      <span className="text-ink-strong text-sm font-medium">{option.label}</span>
                    </span>
                    <span className="text-ink-fainter text-xs">{option.hint}</span>
                  </Label>
                );
              })}
            </RadioGroup>
          </div>

          {scopeState === "project" && (
            <div className="flex flex-col gap-2">
              <p className="text-ink-soft text-sm font-semibold">② 选择项目</p>
              <NativeSelect
                aria-label="选择所属项目"
                className="w-full"
                onChange={(event) => {
                  setProjectId(event.target.value);
                }}
                value={projectId}
              >
                <NativeSelectOption value="">请选择项目…</NativeSelectOption>
                {projects.map((project) => (
                  <NativeSelectOption key={project.id} value={project.id}>
                    {project.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {projects.length === 0 ? (
                <div className="border-warning/30 bg-warning/10 text-warning-strong flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                  <span>当前没有可选项目；可先创建并推送项目，或改选「公共资产」。</span>
                  <Button
                    onClick={() => {
                      setScopeState("public");
                    }}
                    size="xs"
                    variant="outline"
                  >
                    改选公共资产
                  </Button>
                </div>
              ) : (
                projectId !== "" &&
                activeProject !== null && (
                  <p className="text-ink-fainter text-2xs">已选：{activeProject.name}</p>
                )
              )}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <p className="text-ink-soft text-sm font-semibold">
              {scopeState === "project" ? "③ 选择分类与子目录" : "② 选择分类与子目录"}
            </p>
            <div aria-label="选择分类" className="flex flex-wrap gap-2" role="radiogroup">
              {ASSET_CATEGORIES.map((option) => (
                <SelectChip
                  key={option.key}
                  onClick={() => {
                    setCategoryState(option.key);
                  }}
                  selected={categoryState === option.key}
                  shape="pill"
                >
                  <span>{assetCategoryLabel(option.key)}</span>
                </SelectChip>
              ))}
            </div>
            <FieldLabel className="text-ink-fainter text-2xs" htmlFor="asset-upload-subdir">
              子目录（可选）
            </FieldLabel>
            <Input
              id="asset-upload-subdir"
              onChange={(event) => {
                setSubdirState(event.target.value);
              }}
              placeholder="例如：街景 / 雨夜（留空存入分类根目录）"
              value={subdirState}
            />
          </div>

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
            {isBusy ? "上传中…" : `上传 ${String(files.length)} 个文件`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
