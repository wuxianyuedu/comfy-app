"use client";

// 工坊「模型适配」的保存动作：本机存档（DB）与官方预制（入库基线），含保存
// 成功后的查询失效与草稿回灌。状态与查询由 `use-model-adapters-state` 提供。

import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";

import { errorMessage } from "~/lib/error-message";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import { useBusyAction } from "~/components/ui/use-busy-action";

import type { useModelAdaptersState } from "./use-model-adapters-state";

type ModelAdaptersState = ReturnType<typeof useModelAdaptersState>;

export function useModelAdaptersPersistence(state: ModelAdaptersState) {
  const {
    baselineCacheRef,
    draft,
    draftCacheRef,
    queryClient,
    saveBusy,
    selectedModel,
    setBaseline,
    setDraftState,
    setMessage,
    trpc,
  } = state;

  const saveMutation = useMutation(trpc.llm.workshopAdaptersSave.mutationOptions());
  /* 保存为官方预制：写 `model-adapter-defaults.json`。忙碌位与
   * DB 保存分开 —— 两颗按钮可以分别转圈；判据（isDevCheckout）在服务端。 */
  const saveOfficialMutation = useMutation(trpc.llm.workshopAdaptersSaveOfficial.mutationOptions());
  const officialBusy = useBusyAction();

  const save = useCallback(async (): Promise<boolean> => {
    if (!selectedModel) {
      return false;
    }
    setMessage(null);
    try {
      /* 保存入参不带端点路径：本页不读不写它 —— 服务端在入参省略
       * 时保住既有值（设置页「接口端点」下拉写的那个），不会被这里冲掉。 */
      const saved = await saveBusy.run(() =>
        saveMutation.mutateAsync({
          name: selectedModel,
          adapters: draft,
        }),
      );
      /* 保存成功后**失效**相关查询：存档查询的缓存还停在保存前，页签切走
       * 再切回来时草稿按旧缓存播种，刚配的模式「消失」一轮。失效让
       * react-query 重取，页签往返读到的就是已存档。 */
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersGet.queryKey({ name: selectedModel }),
      });
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersSummary.queryKey(),
      });
      const next = parseRemoteModeAdapters(saved.adapters);
      setDraftState(next);
      setBaseline(next);
      draftCacheRef.current.set(selectedModel, next);
      baselineCacheRef.current.set(selectedModel, next);
      setMessage({
        kind: "ok",
        text: `已保存 ${selectedModel} 的模式适配器。`,
      });
      return true;
    } catch (error) {
      setMessage({
        kind: "err",
        retry: "save",
        text: errorMessage(error, "保存失败"),
      });
      return false;
    }
  }, [
    selectedModel,
    draft,
    saveMutation,
    saveBusy,
    queryClient,
    trpc,
    setMessage,
    setDraftState,
    setBaseline,
    draftCacheRef,
    baselineCacheRef,
  ]);

  /* 保存为官方预制：当前草稿写进入库基线，成为应用自带配置。
   * 与「保存适配器」（落 DB = 云端）刻意分开：这颗按钮只在开发检出出现，
   * 写完提示「随代码提交」—— 它不进用户库，要提交/发版才随包到别人机器。 */
  const saveOfficial = useCallback(async () => {
    if (!selectedModel) {
      return;
    }
    setMessage(null);
    try {
      const saved = await officialBusy.run(() =>
        saveOfficialMutation.mutateAsync({
          name: selectedModel,
          adapters: draft,
        }),
      );
      /* 官方基线变了 ⇒ 生效档与概览（「官方」来源）跟着刷新。 */
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersGet.queryKey({ name: selectedModel }),
      });
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersSummary.queryKey(),
      });
      const next = parseRemoteModeAdapters(saved.doc.adapters);
      setDraftState(next);
      setBaseline(next);
      draftCacheRef.current.set(selectedModel, next);
      baselineCacheRef.current.set(selectedModel, next);
      setMessage({
        kind: "ok",
        text: `已把 ${selectedModel} 的适配器存为官方预制（${saved.relPath}）· 记得随代码提交。`,
      });
    } catch (error) {
      /* catch-ignore: 失败原因已写入 setMessage 错误提示，不重抛 */
      setMessage({
        kind: "err",
        retry: "saveOfficial",
        text: errorMessage(error, "保存为官方预制失败"),
      });
    }
  }, [
    selectedModel,
    draft,
    saveOfficialMutation,
    officialBusy,
    queryClient,
    trpc,
    setMessage,
    setDraftState,
    setBaseline,
    draftCacheRef,
    baselineCacheRef,
  ]);

  return {
    officialSaving: officialBusy.busy,
    save,
    saveOfficial,
  };
}
