"use client";

/**
 * 角色库的增删改与预置（`use-character-library` 的拆分件）：手工创建、档案更新、
 * 预置角色、删除确认。失败文案与列表刷新口径与拆分前一致。
 */
import { useCallback } from "react";
import { useMutation, type QueryClient } from "@tanstack/react-query";

import { runAsyncAction } from "~/lib/async/async-action";
import type { useToast } from "../../panels/ToastProvider.tsx";
import type { useTRPC } from "~/trpc/react";
import type { CharacterListItem } from "./use-character-library-types";

type CharacterCrudInput = {
  invalidateList: () => void;
  items: Array<CharacterListItem>;
  queryClient: QueryClient;
  removeTarget: string | null;
  setRemoveTarget: (id: string | null) => void;
  toast: ReturnType<typeof useToast>;
  trpc: ReturnType<typeof useTRPC>;
};

export function useCharacterCrud(input: CharacterCrudInput) {
  const { invalidateList, items, queryClient, removeTarget, setRemoveTarget, toast, trpc } = input;

  const seedMut = useMutation(trpc.characterLibrary.seed.mutationOptions());
  const deleteMut = useMutation(trpc.characterLibrary.delete.mutationOptions());
  const createMut = useMutation(trpc.characterLibrary.create.mutationOptions());
  const updateMut = useMutation(trpc.characterLibrary.update.mutationOptions());

  /** 手工创建一个角色（标签由服务端从描述提取）。 */
  const createCharacter = useCallback(
    async (values: { archetype: string; description: string; gender: string; name: string }) => {
      const result = await runAsyncAction(
        async () => {
          await createMut.mutateAsync(values);
          return { ok: true, detail: `已创建角色「${values.name}」` };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "创建角色失败，请稍后重试",
        },
      );
      invalidateList();
      return result.ok;
    },
    [createMut, invalidateList, toast],
  );

  /** 更新角色档案（描述 / 原型变了由服务端重提标签；撞名转 409 文案）。 */
  const updateCharacter = useCallback(
    async (id: string, values: { archetype: string; description: string; gender: string }) => {
      const result = await runAsyncAction(
        async () => {
          await updateMut.mutateAsync({ id, ...values });
          return { ok: true, detail: "已保存修改" };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "保存修改失败，请稍后重试",
        },
      );
      invalidateList();
      void queryClient.invalidateQueries({ queryKey: trpc.characterLibrary.detail.queryKey() });
      return result.ok;
    },
    [invalidateList, queryClient, toast, trpc, updateMut],
  );

  const seed = useCallback(
    async (count: number): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          const res = await seedMut.mutateAsync({
            count,
            // 固定种子：同参数重跑幂等（撞名跳过），不会翻倍膨胀。
            seed: 20_261_125,
          });
          return {
            ok: true,
            detail:
              res.skipped > 0
                ? `已预置 ${res.created} 个角色（${res.skipped} 个与现有角色同名，已跳过）`
                : `已预置 ${res.created} 个角色`,
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "预置角色失败，请稍后重试",
        },
      );
      invalidateList();
      return result.ok;
    },
    [invalidateList, seedMut, toast],
  );

  const confirmRemove = useCallback(async (): Promise<void> => {
    if (removeTarget === null) {
      return;
    }
    const target = items.find((row) => row.id === removeTarget)?.name ?? "角色";
    await runAsyncAction(
      async () => {
        await deleteMut.mutateAsync({ id: removeTarget });
        return { ok: true, detail: `已删除角色 ${target}` };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "删除失败，请稍后重试",
      },
    );
    setRemoveTarget(null);
    invalidateList();
  }, [deleteMut, invalidateList, items, removeTarget, setRemoveTarget, toast]);

  return {
    confirmRemove,
    creating: createMut.isPending,
    createCharacter,
    deleting: deleteMut.isPending,
    seed,
    seeding: seedMut.isPending,
    updateCharacter,
    updating: updateMut.isPending,
  };
}
