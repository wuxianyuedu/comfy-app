"use client";

/* ── 「运行反馈」弹窗的 controller（规范 17 第②层）──────────────────────
 * 视图只拿这份 controller 渲染，不含 IO：网络在 ~/lib/feedback/feedback-client，
 * 复制 / 打开的反馈走 ui 的现成出口，浏览器外部动作归 tRPC setting.openExternal。
 * 状态分三块：草稿（描述 / 图片 / 诊断开关）、一次提交的执行态、提交结果。
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { useToast } from "~/components/studio/panels/ToastProvider.tsx";
import { useExternalAction } from "~/components/ui/use-external-action";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { readFileAsDataUrl } from "~/lib/file-io";
import {
  FEEDBACK_NEW_ISSUE_URL,
  MAX_IMAGES,
  type FeedbackCliStatus,
  type FeedbackDraft,
  type FeedbackMeta,
  type FeedbackPublishResult,
} from "~/lib/feedback/feedback-contract";
import {
  getFeedbackCliStatus,
  publishFeedback,
  submitFeedback,
  type FeedbackExportResult,
} from "~/lib/feedback/feedback-client";

/** 界面里一张待提交的截图（data URL 直接当预览用，不另存一份）。 */
export type FeedbackImage = { dataUrl: string; name: string };

/** 环境信息在浏览器侧采集（纯事实，不含任何口令 / 路径）。 */
function collectEnvironment(): FeedbackDraft["environment"] {
  return {
    appVersion: "",
    platform: typeof navigator === "undefined" ? "未知" : navigator.platform || "未知",
    userAgent: typeof navigator === "undefined" ? "未知" : navigator.userAgent,
    when: new Date().toLocaleString(),
  };
}

export type FeedbackController = {
  /** 添加一张截图；失败给 toast，不打断填写。 */
  addImage: (file: File) => void;
  /** 是否还能再加图。 */
  canAddImage: boolean;
  /** 运行环境里的 cnb cli 状态（null = 还没探测完）。 */
  cli: FeedbackCliStatus | null;
  /** 关闭弹窗（并清掉上一次的失败态）。 */
  close: () => void;
  /** 复制预填正文（成功 / 失败都由 toast 念出来）。 */
  copyIssueBody: () => void;
  /** 当前描述。 */
  description: string;
  /** 已添加的截图。 */
  images: Array<FeedbackImage>;
  /** 诊断日志开关。 */
  includeDiagnostics: boolean;
  /** 第一步收集的元信息（界面 / 类型 / 严重度 / 复现性）。 */
  meta: FeedbackMeta;
  /** 打开 CNB 新建 Issue 页（系统默认浏览器，桌面壳内 target=_blank 打不开）。 */
  openIssuePage: () => void;
  /** 打开已建好的 Issue（系统默认浏览器）。 */
  openPublishedIssue: () => void;
  /** 把反馈包提交到 CNB 仓库（cli 可用时）。 */
  publish: () => void;
  /** 上一次「提交到仓库」的结果（null = 还没提交过）。 */
  published: FeedbackPublishResult | null;
  /** 是否正在提交到仓库。 */
  publishing: boolean;
  /** 删掉第 index 张截图。 */
  removeImage: (index: number) => void;
  /** 上一次提交的结果（null = 还没提交过）。 */
  result: FeedbackExportResult | null;
  /** 改描述。 */
  setDescription: (value: string) => void;
  /** 切换诊断日志开关。 */
  setIncludeDiagnostics: (value: boolean) => void;
  /** 改元信息（局部合并；第一步的选项）。 */
  setMeta: (patch: Partial<FeedbackMeta>) => void;
  /** 提交反馈（校验 → 落盘 → 给出口）。 */
  submit: () => void;
  /** 本次提交是否正在跑。 */
  submitting: boolean;
};

