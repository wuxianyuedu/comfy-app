"use client";

/**
 * 资产库手工上传（公共 / 项目档）逻辑层：把本地图片读成 data URL，按弹窗选出的
 * 归属 / 项目 / 分类 / 子目录提交 `asset.createFromUpload`，逐文件收集失败。
 * 返回结构化结果（成功数 + 失败文件明细），让上传弹窗能保留失败项并重试。
 */
import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { readFileAsDataUrl } from "~/lib/file-io";
import { useTRPC } from "~/trpc/react";

import { useToast } from "../../panels/ToastProvider";
import { assetCategoryLabel, type AssetCategoryKey, type AssetScopeKey } from "../asset-categories";

/** 上传目标（弹窗选出）：缺省沿用当前筛选档位 / 分类 / 子目录。 */
export type AssetUploadOptions = {
  category?: AssetCategoryKey;
  projectId?: string;
  scope?: AssetScopeKey;
  subdir?: string | null;
};

/** 单个失败文件：本批下标 + 文件名 + 可读原因（弹窗逐条列出并按 index 重试）。 */
export type AssetUploadFailure = { index: number; message: string; name: string };

/** 一次上传的结构化结果：成功数 + 失败明细。 */
export type AssetUploadResult = { failed: Array<AssetUploadFailure>; ok: number };

const NO_PROJECT_MESSAGE = "项目资产上传需要先选择所属项目";

export function useAssetUpload(args: {
  category: AssetCategoryKey;
  refresh: () => void;
  scope: AssetScopeKey;
  subdirPath: string | null;
}): {
  uploadFiles: (files: Array<File>, options?: AssetUploadOptions) => Promise<AssetUploadResult>;
  uploading: boolean;
} {
  const { category, refresh, scope, subdirPath } = args;
  const trpc = useTRPC();
  const toast = useToast();
  const uploadMutation = useMutation(trpc.asset.createFromUpload.mutationOptions());

  const uploadFiles = useCallback(
    async (files: Array<File>, options?: AssetUploadOptions): Promise<AssetUploadResult> => {
      if (files.length === 0) {
        return { failed: [], ok: 0 };
      }
      const uploadScope = options?.scope ?? scope;
      const uploadCategory = options?.category ?? category;
      const uploadProjectId = options?.projectId ?? "";
      const uploadSubdir = options?.subdir === undefined ? subdirPath : options.subdir;
      if (uploadScope === "project" && uploadProjectId.trim() === "") {
        toast.error(NO_PROJECT_MESSAGE);
        return {
          failed: files.map((file, index) => ({
            index,
            message: NO_PROJECT_MESSAGE,
            name: file.name,
          })),
          ok: 0,
        };
      }
      const shared = {
        category: uploadCategory,
        scope: uploadScope,
        ...(uploadScope === "project" ? { projectId: uploadProjectId } : {}),
        ...(uploadSubdir === null || uploadSubdir === "" ? {} : { subdir: uploadSubdir }),
      };
      /* 各文件互不依赖：并行上传，失败逐条收集（顺序失败不挡其余文件）。 */
      const results = await Promise.all(
        files.map(async (file, index) => {
          try {
            const dataUrl = await readFileAsDataUrl(file);
            await uploadMutation.mutateAsync({
              ...shared,
              dataUrl,
              fileName: file.name,
            });
            return null;
          } catch (error) {
            return { index, message: errorText(error, "上传失败"), name: file.name };
          }
        }),
      );
      const ok = results.filter((failure) => failure === null).length;
      const failed = results.filter((failure): failure is AssetUploadFailure => failure !== null);
      refresh();
      if (ok > 0) {
        toast.info(
          `已上传 ${String(ok)} 个文件到${uploadScope === "project" ? "项目" : "公共"}「${assetCategoryLabel(uploadCategory)}」`,
        );
      }
      if (failed.length > 0) {
        const head = failed
          .slice(0, 3)
          .map((failure) => `${failure.name}（${failure.message}）`)
          .join("、");
        toast.error(
          `${String(failed.length)} 个文件上传失败：${head}${failed.length > 3 ? " 等" : ""}`,
        );
      }
      return { failed, ok };
    },
    [category, refresh, scope, subdirPath, toast, uploadMutation],
  );

  return { uploadFiles, uploading: uploadMutation.isPending };
}
