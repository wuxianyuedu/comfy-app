"use client";

/**
 * 评审包 / 项目包界面动作（FR-TM-02）：导出下载 zip、导入评审意见、项目整包
 * 导出与导入。视图层只摆按钮与读数，tRPC 调用、下载、读文件与列表刷新都在本 hook。
 */
import { useCallback, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useToast } from "~/components/studio/panels/ToastProvider";
import { emitAppEvent } from "~/lib/app-events";
import { downloadBlob } from "~/lib/browser-io";
import { errorText } from "~/lib/error-message";
import { readFileAsDataUrl } from "~/lib/file-io";
import { base64PayloadOf } from "~/lib/media/data-url";
import { useTRPC } from "~/trpc/react";

export type ReviewExportNotice = {
  fileName: string;
  missingAssets: Array<string>;
  size: number;
  summary: { characters: number; frames: number; shots: number };
};

export type ReviewImportNotice = {
  applied: {
    characterVerdicts: number;
    script: boolean;
    shotRatings: number;
    shotVerdicts: number;
  };
  errors: Array<{ id: string; message: string; section: string }>;
  notes: Array<string>;
  stale: boolean;
  warning: string | null;
};

export type ProjectExportNotice = {
  assets: number;
  fileName: string;
  missingAssets: Array<string>;
  size: number;
};

export type ProjectImportNotice = {
  assetsWritten: number;
  missingAssets: Array<string>;
  name: string;
  projectId: string;
  warnings: Array<string>;
};

export type ReviewPackageBusyAction =
  | "exportProject"
  | "exportReview"
  | "importProject"
  | "importReview";

export type ReviewPackageController = {
  busy: boolean;
  busyAction: ReviewPackageBusyAction | null;
  exportProject: () => Promise<void>;
  exportReview: () => Promise<void>;
  importProject: (file: File) => Promise<void>;
  importReview: (file: File) => Promise<void>;
  projectExport: ProjectExportNotice | null;
  projectImport: ProjectImportNotice | null;
  reviewExport: ReviewExportNotice | null;
  reviewImport: ReviewImportNotice | null;
};

function zipBlobFromBase64(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: "application/zip" });
}

function downloadZip(base64: string, fileName: string): boolean {
  return downloadBlob(zipBlobFromBase64(base64), fileName);
}

async function readZipBase64(file: File): Promise<string> {
  const dataUrl = await readFileAsDataUrl(file);
  const base64 = base64PayloadOf(dataUrl);
  if (base64 === null) {
    throw new Error("读取 zip 文件失败");
  }
  return base64;
}

function requireProjectId(projectId: string | undefined, action: string): string | null {
  if (projectId === undefined || projectId === "") {
    return `${action}需要先打开一个项目`;
  }
  return null;
}

