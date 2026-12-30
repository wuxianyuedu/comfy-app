"use client";

// 详情面板头部：标题 + 元信息 chip 行 + 类型/模型编辑器 + 操作按钮组。
// 纯展示；右上角按钮组同款式。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Switch } from "~/components/ui/switch";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { modeGroupLabel, modeLabel } from "../workflow-library-config";
import type { WorkflowRow } from "../workflow-library-config";
import type { DetailHeaderProps } from "./DetailHeaderParts";
import { fileNameOf, mtimeOf } from "./DetailHeaderParts";
import { DetailActions } from "./DetailActions";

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

const ModesChip = ({ workflow }: { workflow: WorkflowRow }) => {
  /* 多模式时点击顶部模式徽标展开全部模式的小提示（问题：模式重复罗列，
   * 收敛到顶部一处）。 */
  const [showAllModes, setShowAllModes] = useState(false);
  const modes = workflow.modes ?? [];
  return (
    <span className="relative">
      {/* 「全部模式」浮层走 ui/popover 基元：点击外部 / Escape
          收起由基元自带 —— 手写 absolute 浮层只能靠再点一次徽标收起，
          会一直悬在标题上方遮挡内容。Trigger 在内、Hint 在外。 */}
      <Popover onOpenChange={setShowAllModes} open={showAllModes && modes.length > 1}>
        <Hint
          accessibleName
          label={
            modes.length > 1
              ? "该工作流支持多种模式，点击查看全部"
              : modes[0] !== undefined && modes[0] !== ""
                ? `${modeLabel(modes[0])}（${modes[0]}）`
                : modeGroupLabel(workflow.taskType)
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
        <PopoverContent align="start" className="bg-panel w-auto min-w-35 gap-0.5 p-1.5 shadow-xl">
          {modes.map((code) => (
            <span
              className={`text-2xs rounded px-2 py-0.5 ${
                code === workflow.defaultMode
                  ? "bg-primary/15 text-primary-strong"
                  : "text-ink-faint"
              }`}
              key={code}
            >
              {modeGroupLabel(code)}
              {code === workflow.defaultMode ? "（默认）" : ""}
            </span>
          ))}
        </PopoverContent>
      </Popover>
    </span>
  );
};

type DevTimeoutConfig = {
  currentMs: number | null | undefined;
  patch: (ms: number) => Promise<void>;
};

const DevTimeoutChip = ({ devTimeout }: { devTimeout: DevTimeoutConfig }) => {
  const [devTimeoutOpen, setDevTimeoutOpen] = useState(false);
  const [devTimeoutDraft, setDevTimeoutDraft] = useState("");
  const [devTimeoutError, setDevTimeoutError] = useState<string | null>(null);

  const openDevTimeout = (open: boolean) => {
    setDevTimeoutOpen(open);
    if (open) {
      setDevTimeoutDraft(
        devTimeout.currentMs === null || devTimeout.currentMs === undefined
          ? ""
          : String(Math.round(devTimeout.currentMs / 60_000)),
      );
      setDevTimeoutError(null);
    }
  };

  const commitDevTimeout = async () => {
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
    <Hint
      accessibleName
      label="开发版可覆盖：写回本机库 paramMap.timeoutMs；正式版始终以仓库固件为准"
      wrap
    >
      <Popover onOpenChange={openDevTimeout} open={devTimeoutOpen}>
        <PopoverTrigger render={<Button className="text-3xs h-auto gap-0 p-0" variant="ghost" />}>
          <span
            className="bg-subtle text-ink-faint rounded px-2 py-0.5"
            data-testid="dev-timeout-chip"
          >
            超时{" "}
            {devTimeout.currentMs === null || devTimeout.currentMs === undefined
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
  );
};

const DetailTitleBlock = ({
  busyToggleEnabled,
  canResync,
  devTimeout,
  enabled,
  isTechnical,
  missing,
  onToggleEnabled,
  usable,
  workflow,
}: {
  busyToggleEnabled: boolean;
  canResync: boolean;
  devTimeout: DetailHeaderProps["devTimeout"];
  enabled: boolean;
  isTechnical: boolean;
  missing: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  usable: boolean;
  workflow: WorkflowRow;
}) => (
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
      <ModesChip workflow={workflow} />
      <SourceTag source={workflow.source} />
      {devTimeout && <DevTimeoutChip devTimeout={devTimeout} />}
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
      {/* 启用开关：关闭后本工作流不出现在任何「选用工作流」界面，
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
            missing ? "bg-destructive/12 text-destructive" : "bg-warning/12 text-warning-strong",
          ].join(" ")}
        >
          {missing ? "磁盘文件已丢失" : "磁盘文件有更新"}
        </span>
      )}
    </div>
    {/* 文件名 / 修改时间 / 标识：列表为保持单行不再显示这三项，
        点开工作流后在详情里如实给出，同名行据此区分是哪一份。 */}
    <WorkflowIdentityMeta workflow={workflow} />
  </div>
);

export const DetailHeader = (props: DetailHeaderProps) => (
  <div className="border-border-subtle border-b px-5 py-4">
    {/* 标题区与操作按钮组同排。面板被挤窄时**整组按钮换到第二行**：根容器是
        `overflow-hidden`，按钮组溢出右侧会直接消失（此前小屏看不到「删除」）。
        与编辑器顶栏同一套退化顺序：让位的是标题区（截断），换行的是按钮组，
        按钮本身绝不压扁。 */}
    <div
      className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2"
      data-testid="detail-header-row"
    >
      <DetailTitleBlock
        busyToggleEnabled={props.busyToggleEnabled}
        canResync={props.canResync}
        devTimeout={props.devTimeout}
        enabled={props.enabled}
        isTechnical={props.isTechnical}
        missing={props.missing}
        onToggleEnabled={props.onToggleEnabled}
        usable={props.usable}
        workflow={props.workflow}
      />
      <DetailActions {...props} />
    </div>
  </div>
);
