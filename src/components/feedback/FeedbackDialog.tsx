"use client";

/* ── 「运行反馈」弹窗（规范 17 第③层视图）──────────────────────────────
 * 纯展示 + 组合 ui 基元：一切状态与动作从 useFeedbackDialog 的 controller 取，
 * 组件自身不发请求、不写业务规则。图片选择用 ui/file-picker 的 useFilePicker。
 */

import { useState, type ReactNode } from "react";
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
import { SelectChip } from "~/components/ui/select-chip";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import type { FeedbackController } from "./hooks/use-feedback-dialog";

type FeedbackDialogProps = {
  controller: FeedbackController;
  onClose: () => void;
  open: boolean;
};

/* 第一步的选项表（规范 03 §3.16.2 第 6 条：先问元信息，自由文本放第二步）。
 * 选项值是纯展示事实，会原样进 Issue 正文的「问题定位」段。 */
const FEEDBACK_AREAS = [
  "首页",
  "画布",
  "工坊",
  "成片",
  "资源库",
  "角色库",
  "模型",
  "设置",
  "其他",
] as const;
const FEEDBACK_KINDS = ["功能异常", "界面显示", "性能卡顿", "其他"] as const;
const FEEDBACK_SEVERITIES = ["阻塞", "一般", "轻微"] as const;
const FEEDBACK_REPRODUCIBILITIES = ["必现", "偶尔", "只出现一次"] as const;

/** 一枚单选组：标签 + 一排 chip（元信息四题共用这一份形态）。 */
const MetaChips = ({
  label,
  options,
  selected,
  onSelect,
}: {
  label: string;
  onSelect: (value: string) => void;
  options: ReadonlyArray<string>;
  selected: string;
}) => {
  return (
    <div aria-label={label} className="flex flex-wrap gap-1.5" role="radiogroup">
      {options.map((option) => (
        <SelectChip
          key={option}
          onClick={() => {
            onSelect(option);
          }}
          selected={selected === option}
          shape="pill"
        >
          <span>{option}</span>
        </SelectChip>
      ))}
    </div>
  );
};

/** 第一题的组标题（其余三题共用）。 */
const MetaGroup = ({ children, label }: { children: ReactNode; label: string }) => {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-ink-strong text-xs font-medium">{label}</p>
      {children}
    </div>
  );
};

export const FeedbackDialog = ({ controller: c, onClose, open }: FeedbackDialogProps) => {
  const picker = useFilePicker({
    accept: "image/png,image/jpeg,image/webp,image/gif",
    onPick: (file) => {
      c.addImage(file);
    },
  });
  /* 两步：先定位问题（元信息），再写自由文本 + 截图。关闭时回到第一步，
   * 下次打开重新从「先问元信息」开始（不在关闭后残留上次的步骤）。 */
  const [step, setStep] = useState<"meta" | "detail">("meta");
  const metaReady = c.meta.area !== "";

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
          setStep("meta");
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
            {step === "meta"
              ? "先选清楚问题出在哪儿、哪一类、多严重、能不能复现；下一步再写细节。"
              : "填清遇到的问题，附上截图与运行日志；应用会收成一份本机反馈包并生成 Issue 正文。若运行环境装有已登录的 cnb cli，可一键提交到仓库；否则复制正文到新建页提交。"}
          </DialogDescription>
        </DialogHeader>

        {step === "meta" ? (
          <div className="flex flex-col gap-3">
            <MetaGroup label="问题发生在哪个界面">
              <MetaChips
                label="问题发生在哪个界面"
                onSelect={(value) => {
                  c.setMeta({ area: value });
                }}
                options={FEEDBACK_AREAS}
                selected={c.meta.area}
              />
            </MetaGroup>
            <MetaGroup label="哪类问题">
              <MetaChips
                label="哪类问题"
                onSelect={(value) => {
                  c.setMeta({ kind: value });
                }}
                options={FEEDBACK_KINDS}
                selected={c.meta.kind}
              />
            </MetaGroup>
            <MetaGroup label="严重度">
              <MetaChips
                label="严重度"
                onSelect={(value) => {
                  c.setMeta({ severity: value });
                }}
                options={FEEDBACK_SEVERITIES}
                selected={c.meta.severity}
              />
            </MetaGroup>
            <MetaGroup label="能不能复现">
              <MetaChips
                label="能不能复现"
                onSelect={(value) => {
                  c.setMeta({ reproducibility: value });
                }}
                options={FEEDBACK_REPRODUCIBILITIES}
                selected={c.meta.reproducibility}
              />
            </MetaGroup>
          </div>
        ) : (
          <>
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
                  <Button
                    disabled={!c.canAddImage}
                    onClick={picker.open}
                    size="sm"
                    variant="outline"
                  >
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
                  {c.result.diagnosticsIncluded ? " + 诊断日志" : ""}
                  ；下一步：复制正文 → 打开新建 Issue 页 → 粘贴提交，并把反馈包里的截图 /
                  诊断包一并上传。
                </p>
              </div>
            )}
          </>
        )}

        <DialogFooter>
          {step === "meta" ? (
            <>
              <Button onClick={onClose} variant="outline">
                取消
              </Button>
              <Button
                disabled={!metaReady}
                onClick={() => {
                  setStep("detail");
                }}
              >
                下一步：填写描述
              </Button>
            </>
          ) : (
            <>
              <Button
                onClick={() => {
                  setStep("meta");
                }}
                variant="outline"
              >
                上一步
              </Button>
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
              <Button
                disabled={!submitted || c.submitting}
                onClick={c.openIssuePage}
                variant="outline"
              >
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
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
