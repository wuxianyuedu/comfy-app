"use client";

import { useCallback, useState } from "react";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";

import { useModelTags, type TagItem } from "../hooks/use-model-tags";
import { ModelTagAddBar, ModelTagGroupHeader, ModelTagRow } from "./ModelTagManagerParts";

/* 标签图标的**类型装饰色**——fuchsia 是"标签/tag"这套 UI 的既有身份色,
 * 不是状态、也不与 primary(品牌)/warning(待办) 等语义对应。没有 tag-*
 * 语义 token → §3.6.1 例外块。 */
// p71-allow:start 标签图标 fuchsia——"tag 类别"的既有装饰身份色、非状态、无匹配 token
const TAG_ICON_COLOR = "text-fuchsia-700 dark:text-fuchsia-300";
// p71-allow:end

type ModelTagManagerProps = {
  /** 开发检出才显示「增加内置模型」入口。 */
  builtinEditable?: boolean | undefined;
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

  const renderTagRow = (tag: TagItem) => (
    <ModelTagRow
      builtinEditable={c.builtinEditable}
      editingDraft={editingDraft}
      editingId={editingId}
      key={tag.id}
      onBeginEdit={beginEdit}
      onCancelEdit={cancelEdit}
      onCommitEdit={commitEdit}
      onDelete={(name, count) => {
        void c.deleteTag(name, count);
      }}
      onDraftChange={setEditingDraft}
      rowError={c.errors.get(tag.name)}
      tag={tag}
    />
  );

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

          {/* 模型标签库的数据存放位置：与工作流库列表同款徽标。 */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <DataLocationBadge id="model-tag-library" />
          </div>

          <ModelTagAddBar
            builtinEditable={c.builtinEditable}
            busy={c.busy}
            draft={c.draft}
            onAdd={() => {
              void c.addTag();
            }}
            onAddBuiltin={() => {
              void c.addBuiltinTag();
            }}
            onDraftChange={c.setDraft}
          />

          {/* 无条目归属的那档（新增失败 / 列表刷新失败）—— 挂在新增框下方。 */}
          {c.errors.get(null) !== null && c.errors.get(null) !== "" && (
            <div className="text-danger-strong mb-3 text-xs">{c.errors.get(null)}</div>
          )}

          <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
            {c.tags.length === 0 && (
              /* 空态三句话：是什么 / 建了能干什么 / 下一步。 */
              <div className="text-ink-muted flex flex-col items-center gap-1 py-6 text-center text-sm">
                <p>还没有模型标签。</p>
                <p className="text-ink-fainter text-2xs leading-relaxed">
                  在这里新增后，就能在工作流卡片的「＋ 标签」里绑定、并按模型筛选。
                </p>
                <p className="text-ink-fainter text-2xs">在上方输入名称即可创建。</p>
              </div>
            )}
            {builtInTags.length > 0 && (
              <ModelTagGroupHeader
                className="pt-0.5"
                count={builtInTags.length}
                hint={
                  c.builtinEditable
                    ? "随应用发布，开发检出可改名 / 删除"
                    : "随应用发布，不可改名 / 删除"
                }
                label="应用内置"
              />
            )}
            {builtInTags.map(renderTagRow)}
            {userTags.length > 0 && (
              <ModelTagGroupHeader className="pt-1" count={userTags.length} label="用户编辑" />
            )}
            {userTags.map(renderTagRow)}
          </div>
        </div>
        {/* 删除确认走非阻塞弹窗：原生 window.confirm() 在内嵌浏览器里未被处置会以 0 CPU
            卡死同源渲染进程。 */}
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
