"use client";

/* ── 「运行反馈」弹窗（规范 17 第③层视图）──────────────────────────────
 * 纯展示 + 组合 ui 基元：一切状态与动作从 useFeedbackDialog 的 controller 取，
 * 组件自身不发请求、不写业务规则。图片选择用 ui/file-picker 的 useFilePicker。
 */

import {
  AlertCircle,
  CheckCircle2,
  Clipboard,
  CloudUpload,
  ExternalLink,
  FileText,
  ImagePlus,
  RotateCw,
  X,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { FieldLabel } from "~/components/ui/field";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import type { FeedbackController } from "./hooks/use-feedback-dialog";

type FeedbackDialogProps = {
  controller: FeedbackController;
  onClose: () => void;
  open: boolean;
};

export function FeedbackDialog({ controller: c, onClose, open }: FeedbackDialogProps) {
  const picker = useFilePicker({
    accept: "image/png,image/jpeg,image/webp,image/gif",
    onPick: (file) => {
      c.addImage(file);
    },
  });

  /* 一屏一枚实心（PRODUCT.md 原则 3 / 规范 §3.16.2）：按阶段把唯一实心让给
   * 当前那一步的主操作，其余降为 outline。三段互斥且穷尽——
   * 未出包（含打包失败）→「生成反馈包」；已出包且有 cli →「提交到仓库」；
   * 已出包且无 cli →「复制 Issue 正文」承担实心手动兜底。 */
  const submitted = c.result?.ok === true;
  const cliAvailable = c.cli?.available === true;
  const genPrimary = !submitted;
  const publishPrimary = submitted && cliAvailable;
  const copyPrimary = submitted && !cliAvailable;

  /* 「生成反馈包」按钮文案：打包中念进度，已出包降为次要的「重新生成」。 */
  let genLabel = "生成反馈包";
  if (c.submitting) {
    genLabel = "正在打包…";
  } else if (submitted) {
    genLabel = "重新生成";
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          c.close();
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="w-xl">
        <DialogHeader>
          <DialogTitle>反馈应用运行问题</DialogTitle>
          <DialogDescription>
            填清遇到的问题，附上截图与运行日志；应用会收成一份本机反馈包并生成 Issue 正文。
            若运行环境装有已登录的 cnb cli，可一键提交到仓库；否则复制正文到新建页提交。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="feedback-description">问题描述</FieldLabel>
            <Textarea
              className="min-h-28"
              id="feedback-description"
              onChange={(event) => {
                c.setDescription(event.target.value);
              }}
              placeholder="例如：点了生成后界面一直转圈，日志里最后一行是……期望是……"
              value={c.description}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <FieldLabel>截图</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              {c.images.map((image, index) => (
                <div
                  className="border-border relative size-16 overflow-hidden rounded-md border"
                  key={`${image.name}-${index}`}
                >
                  <MediaThumbnail
                    alt={`截图 ${index + 1}`}
                    className="h-full w-full object-cover"
                    src={image.dataUrl}
                  />
                  <Button
                    aria-label={`移除截图 ${index + 1}`}
                    className="absolute top-0.5 right-0.5 rounded-full"
                    onClick={() => {
                      c.removeImage(index);
                    }}
                    size="icon-xs"
                    variant="secondary"
                  >
                    <X data-icon="inline-start" size={12} />
                  </Button>
                </div>
              ))}
              <Button disabled={!c.canAddImage} onClick={picker.open} size="sm" variant="outline">
                <ImagePlus data-icon="inline-start" size={14} />
                添加截图
              </Button>
              <FilePicker {...picker.inputProps} />
            </div>
            <p className="text-ink-muted text-2xs">
              最多 6 张 PNG / JPG / WebP / GIF，单张不超过 10MB。
            </p>
          </div>

          <FieldLabel className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              checked={c.includeDiagnostics}
              onCheckedChange={(value) => {
                c.setIncludeDiagnostics(value === true);
              }}
            />
            <span>附带运行日志诊断包（推荐，排障最有用的一段现场）</span>
          </FieldLabel>
        </div>

        {c.cli !== null && !c.cli.available && (
          <div className="border-warning/30 bg-warning/5 flex items-start gap-2 rounded-lg border p-3">
            <AlertCircle className="text-warning-strong mt-0.5 shrink-0" size={14} />
            <p className="text-ink-soft text-xs">
              环境里的 cnb cli 不可用（{c.cli.reason}），仍可复制正文手动提交。
            </p>
          </div>
        )}

        {c.published?.ok === false && (
          <Alert variant="danger">
            <AlertCircle size={16} />
            <AlertTitle>提交到仓库失败</AlertTitle>
            <AlertDescription>
              {c.published.error === ""
                ? "建单未成功，可重试或复制正文手动提交。"
                : c.published.error}
              <span className="mt-2 flex flex-wrap gap-2">
                <Button
                  disabled={c.publishing || c.submitting}
                  onClick={c.publish}
                  size="sm"
                  variant="outline"
                >
                  <RotateCw data-icon="inline-start" size={14} />
                  重试提交
                </Button>
                <Button
                  disabled={c.submitting}
                  onClick={c.copyIssueBody}
                  size="sm"
                  variant="outline"
                >
                  <Clipboard data-icon="inline-start" size={14} />
                  复制 Issue 正文
                </Button>
              </span>
            </AlertDescription>
          </Alert>
        )}

        {c.result?.ok === false && (
          <Alert variant="danger">
            <AlertCircle size={16} />
            <AlertTitle>生成反馈包失败</AlertTitle>
            <AlertDescription>
              {c.result.error === "" ? "保存本机反馈包时出错，请重试。" : c.result.error}
              <span className="mt-2 flex flex-wrap gap-2">
                <Button disabled={c.submitting} onClick={c.submit} size="sm" variant="outline">
                  <RotateCw data-icon="inline-start" size={14} />
                  重试生成
                </Button>
              </span>
            </AlertDescription>
          </Alert>
        )}

        {c.published?.ok === true && (
          <div className="border-success-strong/30 bg-success/5 flex flex-col gap-1.5 rounded-lg border p-3">
            <p className="text-success-strong flex items-center gap-1.5 text-sm font-medium">
              <CheckCircle2 size={14} />
              已提交到仓库：Issue #{c.published.issueNumber}
            </p>
            <p className="text-ink-muted text-2xs break-all">{c.published.issueUrl}</p>
            {c.published.error !== "" && (
              <p className="text-warning-strong text-xs">{c.published.error}</p>
            )}
            <Button onClick={c.openPublishedIssue} size="sm" variant="outline">
              <ExternalLink data-icon="inline-start" size={14} />
              打开该 Issue
            </Button>
          </div>
        )}

        {c.result?.ok === true && (
          <div className="border-success-strong/30 bg-success/5 flex flex-col gap-1.5 rounded-lg border p-3">
            <p className="text-success-strong flex items-center gap-1.5 text-sm font-medium">
              <FileText size={14} />
              反馈包已保存
            </p>
            <p className="text-ink-muted text-2xs break-all">{c.result.packagePath}</p>
            <p className="text-ink-soft text-xs">
              含 {c.result.imageCount} 张截图
              {c.result.diagnosticsIncluded ? " + 诊断日志" : ""}；下一步：复制正文 → 打开新建 Issue
              页 → 粘贴提交，并把反馈包里的截图 / 诊断包一并上传。
            </p>
          </div>
        )}

        <DialogFooter>
          <Hint
            label={
              cliAvailable
                ? "调用运行环境中已登录的 cnb cli 建单并上传附件"
                : "运行环境没有可用的 cnb cli，请用下面两个按钮手动提交"
            }
            wrap
          >
            <Button
              disabled={!submitted || c.submitting || c.publishing || !cliAvailable}
              onClick={c.publish}
              variant={publishPrimary ? "primary-solid" : "outline"}
            >
              {c.publishing && <Spinner data-icon="inline-start" />}
              <CloudUpload data-icon="inline-end" size={14} />
              {c.publishing ? "正在提交…" : "提交到仓库"}
            </Button>
          </Hint>
          <Button
            disabled={!submitted || c.submitting}
            onClick={c.copyIssueBody}
            variant={copyPrimary ? "primary-solid" : "outline"}
          >
            <Clipboard data-icon="inline-start" size={14} />
            复制 Issue 正文
          </Button>
          <Button disabled={!submitted || c.submitting} onClick={c.openIssuePage} variant="outline">
            <ExternalLink data-icon="inline-start" size={14} />
            打开新建 Issue 页
          </Button>
          <Button
            disabled={c.submitting || c.description.trim() === ""}
            onClick={c.submit}
            variant={genPrimary ? "primary-solid" : "outline"}
          >
            {c.submitting && <Spinner data-icon="inline-start" />}
            {genLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
