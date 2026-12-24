"use client";

/** 模型标签库弹窗的展示子组件：标签行、新增栏与分组头。 */
import { textHandler } from "~/lib/form-props";
import { getWorkflowType } from "~/lib/workflow/workflow-types";
import { Badge } from "~/components/ui/badge";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";

import type { TagItem } from "../hooks/use-model-tags.ts";

/** 一行标签：内置 / 用户编辑两态共用骨架，差别只在「名称能不能编辑」与「有没有删除入口」。 */
export const ModelTagRow = ({
  builtinEditable,
  editingDraft,
  editingId,
  onBeginEdit,
  onCancelEdit,
  onCommitEdit,
  onDelete,
  onDraftChange,
  rowError,
  tag,
}: {
  builtinEditable: boolean;
  editingDraft: string;
  editingId: string | null;
  onBeginEdit: (id: string, currentName: string) => void;
  onCancelEdit: () => void;
  onCommitEdit: (id: string, oldName: string) => void;
  onDelete: (name: string, count: number) => void;
  onDraftChange: (value: string) => void;
  rowError: string | null | undefined;
  tag: TagItem;
}) => {
  const editable = !tag.builtIn || builtinEditable;
  const isEditing = editable && editingId === tag.id;
  return (
    <div className="border-border-strong bg-subtle rounded-lg border" key={tag.id}>
      {rowError !== null && rowError !== "" && (
        <div className="border-danger/30 text-danger-strong text-2xs border-b px-3 py-1">
          {rowError}
        </div>
      )}
      {/* 行可换行：名称+铅笔编成一组（min-w-0 + truncate），铅笔始终紧贴名称，
       *  模式再多也只把名称压到省略号、不会挤没；胶囊组去掉 shrink-0 并允许换行，
       *  放不下时落到本卡片第二行，而不是吃掉整行把名称顶出视野。 */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2">
        {tag.builtIn && !editable ? (
          <div className="flex min-w-0 items-center gap-1.5">
            {/* 只读内置行的名称也会 truncate（最长 64 字塞不进 max-w-md）——补与可编辑行
                同款的 Hint 看全出口，别再截断后无处读全名。 */}
            <Hint label={tag.name}>
              <span className="text-ink-bright truncate px-0.5 text-sm">{tag.name}</span>
            </Hint>
            <Badge size="xs" tone="primary">
              内置
            </Badge>
          </div>
        ) : isEditing ? (
          <div className="flex min-w-40 flex-1 items-center gap-1.5">
            <input
              autoFocus
              maxLength={64}
              onChange={(event) => {
                onDraftChange(event.target.value);
              }}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
              value={editingDraft}
              {...enterCommit({
                onCommit: () => {
                  onCommitEdit(tag.id, tag.name);
                },
                onCancel: onCancelEdit,
              })}
              className="bg-canvas-deep text-ink-bright border-primary/50 focus:border-primary min-w-40 flex-1 rounded-md border px-2 py-0.5 text-sm outline-none"
              // 注意：刻意不设 onBlur → 提交。若用户以别的方式退出编辑（点外部、关闭对话框），
              // 本地状态会前进但不会发送重命名。保存必须走 Enter（唯一有意的保存路径），
              // 否则两次提交会竞速（例如 Enter + blur 都触发，
              // 第二个看到一个已重命名的标签而报 404）。
              onBlur={() => {
                onCancelEdit();
              }}
            />
            {tag.builtIn && (
              <Badge size="xs" tone="primary">
                内置
              </Badge>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1">
            <Hint label={`双击（或 Enter / F2）重命名「${tag.name}」`}>
              <span
                onDoubleClick={() => {
                  onBeginEdit(tag.id, tag.name);
                }}
                role="button"
                tabIndex={0}
                {...simpleKeyHandler(["Enter", "F2"], () => {
                  onBeginEdit(tag.id, tag.name);
                })}
                className="text-ink-bright hover:bg-subtle hover:text-ink-bright focus-visible:ring-primary/40 cursor-text truncate rounded-sm px-0.5 text-sm select-none focus-visible:ring-2 focus-visible:outline-none"
              >
                {tag.name}
              </span>
            </Hint>
            {tag.builtIn && (
              <Badge size="xs" tone="primary">
                内置
              </Badge>
            )}
            {/* 可见的重命名入口：此前只有双击 / F2 这种隐藏手势，
             *  静态界面看不出模型名可编辑。铅笔按钮是显式 affordance，
             *  与双击 / Enter / F2 同一动作，编辑态下禁用防止重复进入。 */}
            <Hint label={`重命名「${tag.name}」`}>
              <Button
                aria-label={`重命名 ${tag.name}`}
                className="text-ink-soft hover:bg-subtle hover:text-ink-bright shrink-0 rounded-md border border-transparent"
                disabled={isEditing}
                onClick={() => {
                  onBeginEdit(tag.id, tag.name);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <Icon className="size-4" data-icon="inline-start" name="pen" />
              </Button>
            </Hint>
          </div>
        )}
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1">
          {/* 按模式计数：不再显示「几个工作流」——同一 (标签 × 模式) 只归一条工作流，
              模式数才是适配容量。每个模式一枚胶囊，悬停显示占用它的工作流名与本地/在线。 */}
          {tag.modeBindings.length === 0 ? (
            <span className="text-ink-muted text-2xs">未绑定</span>
          ) : (
            <>
              <span className="bg-surface-2 text-ink-soft text-2xs rounded-full px-2 py-0.5 tabular-nums">
                {tag.modeBindings.length} 个模式
              </span>
              {tag.modeBindings.map((binding) => (
                <Hint
                  key={binding.mode}
                  label={`「${binding.workflowName}」· ${binding.local ? "本地工作流" : "在线工作流"}`}
                  wrap
                >
                  <span className="bg-surface-2 text-ink-soft hover:text-ink-bright text-2xs cursor-default rounded-full px-2 py-0.5">
                    {getWorkflowType(binding.mode)?.label ?? binding.mode}
                  </span>
                </Hint>
              ))}
            </>
          )}
          {editable && (
            <Hint
              label={
                tag.count > 0
                  ? `删除「${tag.name}」，会一并解除 ${tag.count} 个工作流的绑定`
                  : `删除「${tag.name}」`
              }
              wrap
            >
              <Button
                aria-label={`删除 ${tag.name}`}
                className="text-ink-soft hover:bg-danger/15 hover:text-danger-strong hover:border-danger/40 rounded-md border border-transparent"
                disabled={isEditing}
                onClick={() => {
                  onDelete(tag.name, tag.count);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <Icon className="size-4" data-icon="inline-start" name="trash" />
              </Button>
            </Hint>
          )}
        </div>
      </div>
    </div>
  );
};

/** 新增标签输入栏；开发检出额外给「增加内置」入口。 */
export const ModelTagAddBar = ({
  builtinEditable,
  busy,
  draft,
  onAdd,
  onAddBuiltin,
  onDraftChange,
}: {
  builtinEditable: boolean;
  busy: boolean;
  draft: string;
  onAdd: () => void;
  onAddBuiltin: () => void;
  onDraftChange: (value: string) => void;
}) => (
  <div className="mb-4 flex gap-2">
    <input
      onChange={textHandler(onDraftChange)}
      value={draft}
      {...enterCommit({
        onCommit: onAdd,
      })}
      className="border-border-strong bg-canvas-deep text-ink-bright placeholder:text-ink-muted min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none focus:border-fuchsia-500/50"
      placeholder="新增模型名，如 z-image / wan2.2"
    />
    <Button
      className="h-auto rounded-lg px-3 py-2"
      disabled={busy || !draft.trim()}
      onClick={onAdd}
      size="sm"
      variant="primary-solid"
    >
      {busy ? "…" : "添加"}
    </Button>
    {builtinEditable && (
      <Hint
        label="开发版：把当前名称写入代码库的内置注册表，随应用发布（用户不可改名 / 删除）"
        wrap
      >
        <Button
          className="h-auto shrink-0 rounded-lg px-3 py-2"
          disabled={busy || !draft.trim()}
          onClick={onAddBuiltin}
          size="sm"
          variant="outline"
        >
          增加内置
        </Button>
      </Hint>
    )}
  </div>
);

/** 分组头：分组名 + 条数 + 可选说明。 */
export const ModelTagGroupHeader = ({
  className,
  count,
  hint,
  label,
}: {
  className: string;
  count: number;
  hint?: string;
  label: string;
}) => (
  <div className={`text-ink-faint text-2xs flex items-center gap-1.5 px-0.5 ${className}`}>
    {label}
    <span className="bg-surface-2 text-ink-muted rounded-full px-1.5 py-px font-mono">{count}</span>
    {hint !== undefined && <span className="opacity-75">{hint}</span>}
  </div>
);
