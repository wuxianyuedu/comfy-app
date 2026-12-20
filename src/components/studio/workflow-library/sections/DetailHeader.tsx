"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

// 详情面板头部：标题 + 元信息 chip 行 + 类型/模型编辑器 + 操作按钮组。
// 纯展示；右上角按钮组同款式。

import { useState } from "react";
import {
  Download,
  Edit3,
  FlaskConical,
  FolderOpen,
  Landmark,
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
import { Switch } from "~/components/ui/switch";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { formatLocalStamp } from "~/lib/time-format";
import { modeLabel } from "../workflow-library-config";
import type { WorkflowRow } from "../workflow-library-config";
import { ActionButton } from "./DetailControls";
import { ModelTagPicker } from "./MetaEditor";
import type { MetaEditorController } from "../hooks/use-workflow-library-detail";

/** 详情里的文件名：只取路径末段（完整路径走 Hint）。列表不再显示这三项（#5895），
 *  改为点开工作流后在详情里如实呈现。 */
function fileNameOf(sourcePath: string | null | undefined): string | null {
  if (typeof sourcePath !== "string" || sourcePath.trim() === "") {
    return null;
  }
  return sourcePath.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ?? null;
}

/** 详情里的修改时间：走展示时间格式化的唯一出口。 */
function mtimeOf(sec: number | null | undefined): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) {
    return null;
  }
  const date = new Date(sec * 1000);
  return Number.isNaN(date.getTime()) ? null : formatLocalStamp(date);
}

/** 详情里的文件名 / 修改时间 / 标识一行（#5895）。列表保持单行不显示这三项，
 *  点开工作流后在这一行给出 —— 同名工作流据此区分是哪一份磁盘文件。 */
export const WorkflowIdentityMeta = ({ workflow }: { workflow: WorkflowRow }) => {
  const fileName = fileNameOf(workflow.sourcePath);
  const modified = mtimeOf(workflow.diskMtimeSec ?? workflow.sourceMtimeSec);
  if (fileName === null && modified === null) {
    /* 在线行没有磁盘来源与 mtime，但仍有稳定 id —— 标识照给，不整行消失。 */
    return (
      <p className="text-ink-faint text-2xs mt-1.5 truncate font-mono">
        标识 {workflow.id.slice(0, 8)}
      </p>
    );
  }
  return (
    <p
      className="text-ink-faint text-2xs mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
      data-testid="workflow-identity-meta"
    >
      {fileName !== null && (
        <Hint label={`完整路径：${workflow.sourcePath ?? ""}`}>
          <span className="text-ink-muted min-w-0 truncate">
            文件 <span className="font-mono">{fileName}</span>
          </span>
        </Hint>
      )}
      {modified !== null && <span className="shrink-0 tabular-nums">修改于 {modified}</span>}
      <span className="shrink-0 font-mono">标识 {workflow.id.slice(0, 8)}</span>
    </p>
  );
};

type DetailHeaderProps = {
  /** 「存为官方版」进行中（本条工作流的转换请求在飞）。 */
  busyConvertOfficial: boolean;
  busyDownload: boolean;
  /** 「转本地」进行中（本条工作流的导出请求在飞，#5341）。 */
  busyExport: boolean;
  busyPublish: boolean;
  busyResync: boolean;
  /** 启用开关进行中（写库请求在飞，#5676）。 */
  busyToggleEnabled: boolean;
  /** 「从 JSON 更新」进行中（仅在线工作流有该入口）。 */
  busyUpdateJson: boolean;
  /** 仅磁盘工作流可存为官方版；在线 / 未载入占位行不渲染。 */
  canConvertOfficial: boolean;
  /** 在线行一键转本地编辑副本（#5341）：复制语义，仅在线行。 */
  canExportLocal: boolean;
  /** 存为在线稳定版（#5338 / #5664）：复制语义，同域仅本地行。 */
  canPublish: boolean;
  canResync: boolean;
  /** 开发版本机覆盖入口（#5386）：仅 dev 由详情 controller 提供；正式版缺省。
   *  `currentMs` 是本机库里的值（null = 没覆盖，实际用固件值）。 */
  devTimeout?: {
    currentMs: number | null;
    patch: (ms: number) => Promise<void>;
  };
  /** 工作流是否启用（#5676）：关闭后所有选用界面都拿不到它。 */
  enabled: boolean;
  isTechnical: boolean;
  /** 类型 / 模型编辑器（含多模式与模型标签），渲染在头部内。 */
  meta: MetaEditorController;
  missing: boolean;
  onConvertOfficial: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onEdit: () => void;
  /** 在线行一键转本地编辑副本（#5341）：复制语义，仅在线行。 */
  onExportForLocalEdit: () => void;
  /** 打开本机下载目录（#6221）：下载是我们发起的，用户看不到浏览器那条下载记录，
   *  所以「下到哪儿了」要给得出来、也要到得了。 */
  onOpenDownloadDir: () => void;
  onPublish: () => void;
  onResync: () => void;
  /** 「测试」：打开「测试模型」页并选中这条工作流（#6358）。 */
  onTest: () => void;
  /** 切换启用态（#5676）：禁用后本工作流在所有选用界面消失。 */
  onToggleEnabled: (enabled: boolean) => void;
  onUpdateJson: () => void;
  /** 仅云端 / 官方工作流显示「更新」入口（磁盘工作流走「同步」）。 */
  showUpdateJson: boolean;
  usable: boolean;
  workflow: WorkflowRow;
};

