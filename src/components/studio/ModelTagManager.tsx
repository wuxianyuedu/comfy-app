"use client";

import { useCallback, useState } from "react";
import { textHandler } from "~/lib/form-props";
import { getWorkflowType } from "~/lib/workflow/workflow-types";
import { Badge } from "~/components/ui/badge";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";

import { useModelTags, type TagItem } from "./hooks/use-model-tags";

/* 标签图标的**类型装饰色**——fuchsia 是"标签/tag"这套 UI 的既有身份色,
 * 不是状态、也不与 primary(品牌)/warning(待办) 等语义对应。没有 tag-*
 * 语义 token → §3.6.1 例外块。 */
// p71-allow:start 标签图标 fuchsia——"tag 类别"的既有装饰身份色、非状态、无匹配 token
const TAG_ICON_COLOR = "text-fuchsia-700 dark:text-fuchsia-300";
// p71-allow:end

type ModelTagManagerProps = {
  /** 开发检出才显示「增加内置模型」入口（#5695）。 */
  builtinEditable?: boolean;
  /** 初始标签（来自父级缓存的标签库列表）。 */
  initialTags: Array<TagItem>;
  /** 任何创建 / 删除之后调用，好让父级刷新列表。 */
  onChanged: () => void;
  /** 用户关闭对话框时调用。 */
  onClose: () => void;
};

/** 管理用户级工作流模型标签库的弹窗。标签分两类：**应用内置**（随代码库发布，
 *  不可改名 / 删除）与**用户编辑**（本机可增删改）。两者都能在每张工作流卡片的
 *  「＋ 标签」菜单与库的模型筛选里使用。
 *  视图层（规范 17 §17.2 第③层）：列表合并与写动作在 `hooks/use-model-tags.ts`，本文件只渲染。 */
