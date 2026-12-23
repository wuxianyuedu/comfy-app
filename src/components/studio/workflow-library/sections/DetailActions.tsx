"use client";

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
import type { ComponentProps, ReactNode } from "react";
import type { OmitOwnProps } from "~/lib/dom-props";
import { Spinner } from "~/components/ui/spinner";
import { ActionButton } from "./DetailControls";
import { ModelTagPicker } from "./MetaEditor";
import type { DetailHeaderProps } from "./DetailHeaderParts";

type DetailActionsProps = Pick<
  DetailHeaderProps,
  | "busyConvertOfficial"
  | "busyDownload"
  | "busyExport"
  | "busyPublish"
  | "busyResync"
  | "busyUpdateJson"
  | "canConvertOfficial"
  | "canExportLocal"
  | "canPublish"
  | "canResync"
  | "meta"
  | "onConvertOfficial"
  | "onDelete"
  | "onDownload"
  | "onEdit"
  | "onExportForLocalEdit"
  | "onOpenDownloadDir"
  | "onPublish"
  | "onResync"
  | "onTest"
  | "onUpdateJson"
  | "showUpdateJson"
>;

type BusyActionButtonProps = OmitOwnProps<
  ComponentProps<typeof ActionButton>,
  "disabled" | "icon" | "label"
> & {
  busy: boolean;
  busyIcon: ReactNode;
  busyLabel: string;
  icon: ReactNode;
  idleLabel: string;
};

const BusyActionButton = ({
  busy,
  busyIcon,
  busyLabel,
  icon,
  idleLabel,
  ...rest
}: BusyActionButtonProps) => (
  <ActionButton
    {...rest}
    disabled={busy}
    icon={busy ? busyIcon : icon}
    label={busy ? busyLabel : idleLabel}
  />
);

export const DetailActions = ({
  meta,
  onEdit,
  onTest,
  showUpdateJson,
  busyUpdateJson,
  onUpdateJson,
  canResync,
  busyResync,
  onResync,
  canExportLocal,
  busyExport,
  onExportForLocalEdit,
  canConvertOfficial,
  busyConvertOfficial,
  onConvertOfficial,
  canPublish,
  busyPublish,
  onPublish,
  busyDownload,
  onDownload,
  onOpenDownloadDir,
  onDelete,
}: DetailActionsProps) => (
  /* `ml-auto`：换行后独占第二行时仍靠右（父级 `justify-between` 在只剩一个
      子项的行上会把它推到左侧）。 */
  <div
    className="ml-auto flex flex-wrap items-center justify-end gap-2"
    data-testid="detail-actions"
  >
    {/* 模型标签绑定：与其余按钮同款描边样式，点开多选管理 */}
    <ModelTagPicker meta={meta} />
    <ActionButton
      /* 主操作唯一实心：对一条工作流做得最多的动作是进编辑器，
       *  其余保持描边次级，删除另作危险隔离。 */
      icon={<Edit3 className="size-3.5" />}
      label="编辑"
      onClick={onEdit}
      title="在工作流编辑器中打开"
      variant="primary"
    />
    {/* 「测试」：把这条工作流送到「测试模型」页并预选它。跳不过去
        时**说明原因**由落位侧给（模型标签 / 工坊封装 / 候选三条判据），按钮
        本身不置灰 —— 置灰等于「什么都不说」，而诉求要的正是那句说明。 */}
    <ActionButton
      icon={<FlaskConical className="size-3.5" />}
      label="测试"
      onClick={onTest}
      title="到「测试模型」页试跑这条工作流（预选它；跳不过去会说明原因）"
    />
    {showUpdateJson ? (
      <BusyActionButton
        busy={busyUpdateJson}
        busyIcon={<Spinner className="size-3.5" />}
        busyLabel="更新中"
        icon={<Upload className="size-3.5" />}
        idleLabel="更新"
        onClick={onUpdateJson}
        title="从新 JSON 更新此工作流：保留可对应的 IO 连线，断开的会提示重新配置"
      />
    ) : null}
    {canResync ? (
      <BusyActionButton
        busy={busyResync}
        busyIcon={<Spinner className="size-3.5" />}
        busyLabel="同步中"
        icon={<RefreshCw className="size-3.5" />}
        idleLabel="同步"
        onClick={onResync}
      />
    ) : null}
    {/* 在线行一键转本地编辑副本：复制语义 —— 在线行原地不动，
        落盘 ComfyUI 工作流目录新文件并建同名本地行；ComfyUI 里编辑后走
        「↻ 同步」→「推送到在线」回写稳定版。 */}
    {canExportLocal ? (
      <BusyActionButton
        busy={busyExport}
        busyIcon={<Spinner className="size-3.5" />}
        busyLabel="转本地中"
        icon={<Download className="size-3.5" />}
        idleLabel="转本地"
        onClick={onExportForLocalEdit}
        title="转本地编辑副本：落盘到 ComfyUI 工作流目录并跟踪，在线稳定版原地不动"
      />
    ) : null}
    {/* 磁盘工作流存为官方 / 在线快照（/ / ）：两条都是
        **复制语义** —— 本地行原地不动、继续跟踪磁盘文件，官方 / 在线只是
        同名快照；两颗按钮紧挨着，命名同形便于对照。仅开发版可见（controller
        用 NODE_ENV 内联收口，正式包两颗都不渲染）。旧「转为在线」按钮已移除。 */}
    {canConvertOfficial ? (
      <BusyActionButton
        busy={busyConvertOfficial}
        busyIcon={<Spinner className="size-3.5" />}
        busyLabel="存为中"
        icon={<Landmark className="size-3.5" />}
        idleLabel="存为官方版"
        onClick={onConvertOfficial}
        title="存为官方版：同名 official 行 find-or-create；本地磁盘行原样保留，官方行只是内置版快照"
      />
    ) : null}
    {canPublish ? (
      <BusyActionButton
        busy={busyPublish}
        busyIcon={<Spinner className="size-3.5" />}
        busyLabel="存为中"
        icon={<UploadCloud className="size-3.5" />}
        idleLabel="存为在线版"
        onClick={onPublish}
        title="存为在线版：同名 cloud 行 find-or-create；本地磁盘行原样保留，在线行只是稳定版快照"
      />
    ) : null}
    <BusyActionButton
      busy={busyDownload}
      busyIcon={<Spinner className="size-3.5" />}
      busyLabel="准备中"
      icon={<Download className="size-3.5" />}
      idleLabel="下载"
      onClick={onDownload}
      title="下载这条工作流的 JSON 原件到本机下载目录"
    />
    {/* 「下载」与「打开下载目录」是一对：桌面壳里的下载发起自应用
        内部，用户既看不到浏览器的下载条，也没有「文件在哪」的入口 —— 只说一句
        「已下载」等于把找文件的活儿丢回给用户。按钮摆在下载旁边，
        与那句提示里的落点互相指认。 */}
    <ActionButton
      icon={<FolderOpen className="size-3.5" />}
      label="下载目录"
      onClick={onOpenDownloadDir}
      title="在文件管理器里打开本机下载目录（下载的工作流 JSON 落在这里）"
    />
    {/* 危险操作与中性操作之间加一道细分隔线：删除不与日常
        动作混排，视线扫到行尾先遇到隔断再遇到红色，误触概率更低。 */}
    <span aria-hidden className="bg-border-subtle mx-1 h-5 w-px" />
    <ActionButton
      icon={<Trash2 className="size-3.5" />}
      label="删除"
      onClick={onDelete}
      variant="danger"
    />
  </div>
);
