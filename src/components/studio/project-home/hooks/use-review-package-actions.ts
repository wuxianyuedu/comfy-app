"use client";

/**
 * 评审包 / 项目包界面动作（FR-TM-02）：导出下载 zip、导入评审意见、项目整包
 * 导出与导入。视图层只摆按钮与读数，tRPC 调用、下载、读文件与列表刷新都在本 hook。
 */
import { useCallback, useRef, useState } from "react";

import { useToast } from "~/components/studio/panels/ToastProvider";
import { emitAppEvent } from "~/lib/app-events";
import { errorText } from "~/lib/error-message";
import type {
  ProjectExportNotice,
  ProjectImportNotice,
  ReviewExportNotice,
  ReviewImportNotice,
  ReviewPackageBusyAction,
} from "./review-package-types";
import { downloadZip, readZipBase64 } from "./review-package-io";
import { useReviewPackageMutations } from "./use-review-package-mutations";
import { useReviewPackageNotices } from "./use-review-package-notices";

export type {
  ProjectExportNotice,
  ProjectImportNotice,
  ReviewExportNotice,
  ReviewImportNotice,
  ReviewPackageBusyAction,
} from "./review-package-types";

export type ReviewPackageController = {
  busy: boolean;
  busyAction: ReviewPackageBusyAction | null;
  clearProjectExport: () => void;
  clearProjectImport: () => void;
  clearReviewExport: () => void;
  clearReviewImport: () => void;
  exportProject: () => Promise<void>;
  exportReview: () => Promise<void>;
  importProject: (file: File) => Promise<void>;
  importReview: (file: File) => Promise<void>;
  projectExport: ProjectExportNotice | null;
  projectImport: ProjectImportNotice | null;
  reviewExport: ReviewExportNotice | null;
  reviewImport: ReviewImportNotice | null;
};

export function useReviewPackageActions(projectId?: string): ReviewPackageController {
  const toast = useToast();
  const [busyAction, setBusyAction] = useState<ReviewPackageBusyAction | null>(null);
  /* 同步锁：React state 在同一渲染周期的连续双击里还是旧值，必须用 ref 挡并发。 */
  const inFlightRef = useRef(false);
  const {
    clearProjectExport,
    clearProjectImport,
    clearReviewExport,
    clearReviewImport,
    projectExport,
    projectImport,
    reviewExport,
    reviewImport,
    setProjectExport,
    setProjectImport,
    setReviewExport,
    setReviewImport,
  } = useReviewPackageNotices();
  const {
    exportProjectMutation,
    exportReviewMutation,
    importProjectMutation,
    importReviewMutation,
  } = useReviewPackageMutations();

  const exportReview = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) {
      return;
    }
    if (projectId === undefined || projectId === "") {
      toast.error("导出评审包需要先打开一个项目");
      return;
    }
    inFlightRef.current = true;
    setReviewExport(null);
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
      inFlightRef.current = false;
      setBusyAction(null);
    }
  }, [exportReviewMutation, projectId, setReviewExport, toast]);

  const importReview = useCallback(
    async (file: File): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      if (projectId === undefined || projectId === "") {
        toast.error("导入评审意见需要先打开一个项目");
        return;
      }
      inFlightRef.current = true;
      setReviewImport(null);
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
        inFlightRef.current = false;
        setBusyAction(null);
      }
    },
    [importReviewMutation, projectId, setReviewImport, toast],
  );

  const exportProject = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) {
      return;
    }
    if (projectId === undefined || projectId === "") {
      toast.error("导出项目包需要先打开一个项目");
      return;
    }
    inFlightRef.current = true;
    setProjectExport(null);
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
      inFlightRef.current = false;
      setBusyAction(null);
    }
  }, [exportProjectMutation, projectId, setProjectExport, toast]);

  const importProject = useCallback(
    async (file: File): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setProjectImport(null);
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
        inFlightRef.current = false;
        setBusyAction(null);
      }
    },
    [importProjectMutation, setProjectImport, toast],
  );

  return {
    busy: busyAction !== null,
    busyAction,
    clearProjectExport,
    clearProjectImport,
    clearReviewExport,
    clearReviewImport,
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