export const ModelTagManager = ({
  builtinEditable,
  initialTags,
  onChanged,
  onClose,
}: ModelTagManagerProps) => {
  const c = useModelTags({ builtinEditable, initialTags, onChanged });
  const builtInTags = c.tags.filter((tag) => tag.builtIn);
  const userTags = c.tags.filter((tag) => !tag.builtIn);

  /* 内联重命名态是纯视觉状态（哪一行在编辑），留在视图层 */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const beginEdit = useCallback((id: string, currentName: string) => {
    setEditingId(id);
    setEditingDraft(currentName);
  }, []);
  const cancelEdit = useCallback(() => {
    setEditingId(null);
    setEditingDraft("");
  }, []);
  const commitEdit = useCallback(
    (_id: string, oldName: string) => {
      void c.renameTag(oldName, editingDraft).then((ok) => {
        if (ok) {
          cancelEdit();
        }
      });
    },
    [c, editingDraft, cancelEdit],
  );

  /* 一行标签的渲染：内置 / 用户编辑两态共用骨架，差别只在
   * 「名称能不能编辑」与「有没有删除入口」。内置标签随代码库发布，
   * 正式包只读；开发检出可维护注册表（#5848），故与用户标签同入口。 */
  const renderTagRow = (tag: TagItem) => {
    const editable = !tag.builtIn || c.builtinEditable;
    const isEditing = editable && editingId === tag.id;
    /* 错误挂在**这一条**上（规范 16 §16.2.4.33）：删 / 改名失败时
     * 只有这一行标红，用户不必回忆上一条消息说的是哪一行。 */
    const rowError = c.errors.get(tag.name);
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
                  同款的 Hint 看全出口（#5986 P2，§3.16.2 第 7 条），别再截断后无处读全名。 */}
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
                  setEditingDraft(event.target.value);
                }}
                onFocus={(event) => {
                  event.currentTarget.select();
                }}
                value={editingDraft}
                {...enterCommit({
                  onCommit: () => {
                    commitEdit(tag.id, tag.name);
                  },
                  onCancel: cancelEdit,
                })}
                className="bg-canvas-deep text-ink-bright border-primary/50 focus:border-primary min-w-40 flex-1 rounded-md border px-2 py-0.5 text-sm outline-none"
                // 注意：刻意不设 onBlur → 提交。若用户以别的方式退出编辑（点外部、关闭对话框），
                // 本地状态会前进但不会发送重命名。保存必须走 Enter（唯一有意的保存路径），
                // 否则两次提交会竞速（例如 Enter + blur 都触发，
                // 第二个看到一个已重命名的标签而报 404）。
                onBlur={() => {
                  cancelEdit();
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
                    beginEdit(tag.id, tag.name);
                  }}
                  role="button"
                  tabIndex={0}
                  {...simpleKeyHandler(["Enter", "F2"], () => {
                    beginEdit(tag.id, tag.name);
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
              {/* 可见的重命名入口（#4986）：此前只有双击 / F2 这种隐藏手势，
               *  静态界面看不出模型名可编辑。铅笔按钮是显式 affordance，
               *  与双击 / Enter / F2 同一动作，编辑态下禁用防止重复进入。 */}
              <Hint label={`重命名「${tag.name}」`}>
                <Button
                  aria-label={`重命名 ${tag.name}`}
                  className="text-ink-soft hover:bg-subtle hover:text-ink-bright shrink-0 rounded-md border border-transparent"
                  disabled={isEditing}
                  onClick={() => {
                    beginEdit(tag.id, tag.name);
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
            {/* 按模式计数（ISSUE #4102）：不再显示「几个工作流」——
                同一 (标签 × 模式) 只归一条工作流，模式数才是适配容量。
                每个模式一枚胶囊，悬停显示占用它的工作流名与本地/在线。 */}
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
                    void c.deleteTag(tag.name, tag.count);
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

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label="管理模型标签"
        className="bg-transparent p-0 ring-0"
        popupClassName="max-w-md"
        showCloseButton={false}
      >
        <div className="border-border-strong bg-panel w-full max-w-md rounded-2xl border p-5 shadow-2xl shadow-black/20 dark:shadow-black/50">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-ink-bright flex items-center gap-2 text-base font-semibold">
              <Icon className={`size-4 ${TAG_ICON_COLOR}`} name="tag" />
              模型标签库
            </h3>
            <Button
              aria-label="关闭"
              className="text-ink-soft hover:bg-subtle hover:text-ink-bright rounded-lg"
              onClick={onClose}
              size="icon-sm"
              variant="ghost"
            >
              <Icon className="size-4" data-icon="inline-start" name="x" />
            </Button>
          </div>

          <p className="text-ink-soft mb-3 text-xs leading-relaxed">
            <strong className="text-ink-bright">应用内置</strong>标签随应用发布，正式包不可改名 /
            删除；开发检出可维护注册表（改名迁绑定、删除解绑）。
            <strong className="text-ink-bright">用户编辑</strong>标签只在本机库可增删改。
            两类都能在工作流卡片上「＋ 标签」绑定，并在上方按模型筛选。
          </p>

          {/* 模型标签库的数据存放位置（ISSUE #3759）：与工作流库列表同款徽标。 */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <DataLocationBadge id="model-tag-library" />
          </div>

          <div className="mb-4 flex gap-2">
            <input
              onChange={textHandler(c.setDraft)}
              value={c.draft}
              {...enterCommit({
                onCommit: () => {
                  void c.addTag();
                },
              })}
              className="border-border-strong bg-canvas-deep text-ink-bright placeholder:text-ink-muted min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none focus:border-fuchsia-500/50"
              placeholder="新增模型名，如 z-image / wan2.2"
            />
            <Button
              className="h-auto rounded-lg px-3 py-2"
              disabled={c.busy || !c.draft.trim()}
              onClick={() => {
                void c.addTag();
              }}
              size="sm"
              variant="primary-solid"
            >
              {c.busy ? "…" : "添加"}
            </Button>
            {c.builtinEditable && (
              <Hint
                label="开发版：把当前名称写入代码库的内置注册表，随应用发布（用户不可改名 / 删除）"
                wrap
              >
                <Button
                  className="h-auto shrink-0 rounded-lg px-3 py-2"
                  disabled={c.busy || !c.draft.trim()}
                  onClick={() => {
                    void c.addBuiltinTag();
                  }}
                  size="sm"
                  variant="outline"
                >
                  增加内置
                </Button>
              </Hint>
            )}
          </div>

          {/* 无条目归属的那档（新增失败 / 列表刷新失败）—— 挂在新增框下方。 */}
          {c.errors.get(null) !== null && c.errors.get(null) !== "" && (
            <div className="text-danger-strong mb-3 text-xs">{c.errors.get(null)}</div>
          )}

          <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
            {c.tags.length === 0 && (
              /* 空态三句话（#5986 P3，§3.16.2 第 8 条）：是什么 / 建了能干什么 / 下一步。 */
              <div className="text-ink-muted flex flex-col items-center gap-1 py-6 text-center text-sm">
                <p>还没有模型标签。</p>
                <p className="text-ink-fainter text-2xs leading-relaxed">
                  在这里新增后，就能在工作流卡片的「＋ 标签」里绑定、并按模型筛选。
                </p>
                <p className="text-ink-fainter text-2xs">在上方输入名称即可创建。</p>
              </div>
            )}
            {builtInTags.length > 0 && (
              <div className="text-ink-faint text-2xs flex items-center gap-1.5 px-0.5 pt-0.5">
                应用内置
                <span className="bg-surface-2 text-ink-muted rounded-full px-1.5 py-px font-mono">
                  {builtInTags.length}
                </span>
                <span className="opacity-75">
                  {c.builtinEditable
                    ? "随应用发布，开发检出可改名 / 删除"
                    : "随应用发布，不可改名 / 删除"}
                </span>
              </div>
            )}
            {builtInTags.map(renderTagRow)}
            {userTags.length > 0 && (
              <div className="text-ink-faint text-2xs flex items-center gap-1.5 px-0.5 pt-1">
                用户编辑
                <span className="bg-surface-2 text-ink-muted rounded-full px-1.5 py-px font-mono">
                  {userTags.length}
                </span>
              </div>
            )}
            {userTags.map(renderTagRow)}
          </div>
        </div>
        {/* 删除确认走非阻塞弹窗（ISSUE #3771）：原生 window.confirm() 在内嵌
            浏览器里未被处置会以 0 CPU 卡死同源渲染进程。 */}
        <ConfirmDialog
          confirmLabel="删除"
          danger
          description={
            c.pendingDelete
              ? `该标签「${c.pendingDelete.name}」已绑定 ${c.pendingDelete.count} 个工作流。\n删除后这些工作流将一并解除绑定，且不可撤销。`
              : undefined
          }
          onClose={c.cancelDeleteTag}
          onConfirm={c.confirmDeleteTag}
          open={c.pendingDelete !== null}
          title={c.pendingDelete === null ? "删除标签" : `删除标签「${c.pendingDelete.name}」`}
        />
      </DialogContent>
    </Dialog>
  );
};