export function useFeedbackDialog(open: boolean): FeedbackController {
  const toast = useToast();
  const trpc = useTRPC();
  const openExternalM = useMutation(trpc.setting.openExternal.mutationOptions());
  const lock = useReentrancyLock();

  const [description, setDescription] = useState("");
  const [images, setImages] = useState<Array<FeedbackImage>>([]);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  /* 元信息在第一次打开时就有默认档：用户只需改不对的那几枚，不必逐题作答。 */
  const [meta, setMetaState] = useState<FeedbackMeta>({
    area: "",
    kind: "功能异常",
    reproducibility: "必现",
    severity: "一般",
  });
  const setMeta = useCallback((patch: Partial<FeedbackMeta>) => {
    setMetaState((prev) => ({ ...prev, ...patch }));
  }, []);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<FeedbackExportResult | null>(null);
  const [cli, setCli] = useState<FeedbackCliStatus | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<FeedbackPublishResult | null>(null);

  const report = useCallback(
    (kind: "ok" | "err", detail: string) => {
      if (kind === "err") {
        toast.error("打开浏览器失败", detail);
      } else {
        toast.info(detail);
      }
    },
    [toast],
  );
  const external = useExternalAction({ target: "browser", report });
  const copy = useCopyFeedback({
    onSuccess: () => toast.success("已复制 Issue 正文", "粘贴到新建 Issue 页即可提交"),
    onFailure: () => toast.error("复制失败", copyFailureText("反馈包里的 issue.md 全文")),
  });

  /* 弹窗打开时探测一次环境：cli 在不在、登没登。失败不打断填写，
   * 界面会把「不可用」如实念出来并保留复制 / 打开页的回退（硬规则 4）。 */
  useEffect(() => {
    if (!open) {
      return;
    }
    let alive = true;
    void getFeedbackCliStatus().then((status) => {
      if (alive) {
        setCli(status);
      }
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const addImage = useCallback(
    (file: File) => {
      if (images.length >= MAX_IMAGES) {
        toast.error(`最多 ${MAX_IMAGES} 张截图`, "请先移除一张再添加");
        return;
      }
      void readFileAsDataUrl(file)
        .then((dataUrl) => {
          setImages((prev) =>
            prev.length >= MAX_IMAGES ? prev : [...prev, { dataUrl, name: file.name }],
          );
        })
        .catch(() => toast.error("读取截图失败", "请换一张图片重试"));
    },
    [images.length, toast],
  );

  const removeImage = useCallback((index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const submit = useCallback(() => {
    if (!lock.tryEnter()) {
      return;
    }
    if (description.trim() === "") {
      toast.error("请填写问题描述", "说清遇到了什么、期望是什么");
      lock.exit();
      return;
    }
    setSubmitting(true);
    const draft: FeedbackDraft = {
      description,
      images,
      environment: collectEnvironment(),
      includeDiagnostics,
      ...(meta.area === "" ? {} : { meta }),
    };
    void submitFeedback(draft)
      .then((res) => {
        setResult(res);
        if (res.ok) {
          toast.success("反馈包已保存到本机", res.relativePath, 6000);
        } else {
          toast.error("保存反馈失败", res.error);
        }
      })
      .finally(() => {
        setSubmitting(false);
        lock.exit();
      });
  }, [description, images, includeDiagnostics, lock, meta, toast]);

  const copyIssueBody = useCallback(() => {
    if (result?.ok === true) {
      copy(result.issueBody);
    }
  }, [copy, result]);

  const openIssuePage = useCallback(() => {
    void external.runWithTarget(FEEDBACK_NEW_ISSUE_URL, (url) =>
      openExternalM.mutateAsync({ url }),
    );
  }, [external, openExternalM]);

  const publish = useCallback(() => {
    if (!lock.tryEnter() || result?.ok !== true) {
      return;
    }
    setPublishing(true);
    void publishFeedback(result.packageName)
      .then((res) => {
        setPublished(res);
        if (res.ok && res.error === "") {
          toast.success(
            "反馈已提交到仓库",
            `Issue #${res.issueNumber} · ${res.uploaded} 个附件`,
            6000,
          );
        } else if (res.ok) {
          toast.success("Issue 已建，但附件未全带上", res.error, 8000);
        } else {
          toast.error("提交失败，可复制正文手动提交", res.error, 8000);
        }
      })
      .finally(() => {
        setPublishing(false);
        lock.exit();
      });
  }, [lock, result, toast]);

  const openPublishedIssue = useCallback(() => {
    if (published?.ok === true) {
      void external.runWithTarget(published.issueUrl, (url) => openExternalM.mutateAsync({ url }));
    }
  }, [external, openExternalM, published]);

  const close = useCallback(() => {
    setResult(null);
    setPublished(null);
  }, []);

  return useMemo(
    () => ({
      cli,
      close,
      copyIssueBody,
      description,
      includeDiagnostics,
      images,
      canAddImage: images.length < MAX_IMAGES && open,
      meta,
      openIssuePage,
      openPublishedIssue,
      publish,
      published,
      publishing,
      result,
      submitting,
      addImage,
      removeImage,
      setDescription,
      setIncludeDiagnostics,
      setMeta,
      submit,
    }),
    [
      cli,
      close,
      copyIssueBody,
      description,
      includeDiagnostics,
      images,
      meta,
      open,
      openIssuePage,
      openPublishedIssue,
      publish,
      published,
      publishing,
      result,
      submitting,
      addImage,
      removeImage,
      setIncludeDiagnostics,
      setMeta,
      submit,
    ],
  );
}