export function useReviewPackageActions(projectId?: string): ReviewPackageController {
  const trpc = useTRPC();
  const toast = useToast();
  const [busyAction, setBusyAction] = useState<ReviewPackageBusyAction | null>(null);
  const [reviewExport, setReviewExport] = useState<ReviewExportNotice | null>(null);
  const [reviewImport, setReviewImport] = useState<ReviewImportNotice | null>(null);
  const [projectExport, setProjectExport] = useState<ProjectExportNotice | null>(null);
  const [projectImport, setProjectImport] = useState<ProjectImportNotice | null>(null);
  const exportReviewMutation = useMutation(
    trpc.reviewPackage.exportReviewPackage.mutationOptions(),
  );
  const importReviewMutation = useMutation(
    trpc.reviewPackage.importReviewPackage.mutationOptions(),
  );
  const exportProjectMutation = useMutation(
    trpc.reviewPackage.exportProjectPackage.mutationOptions(),
  );
  const importProjectMutation = useMutation(
    trpc.reviewPackage.importProjectPackage.mutationOptions(),
  );

  const exportReview = useCallback(async (): Promise<void> => {
    if (busyAction !== null) {
      return;
    }
    const missing = requireProjectId(projectId, "导出评审包");
    if (missing !== null) {
      toast.error(missing);
      return;
    }
    if (projectId === undefined) {
      return;
    }
    setBusyAction("exportReview");
    try {
      const result = await exportReviewMutation.mutateAsync({ projectId });
      if (!downloadZip(result.base64, result.fileName)) {
        toast.error("下载没有开始", "当前环境不支持浏览器下载");
        return;
      }
      setReviewExport({
        fileName: result.fileName,
        missingAssets: result.missingAssets,
        size: result.size,
        summary: result.summary,
      });
      toast.success(
        `已导出评审包 ${result.fileName}`,
        result.missingAssets.length > 0
          ? `缺失产物 ${String(result.missingAssets.length)} 个，已在面板列出`
          : undefined,
      );
    } catch (error) {
      /* catch-ignore: 失败原因已通过 toast 向用户展示 */
      toast.error("导出评审包失败", errorText(error, "导出评审包"));
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, exportReviewMutation, projectId, toast]);

  const importReview = useCallback(
    async (file: File): Promise<void> => {
      if (busyAction !== null) {
        return;
      }
      const missing = requireProjectId(projectId, "导入评审意见");
      if (missing !== null) {
        toast.error(missing);
        return;
      }
      if (projectId === undefined) {
        return;
      }
      setBusyAction("importReview");
      try {
        const zipBase64 = await readZipBase64(file);
        const result = await importReviewMutation.mutateAsync({ projectId, zipBase64 });
        setReviewImport({
          applied: result.applied,
          errors: result.errors,
          notes: result.notes,
          stale: result.stale,
          warning: result.warning,
        });
        const appliedTotal =
          (result.applied.script ? 1 : 0) +
          result.applied.shotVerdicts +
          result.applied.shotRatings +
          result.applied.characterVerdicts;
        toast.success(`评审意见已导入（写回 ${String(appliedTotal)} 条）`);
        if (result.stale) {
          toast.info("评审意见对应旧版", result.warning ?? "项目指纹已变化，请核对后再采用");
        }
        if (result.errors.length > 0) {
          toast.error(`有 ${String(result.errors.length)} 条意见未写回`, "逐条原因见项目面板");
        }
      } catch (error) {
        /* catch-ignore: 失败原因已通过 toast 向用户展示 */
        toast.error("导入评审意见失败", errorText(error, "导入评审意见"));
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, importReviewMutation, projectId, toast],
  );

  const exportProject = useCallback(async (): Promise<void> => {
    if (busyAction !== null) {
      return;
    }
    const missing = requireProjectId(projectId, "导出项目包");
    if (missing !== null) {
      toast.error(missing);
      return;
    }
    if (projectId === undefined) {
      return;
    }
    setBusyAction("exportProject");
    try {
      const result = await exportProjectMutation.mutateAsync({ projectId });
      if (!downloadZip(result.base64, result.fileName)) {
        toast.error("下载没有开始", "当前环境不支持浏览器下载");
        return;
      }
      setProjectExport({
        assets: result.assets,
        fileName: result.fileName,
        missingAssets: result.missingAssets,
        size: result.size,
      });
      toast.success(
        `已导出项目包 ${result.fileName}`,
        result.missingAssets.length > 0
          ? `缺失产物 ${String(result.missingAssets.length)} 个，已在面板列出`
          : undefined,
      );
    } catch (error) {
      /* catch-ignore: 失败原因已通过 toast 向用户展示 */
      toast.error("导出项目包失败", errorText(error, "导出项目包"));
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, exportProjectMutation, projectId, toast]);

  const importProject = useCallback(
    async (file: File): Promise<void> => {
      if (busyAction !== null) {
        return;
      }
      setBusyAction("importProject");
      try {
        const zipBase64 = await readZipBase64(file);
        const result = await importProjectMutation.mutateAsync({ zipBase64 });
        setProjectImport({
          assetsWritten: result.assetsWritten,
          missingAssets: result.missingAssets,
          name: result.name,
          projectId: result.projectId,
          warnings: result.warnings,
        });
        toast.success(`已导入项目「${result.name}」`, `新项目 id：${result.projectId}`);
        emitAppEvent("comfyapp:canvas-store-changed", {
          projectId: result.projectId,
          reason: "hydrate",
        });
      } catch (error) {
        /* catch-ignore: 失败原因已通过 toast 向用户展示 */
        toast.error("导入项目包失败", errorText(error, "导入项目包"));
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, importProjectMutation, toast],
  );

  return {
    busy: busyAction !== null,
    busyAction,
    exportProject,
    exportReview,
    importProject,
    importReview,
    projectExport,
    projectImport,
    reviewExport,
    reviewImport,
  };
}