export const DetailHeader = ({
  workflow,
  usable,
  enabled,
  canConvertOfficial,
  canExportLocal,
  canPublish,
  canResync,
  showUpdateJson,
  missing,
  isTechnical,
  busyConvertOfficial,
  busyDownload,
  busyToggleEnabled,
  busyExport,
  busyPublish,
  busyResync,
  busyUpdateJson,
  devTimeout,
  meta,
  onEdit,
  onResync,
  onTest,
  onDownload,
  onOpenDownloadDir,
  onDelete,
  onExportForLocalEdit,
  onConvertOfficial,
  onPublish,
  onToggleEnabled,
  onUpdateJson,
}: DetailHeaderProps) => {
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
            {/* 启用开关（#5676）：关闭后本工作流不出现在任何「选用工作流」界面，
              也拒绝按 id 直接执行；工作流库管理页仍可见、可重新开启。 */}
            <Switch
              aria-label={`${enabled ? "停用" : "启用"}工作流 ${workflow.name}`}
              checked={enabled}
              disabled={busyToggleEnabled}
              onCheckedChange={(checked) => {
                onToggleEnabled(checked);
              }}
              size="sm"
            />
            {!enabled && (
              <span className="bg-warning/12 text-warning-strong text-3xs rounded px-1.5 py-0.5">
                已停用
              </span>
            )}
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
          {/* 文件名 / 修改时间 / 标识（#5895）：列表为保持单行不再显示这三项，
              点开工作流后在详情里如实给出，同名行据此区分是哪一份。 */}
          <WorkflowIdentityMeta workflow={workflow} />
        </div>

        {/* `ml-auto`：换行后独占第二行时仍靠右（父级 `justify-between` 在只剩一个
            子项的行上会把它推到左侧）。 */}
        <div
          className="ml-auto flex flex-wrap items-center justify-end gap-2"
          data-testid="detail-actions"
        >
          {/* 模型标签绑定：与其余按钮同款描边样式，点开多选管理 */}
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
          {/* 「测试」（#6358）：把这条工作流送到「测试模型」页并预选它。跳不过去
              时**说明原因**由落位侧给（模型标签 / 工坊封装 / 候选三条判据），按钮
              本身不置灰 —— 置灰等于「什么都不说」，而诉求要的正是那句说明。 */}
          <ActionButton
            icon={<FlaskConical className="size-3.5" />}
            label="测试"
            onClick={onTest}
            title="到「测试模型」页试跑这条工作流（预选它；跳不过去会说明原因）"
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
          {/* 磁盘工作流存为官方 / 在线快照（#5394 / #5634 / #5664）：两条都是
              **复制语义** —— 本地行原地不动、继续跟踪磁盘文件，官方 / 在线只是
              同名快照；两颗按钮紧挨着，命名同形便于对照。仅开发版可见（controller
              用 NODE_ENV 内联收口，正式包两颗都不渲染）。旧「转为在线」按钮已移除。 */}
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
              label={busyConvertOfficial ? "存为中" : "存为官方版"}
              onClick={onConvertOfficial}
              title="存为官方版：同名 official 行 find-or-create；本地磁盘行原样保留，官方行只是内置版快照"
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
              label={busyPublish ? "存为中" : "存为在线版"}
              onClick={onPublish}
              title="存为在线版：同名 cloud 行 find-or-create；本地磁盘行原样保留，在线行只是稳定版快照"
            />
          )}
          <ActionButton
            disabled={busyDownload}
            icon={<Download className="size-3.5" />}
            label={busyDownload ? "准备中" : "下载"}
            onClick={onDownload}
            title="下载这条工作流的 JSON 原件到本机下载目录"
          />
          {/* 「下载」与「打开下载目录」是一对（#6221）：桌面壳里的下载发起自应用
              内部，用户既看不到浏览器的下载条，也没有「文件在哪」的入口 —— 只说一句
              「已下载」等于把找文件的活儿丢回给用户。按钮摆在下载旁边，
              与那句提示里的落点互相指认。 */}
          <ActionButton
            icon={<FolderOpen className="size-3.5" />}
            label="下载目录"
            onClick={onOpenDownloadDir}
            title="在文件管理器里打开本机下载目录（下载的工作流 JSON 落在这里）"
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
};
