"use client";

// DynamicWorkflowForm 的图片上传：文件选择、上传目标、本地预览与失败出口。
// 读文件与调接口是异步的，但 `<input type=file>` 的 onChange 只要求 void
// 返回 —— 调用方不需要 await，失败在这里转成可读的 uploadError。

import { useCallback, useState } from "react";

import { useFilePicker } from "~/components/ui/file-picker";
import { errorMessage } from "~/lib/error-message";
import { readFileAsDataUrl } from "~/lib/file-io";
import { omitKey } from "~/lib/omit-key";
import { uploadImageFile } from "~/lib/project-canvas/canvas-api";

import type { DynamicWorkflowFormProps } from "../dynamic-workflow-form-config";

export function useDynamicWorkflowUpload({
  onChange,
  onUploadError,
  onUploadProgress,
  values,
}: {
  onChange: DynamicWorkflowFormProps["onChange"];
  onUploadError: DynamicWorkflowFormProps["onUploadError"];
  onUploadProgress: DynamicWorkflowFormProps["onUploadProgress"];
  values: DynamicWorkflowFormProps["values"];
}) {
  const [uploadTarget, setUploadTarget] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  /* 上传失败的原因（可读文案）：此前只在 console 留一行，表单里没有任何
   * 出口，用户看到的是「点了没反应 / 图片没进来」。 */
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dismissUploadError = useCallback(() => {
    setUploadError(null);
  }, []);
  /* 本地图片预览（ioKey → data URL）：选完立刻显示，不依赖 ComfyUI 上传成功或
   * 是否运行。上传失败 / 未启动时值不会回填，但用户选的那张图仍应看得见。 */
  const [previews, setPreviews] = useState<Record<string, string>>({});

  const set = useCallback(
    (ioKey: string, value: unknown) => {
      /* 清空某格 → 撤掉它的本地预览，避免「值已空却还显示旧图」。 */
      if (value === "" || value === null || value === undefined) {
        setPreviews((prev) => {
          if (prev[ioKey] === undefined) {
            return prev;
          }
          return omitKey(prev, ioKey);
        });
      }
      onChange({ ...values, [ioKey]: value });
    },
    [values, onChange],
  );

  const onFile = useCallback(
    async (file: File) => {
      const target = uploadTarget;
      if (target === null || target === "") {
        return;
      }
      setUploading(true);
      setUploadError(null);
      /* 本地预览：读成 data URL 后存起来，选完立刻显示、不依赖 ComfyUI 是否运行。
       * **不 await** —— 它是附带效果，读文件的异步不该推迟真正的上传时序；读失败
       * 也只是没有本地预览，不阻断上传。 */
      void readFileAsDataUrl(file)
        .then((dataUrl) => {
          setPreviews((prev) => ({ ...prev, [target]: dataUrl }));
        })
        .catch(() => undefined);
      try {
        /* ComfyUI 未运行 / 正在启动时由客户端自动等就绪后重试；等待期间
         * 把「正在启动…」上抛给调用方（画布节点/库节点有提示条位置）。 */
        const name = await uploadImageFile(file, {
          onProgress: (message) => onUploadProgress?.(message),
        });
        set(target, name);
      } catch (error) {
        const message = errorMessage(error, "上传失败");
        // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
        console.error("[DynamicWorkflowForm] upload failed", error);
        setUploadError(message);
        onUploadError?.(message);
      } finally {
        setUploading(false);
        setUploadTarget(null);
      }
    },
    [uploadTarget, set, onUploadError, onUploadProgress],
  );

  /* 图片输入选择器：隐藏 input、「点谁去触发」与「选完复位 value」收进
   *  `ui/file-picker` —— 此前本 hook 自己持 ref、自己 click、自己在
   *  onChange 里复位 `event.target.value`（同一套样板全库 9 份）。 */
  const uploadPicker = useFilePicker({
    accept: "image/*",
    onPick: (file) => {
      void onFile(file);
    },
  });

  const pickFile = useCallback(
    (ioKey: string) => {
      setUploadTarget(ioKey);
      uploadPicker.open();
    },
    [uploadPicker],
  );

  /* 本地预览地址（仅当用户刚选过这张图时有值）；没有则回退到按值算出的
   * ComfyUI 代理地址（见 WidgetControl 的 previewSrc ?? mediaPreviewUrl）。 */
  const localPreviewUrl = useCallback(
    (ioKey: string): string | undefined => previews[ioKey],
    [previews],
  );

  return {
    dismissUploadError,
    fileInputProps: uploadPicker.inputProps,
    localPreviewUrl,
    pickFile,
    set,
    uploadError,
    uploading,
    uploadTarget,
  };
}
