"use client";

// 详情面板头部：标题 + 元信息 chip 行 + 类型/模型编辑器 + 操作按钮组。
// 纯展示；「导入画布」与右上角按钮同款式。

import { useState } from "react";
import {
  CloudUpload,
  Download,
  Edit3,
  GitCompare,
  Landmark,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  UploadCloud,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { modeLabel } from "../workflow-library-config";
import type { WorkflowRow } from "../workflow-library-config";
import { ActionButton } from "./DetailControls";
import { ModelTagPicker } from "./MetaEditor";
import type { MetaEditorController } from "../hooks/use-workflow-library-detail";

type DetailHeaderProps = {
  /** 「转为云端」进行中。 */
  busyConvertCloud: boolean;
  /** 「转为官方」进行中（本条工作流的转换请求在飞）。 */
  busyConvertOfficial: boolean;
  busyDownload: boolean;
  /** 「转本地」进行中（本条工作流的导出请求在飞，#5341）。 */
  busyExport: boolean;
  busyPublish: boolean;
  busyResync: boolean;
  /** 「从 JSON 更新」进行中（仅在线工作流有该入口）。 */
  busyUpdateJson: boolean;
  canConvertCloud: boolean;
  /** 仅磁盘工作流可转官方 / 云端；在线 / 未载入占位行不渲染这两个按钮。 */
  canConvertOfficial: boolean;
  /** 在线行一键转本地编辑副本（#5341）：复制语义，仅在线行。 */
  canExportLocal: boolean;
  /** 推送到在线稳定版（#5338）：复制语义，同域仅本地行。 */
  canPublish: boolean;
  canResync: boolean;
  /** 开发版本机覆盖入口（#5386）：仅 dev 由详情 controller 提供；正式版缺省。
   *  `currentMs` 是本机库里的值（null = 没覆盖，实际用固件值）。 */
  devTimeout?: {
    currentMs: number | null;
    patch: (ms: number) => Promise<void>;
  };
  isTechnical: boolean;
  /** 类型 / 模型编辑器（含多模式与模型标签），渲染在头部内。 */
  meta: MetaEditorController;
  missing: boolean;
  onConvertCloud: () => void;
  onConvertOfficial: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onEdit: () => void;
  /** 在线行一键转本地编辑副本（#5341）：复制语义，仅在线行。 */
  onExportForLocalEdit: () => void;
  onPublish: () => void;
  onResync: () => void;
  /** 推送前先看差异（ISSUE #5339）：切到「对比」页签。 */
  onShowDiff: () => void;
  onUpdateJson: () => void;
  onUse: () => void;
  /** 仅云端 / 官方工作流显示「更新」入口（磁盘工作流走「同步」）。 */
  showUpdateJson: boolean;
  usable: boolean;
  workflow: WorkflowRow;
};

export function DetailHeader({
  workflow,
  usable,
  canConvertOfficial,
  canConvertCloud,
  canExportLocal,
  canPublish,
  canResync,
  showUpdateJson,
  missing,
  isTechnical,
  busyConvertOfficial,
  busyConvertCloud,
  busyDownload,
  busyExport,
  busyPublish,
  busyResync,
  busyUpdateJson,
  devTimeout,
  meta,
  onEdit,
  onResync,
  onDownload,
  onDelete,
  onExportForLocalEdit,
  onConvertOfficial,
  onConvertCloud,
  onPublish,
  onShowDiff,
  onUpdateJson,
  onUse,
}: DetailHeaderProps) {
  /* 多模式时点击顶部模式徽标展开全部模式的小提示（问题：模式重复罗列，
   * 收敛到顶部一处）。 */
  const [showAllModes, setShowAllModes] = useState(false);
  const [devTimeoutOpen, setDevTimeoutOpen] = useState(false);
  const [devTimeoutDraft, setDevTimeoutDraft] = useState("");
  const [devTimeoutError, setDevTimeoutError] = useState<string | null>(null);
  const modes = workflow.modes ?? [];

  const openDevTimeout = (open: boolean) => {
    setDevTimeoutOpen(open);
    if (open) {
      setDevTimeoutDraft(
        devTimeout?.currentMs === null || devTimeout?.currentMs === undefined
          ? ""
          : String(Math.round(devTimeout.currentMs / 60_000)),
      );
      setDevTimeoutError(null);
    }
  };

  const commitDevTimeout = async () => {
    if (!devTimeout) {
      return;
    }
    const minutes = Number(devTimeoutDraft);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      setDevTimeoutError("请输入正数分钟");
      return;
    }
    try {
      await devTimeout.patch(Math.round(minutes * 60_000));
      setDevTimeoutError(null);
      setDevTimeoutOpen(false);
    } catch {
      setDevTimeoutError("保存失败，请重试");
    }
  };

  return (
    <div className="border-border-subtle border-b px-5 py-4">
      {/* 标题区与操作按钮组同排。面板被挤窄时**整组按钮换到第二行**：根容器是
          `overflow-hidden`，按钮组溢出右侧会直接消失（此前小屏看不到「删除」）。
          与编辑器顶栏同一套退化顺序：让位的是标题区（截断），换行的是按钮组，
          按钮本身绝不压扁。 */}
      <div
        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2"
        data-testid="detail-header-row"
      >
        <div className="min-w-45 flex-1" data-testid="detail-title-block">
          <Hint label={workflow.name}>
            <h2
              className={[
                "truncate text-lg font-semibold",
                isTechnical ? "text-ink-strong font-mono" : "text-ink",
              ].join(" ")}
            >
              {workflow.name}
            </h2>
          </Hint>
          {/* `leading-none`：这一行的三个胶囊各自继承不同祖先的 line-height
              —— 任务类型胶囊在 `Button` 里，继承的是 Button 的 `text-sm`
              （20px 行高），来源 / 模型标签继承的是父级（15px）—— 于是等宽的
              三块底色高矮不一，`items-center` 只保证居中，看过去就是「上下没
              对齐」。行高统一到 1 之后，三者都由自己的字号（10px）决定。 */}
          <div className="mt-2 flex flex-wrap items-center gap-2 leading-none">
            <span className="relative">
              {/* 「全部模式」浮层走 ui/popover 基元（#4468）：点击外部 / Escape
                  收起由基元自带 —— 手写 absolute 浮层只能靠再点一次徽标收起，
                  会一直悬在标题上方遮挡内容。Trigger 在内、Hint 在外（#1384）。 */}
              <Popover onOpenChange={setShowAllModes} open={showAllModes && modes.length > 1}>
                <Hint
                  accessibleName
                  label={
                    modes.length > 1
                      ? "该工作流支持多种模式，点击查看全部"
                      : modes[0] !== undefined && modes[0] !== ""
                        ? `${modeLabel(modes[0])}（${modes[0]}）`
                        : undefined
                  }
                  wrap
                >
                  <PopoverTrigger
                    render={
                      <Button
                        className={`h-auto gap-0 p-0 disabled:opacity-100 ${
                          modes.length > 1 ? "cursor-pointer" : "cursor-default"
                        }`}
                        disabled={modes.length <= 1}
                        variant="ghost"
                      />
                    }
                  >
                    <TaskTypeChip taskType={workflow.taskType} />
                  </PopoverTrigger>
                </Hint>
                <PopoverContent
                  align="start"
                  className="bg-panel w-auto min-w-35 gap-0.5 p-1.5 shadow-xl"
                >
                  {modes.map((code) => (
                    <span
                      className={`text-2xs rounded px-2 py-0.5 ${
                        code === workflow.defaultMode
                          ? "bg-primary/15 text-primary-strong"
                          : "text-ink-faint"
                      }`}
                      key={code}
                    >
                      {modeLabel(code)}
                      {code === workflow.defaultMode ? "（默认）" : ""}
                    </span>
                  ))}
                </PopoverContent>
              </Popover>
            </span>
            <SourceTag source={workflow.source} />
            {devTimeout && (
              <Hint
                accessibleName
                label="开发版可覆盖：写回本机库 paramMap.timeoutMs；正式版始终以仓库固件为准"
                wrap
              >
                <Popover onOpenChange={openDevTimeout} open={devTimeoutOpen}>
                  <PopoverTrigger
                    render={<Button className="text-3xs h-auto gap-0 p-0" variant="ghost" />}
                  >
                    <span
                      className="bg-subtle text-ink-faint rounded px-2 py-0.5"
                      data-testid="dev-timeout-chip"
                    >
                      超时{" "}
                      {devTimeout.currentMs === null
                        ? "固件默认"
                        : `${Math.round(devTimeout.currentMs / 60_000)}min`}
                    </span>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="flex w-64 flex-col gap-2">
                    <Input
                      aria-label="超时（分钟）"
                      min={1}
                      onChange={(event) => {
                        setDevTimeoutDraft(event.target.value);
                      }}
                      type="number"
                      value={devTimeoutDraft}
                    />
                    <Button onClick={commitDevTimeout} size="sm">
                      保存本机覆盖
                    </Button>
                    {devTimeoutError !== null && (
                      <p className="text-destructive text-xs">{devTimeoutError}</p>
                    )}
                  </PopoverContent>
                </Popover>
              </Hint>
            )}
            {(workflow.modelTags ?? []).map((tag) => (
              <span
                /* 边框走 `ring` 而不是 `border`：1px `border` 会把这枚胶囊的
                   盒子撑高 2px，与旁边没有边框的胶囊再不齐 —— 而 `ring` 是
                   box-shadow，不参与布局，视觉上仍是那圈浅描边。 */
                className="bg-subtle text-ink-faint ring-border text-3xs rounded-full px-2 py-0.5 ring-1 ring-inset"
                key={tag}
              >
                {tag}
              </span>
            ))}
            {/* 两列都为空时提前标注，而不是等用户点了「生成」才报错。
                正常导入不会落到这里：raw 与 api 地位同等，任一列有内容即可执行。 */}
            {!usable && (
              <span className="bg-destructive/12 text-destructive text-3xs rounded px-1.5 py-0.5">
                无可执行内容
              </span>
            )}
            {canResync && (
              <span
                className={[
                  "text-3xs rounded px-1.5 py-0.5",
                  missing
                    ? "bg-destructive/12 text-destructive"
                    : "bg-warning/12 text-warning-strong",
                ].join(" ")}
              >
                {missing ? "磁盘文件已丢失" : "磁盘文件有更新"}
              </span>
            )}
          </div>
        </div>

        {/* `ml-auto`：换行后独占第二行时仍靠右（父级 `justify-between` 在只剩一个
            子项的行上会把它推到左侧）。 */}
        <div
          className="ml-auto flex flex-wrap items-center justify-end gap-2"
          data-testid="detail-actions"
        >
          <ActionButton
            disabled={!usable}
            icon={<Plus className="size-3.5" />}
            label="导入画布"
            onClick={onUse}
            title={usable ? "把该工作流导入项目画布" : "当前工作流没有工作流(RAW)原件，无法生成"}
          />
          {/* 模型标签绑定：与导入画布同款描边样式，点开多选管理 */}
          <ModelTagPicker meta={meta} />
          <ActionButton
            /* 主操作唯一实心（#5058）：对一条工作流做得最多的动作是进编辑器，
             *  其余保持描边次级，删除另作危险隔离。 */
            icon={<Edit3 className="size-3.5" />}
            label="编辑"
            onClick={onEdit}
            title="在工作流编辑器中打开"
            variant="primary"
          />
          {showUpdateJson && (
            <ActionButton
              disabled={busyUpdateJson}
              icon={
                busyUpdateJson ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />
              }
              label={busyUpdateJson ? "更新中" : "更新"}
              onClick={onUpdateJson}
              title="从新 JSON 更新此工作流：保留可对应的 IO 连线，断开的会提示重新配置"
            />
          )}
          {canResync && (
            <ActionButton
              disabled={busyResync}
              icon={
                busyResync ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />
              }
              label={busyResync ? "同步中" : "同步"}
              onClick={onResync}
            />
          )}
          {/* 在线行一键转本地编辑副本（#5341）：复制语义 —— 在线行原地不动，
              落盘 ComfyUI 工作流目录新文件并建同名本地行；ComfyUI 里编辑后走
              「↻ 同步」→「推送到在线」回写稳定版。 */}
          {canExportLocal && (
            <ActionButton
              disabled={busyExport}
              icon={
                busyExport ? <Spinner className="size-3.5" /> : <Download className="size-3.5" />
              }
              label={busyExport ? "转本地中" : "转本地"}
              onClick={onExportForLocalEdit}
              title="转本地编辑副本：落盘到 ComfyUI 工作流目录并跟踪，在线稳定版原地不动"
            />
          )}
          {/* 磁盘工作流转官方 / 云端（#5394）：两种在线形态都解除磁盘跟踪，
              内容以库中当前版本为准；磁盘原文件落入「未载入的磁盘工作流」区。
              旧「转为在线」按钮移除——它只覆盖一种形态且语义含糊。 */}
          {canConvertOfficial && (
            <ActionButton
              disabled={busyConvertOfficial}
              icon={
                busyConvertOfficial ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Landmark className="size-3.5" />
                )
              }
              label={busyConvertOfficial ? "转换中" : "转为官方"}
              onClick={onConvertOfficial}
              title="转为官方工作流：随应用预装类（origin=official），不再跟踪磁盘文件"
            />
          )}
          {canConvertCloud && (
            <ActionButton
              disabled={busyConvertCloud}
              icon={
                busyConvertCloud ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <CloudUpload className="size-3.5" />
                )
              }
              label={busyConvertCloud ? "转换中" : "转为云端"}
              onClick={onConvertCloud}
              title="转为云端工作流：保存在用户数据库（origin=cloud），不再跟踪磁盘文件"
            />
          )}
          {/* 推送到同名在线稳定版（#5338）：复制语义 —— 本地行原地不动，在线侧
              find-or-create 并按 #4377 同步内容；没有同名在线行就建一条。 */}
          {canPublish && (
            <ActionButton
              icon={<GitCompare className="size-3.5" />}
              label="看差异"
              onClick={onShowDiff}
              title="推送前先看这次会改什么（节点增 / 删 / 改、widget 值与连线）"
            />
          )}
          {canPublish && (
            <ActionButton
              disabled={busyPublish}
              icon={
                busyPublish ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <UploadCloud className="size-3.5" />
                )
              }
              label={busyPublish ? "推送中" : "推送到在线"}
              onClick={onPublish}
              title="推送到同名在线稳定版：本地行原地不动，在线侧无则新建、有则按连线保持口径同步"
            />
          )}
          <ActionButton
            disabled={busyDownload}
            icon={<Download className="size-3.5" />}
            label={busyDownload ? "准备中" : "下载"}
            onClick={onDownload}
          />
          {/* 危险操作与中性操作之间加一道细分隔线（#5058）：删除不与日常
              动作混排，视线扫到行尾先遇到隔断再遇到红色，误触概率更低。 */}
          <span aria-hidden className="bg-border-subtle mx-1 h-5 w-px" />
          <ActionButton
            icon={<Trash2 className="size-3.5" />}
            label="删除"
            onClick={onDelete}
            variant="danger"
          />
        </div>
      </div>
    </div>
  );
}
