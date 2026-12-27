"use client";

// ── 模型标签库：逻辑层（规范 17 §17.2 第②层）
// 承载标签列表的 props 合并、新增/删除/重命名与错误提示；视图只消费本 hook，不出现 vanillaApi。
// props 合并规则（原组件隐式契约）：`initialTags` 是缓存快照，可能比本地列表旧 ——
// 只在能带来「本地没有的新标签」时并入，绝不拿旧快照覆盖本地（否则新建标签会闪一下就消失）。

import { useCallback, useState } from "react";

import { useItemErrors, type ItemErrors } from "~/components/ui/use-item-errors";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { runAsyncAction } from "~/lib/async/async-action";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";
import { vanillaApi } from "~/trpc/vanilla";

/** 快照去重 key 的分隔符：标签名不含 \u0000，用它拼不会撞车。 */
const SNAPSHOT_KEY_SEP = "\u0000";

function renameTagInList(tags: Array<TagItem>, oldName: string, newName: string): Array<TagItem> {
  return tags.map((tag) => (tag.name === oldName ? { ...tag, name: newName } : tag));
}

/** 标签库一行：`workflowModel.list` 的 tag 形状（含模式占用明细，ISSUE #4102）。 */
export type TagItem = ModelTagSummary;

export type ModelTagsController = {
  /** 开发版专用：把草稿名写进入库的内置注册表（#5695）。 */
  addBuiltinTag: () => Promise<void>;
  addTag: () => Promise<void>;
  /** 当前检出能不能写内置注册表（判断与写入侧同一条 isDevCheckout）。 */
  builtinEditable: boolean;
  busy: boolean;
  /** 取消待确认的删除（ConfirmDialog 的关闭侧，ISSUE #3771）。 */
  cancelDeleteTag: () => void;
  /** 确认删除待确认目标（ConfirmDialog 的确认侧，ISSUE #3771）。 */
  confirmDeleteTag: () => Promise<void>;
  /** 删除：count>0 时先挂待确认态（非阻塞弹窗，删掉会一并解除工作流绑定）。 */
  deleteTag: (name: string, count: number) => Promise<void>;
  /** 新增框草稿。 */
  draft: string;
  /**
   * 按条目挂的错误（规范 16 §16.2.4.33）。此前是 `useState<string | null>`（最近一次操作
   * 的草稿）：新增失败后去删另一条，错误条被覆盖而上一条不再标红。现在错误属于**那一条**：
   * `errors.get(id)` 决定这一行标不标红，`errors.get(null)` 承载整表级错误。
   */
  errors: ItemErrors;
  /** 待确认的删除目标（ConfirmDialog 的 open 侧，ISSUE #3771）。 */
  pendingDelete: { count: number; name: string } | null;
  /**
   * 重命名。成功后本地立即改名（不等父组件刷新，避免「旧名闪一下」），
   * 返回 true 表示成功——调用方据此关闭内联编辑器。
   */
  renameTag: (oldName: string, newName: string) => Promise<boolean>;
  setDraft: (value: string) => void;
  tags: Array<TagItem>;
};

/** 把父组件的快照并入本地列表：只补本地没有的，不覆盖已有的。 */
export function mergeTagSnapshots(local: Array<TagItem>, snapshot: Array<TagItem>): Array<TagItem> {
  const localNames = new Set(local.map((tag) => tag.name));
  const fresh = snapshot.filter((tag) => !localNames.has(tag.name));
  return fresh.length > 0 ? [...fresh, ...local] : local;
}

export type UseModelTagsOptions = {
  /** 开发检出才显示「增加内置模型」入口（服务端 list 的 builtinEditable）。 */
  builtinEditable?: boolean | undefined;
  /** 父组件的缓存快照（首次渲染的种子值）。 */
  initialTags: Array<TagItem>;
  /** 任一写操作成功后回调，让父组件刷新自己的列表。 */
  onChanged?: () => void;
};

export function useModelTags({
  initialTags,
  onChanged,
  builtinEditable = false,
}: UseModelTagsOptions): ModelTagsController {
  const [tags, setTags] = useState<Array<TagItem>>(initialTags);
  const [draft, setDraft] = useState("");
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const addBusy = useBusyAction();
  /* 条目集合由标签名给出：删掉的标签，它挂着的错误随之消失 —— 否则会
   * 留下一个指向已不存在条目的错误条，用户找不到它说的是什么。 */
  const errors = useItemErrors(tags.map((tag) => tag.name));

  /* 只在父组件递来「带了新标签」的快照时才并入 —— 合并规则见文件头。
   * 判据用**内容**而非数组引用：父组件写成 `initialTags={tags?.data ?? []}` 时每次
   * 都是新数组，按引用比较会每次 setState →「Too many re-renders」；用名称集合做 key。
   * 上一个 key 放 state 而非 ref：`react-hooks/refs` 禁止渲染期读写 ref，React 19 的
   * 「渲染期调整 state」范式也要求前值放 state（放 ref 会在并发渲染下丢更新）。 */
  const [prevSnapshotKey, setPrevSnapshotKey] = useState(() =>
    initialTags.map((tag) => tag.name).join(SNAPSHOT_KEY_SEP),
  );
  const snapshotKey = initialTags.map((tag) => tag.name).join(SNAPSHOT_KEY_SEP);
  if (snapshotKey !== prevSnapshotKey && initialTags.length > 0) {
    setPrevSnapshotKey(snapshotKey);
    setTags((prev) => mergeTagSnapshots(prev, initialTags));
  }

  const refresh = useCallback(async () => {
    try {
      const d = await vanillaApi.workflowModel.list.query();
      if (Array.isArray(d.tags)) {
        setTags(d.tags);
      }
    } catch {
      /* catch-ignore: 拉取失败保留旧列表，弹窗仍可用 */
    }
  }, []);

  const addTag = useCallback(async () => {
    const name = draft.trim();
    if (!name) {
      return;
    }
    /* 「新增」还没有对应的条目，错误挂在 `null` 那档（整表）—— 它呈现的位置
     * 就是新增框下方那块错误条。 */
    errors.clear(null);
    /* 行内错误条是这块唯一的反馈通道。两个「没做成」的来源都归到
     * `failureText`：服务端返回 `!tag`（静默的失败信封）与抛错
     *（走 `errorMessage`）——出口给的一半正是后者。 */
    const result = await addBusy.run(() =>
      runAsyncAction(
        async () => {
          const d = await vanillaApi.workflowModel.create.mutate({ name });
          const tagCreated = Boolean(d.tag);
          if (!tagCreated) {
            throw new Error("添加失败");
          }
          setDraft("");
          await refresh();
          onChanged?.();
        },
        {
          report: errors.report(null),
          failureText: "添加失败",
        },
      ),
    );
    /* `addTag` 的签名是 `Promise<void>`：结果本身没有下游用途
     *（失败已经落在 `error` 上），所以显式丢弃 —— 不留一个没人读的返回值。 */
    void result;
  }, [draft, refresh, onChanged, errors, addBusy]);

  /* 开发版专用入口：同一份草稿，写到入库的内置注册表（#5695）。
   * 服务端自己会再判一次 isDevCheckout（正式包大声失败），这里只负责调用。 */
  const addBuiltinTag = useCallback(async () => {
    const name = draft.trim();
    if (!name) {
      return;
    }
    errors.clear(null);
    await addBusy.run(() =>
      runAsyncAction(
        async () => {
          const d = await vanillaApi.workflowModel.addBuiltin.mutate({ name });
          if (!d.tag) {
            throw new Error("增加内置模型失败");
          }
          setDraft("");
          await refresh();
          onChanged?.();
        },
        {
          report: errors.report(null),
          failureText: "增加内置模型失败",
        },
      ),
    );
  }, [draft, refresh, onChanged, errors, addBusy]);

  /* 删除走**非阻塞确认弹窗**（`ConfirmDialog`，ISSUE #3771）：原生
   * `window.confirm()` 是同步对话框 —— 内嵌浏览器（IAB）里未被处置时，
   * 同源渲染进程的主线程会以 0 CPU 整体卡死。绑定数 > 0 时只记下待删目标，
   * 由视图挂 ConfirmDialog 承接确认；无绑定的直接删。 */
  const [pendingDelete, setPendingDelete] = useState<{ count: number; name: string } | null>(null);
  const runTagDelete = useCallback(
    async (name: string) => {
      await runAsyncAction(
        async () => {
          const d = await vanillaApi.workflowModel.delete.mutate({ name });
          if (!d.ok) {
            throw new Error("删除失败");
          }
          await refresh();
          onChanged?.();
        },
        {
          /* 失败挂在**被删的那一条**上：用户看到的是「这一行没删掉」，
           * 而不是一块语焉不详的整表错误。 */
          report: errors.report(name),
          failureText: "删除失败",
        },
      );
    },
    [refresh, onChanged, errors],
  );
  const deleteTag = useCallback(
    async (name: string, count: number) => {
      // 二次确认：标签若仍绑定到工作流，删除会一并解除所有绑定，避免误删。
      if (count > 0) {
        setPendingDelete({ name, count });
        return;
      }
      await runTagDelete(name);
    },
    [runTagDelete],
  );
  const confirmDeleteTag = useCallback(async () => {
    const target = pendingDelete;
    if (!target) {
      return;
    }
    setPendingDelete(null);
    await runTagDelete(target.name);
  }, [pendingDelete, runTagDelete]);
  const cancelDeleteTag = useCallback(() => {
    setPendingDelete(null);
  }, []);

  const renameTag = useCallback(
    async (oldName: string, newName: string): Promise<boolean> => {
      const trimmed = newName.trim();
      // 同名或空名视为 no-op 成功：调用方直接关闭编辑器（原组件行为）。
      if (!trimmed || trimmed === oldName) {
        return true;
      }
      const result = await runAsyncAction(
        async () => {
          const d = await vanillaApi.workflowModel.rename.mutate({
            oldName,
            newName: trimmed,
          });
          if (!d.tag) {
            throw new Error("重命名失败");
          }
          errors.clear(oldName);
          // 本地先换名，让弹窗立刻反映重命名，不等父组件 onChanged 的往返。
          setTags((prev) => renameTagInList(prev, oldName, trimmed));
          await refresh();
          onChanged?.();
        },
        {
          report: errors.report(oldName),
          failureText: "重命名失败",
        },
      );
      return result.ok;
    },
    [refresh, onChanged, errors],
  );

  return {
    tags,
    draft,
    setDraft,
    busy: addBusy.busy,
    builtinEditable,
    errors,
    addBuiltinTag,
    addTag,
    deleteTag,
    pendingDelete,
    confirmDeleteTag,
    cancelDeleteTag,
    renameTag,
  };
}
