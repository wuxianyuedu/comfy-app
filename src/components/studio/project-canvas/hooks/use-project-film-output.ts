"use client";

/* 项目设置里的成片规格（比例 / 清晰度 / 输出帧率）：读取项目当前规格，
 * 保存走 project.setFilmOutput。视图只消费 output / 回调，IO 收在本 hook。 */
import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { runAsyncAction } from "~/lib/async/async-action";
import { errorText } from "~/lib/error-message";
import { useToast } from "~/components/studio/panels/ToastProvider";
import { DEFAULT_FILM_OUTPUT_SPEC, type FilmOutputSpec } from "~/lib/film/film-output";

export function useProjectFilmOutput(projectId: string | null) {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const enabled = projectId !== null && projectId !== "";

  const outputQuery = useQuery({
    ...trpc.project.filmOutput.queryOptions({ projectId: projectId ?? "" }),
    enabled,
    refetchOnWindowFocus: false,
  });
  const saveMutation = useMutation(trpc.project.setFilmOutput.mutationOptions());

  const output = outputQuery.data?.output ?? DEFAULT_FILM_OUTPUT_SPEC;

  const save = useCallback(
    async (patch: Partial<FilmOutputSpec>) => {
      if (!enabled || projectId === "") {
        return;
      }
      setSaving(true);
      try {
        await runAsyncAction(
          async () => {
            await saveMutation.mutateAsync({ projectId, ...patch });
            await queryClient.invalidateQueries(trpc.project.filmOutput.queryFilter());
          },
          {
            failureText: "保存项目成片规格失败",
            report: (kind, detail) => {
              if (kind === "ok") {
                toast.success(detail);
              } else {
                toast.error("保存项目成片规格失败", detail);
              }
            },
            successText: "已保存项目成片规格",
          },
        );
      } finally {
        setSaving(false);
      }
    },
    [enabled, projectId, queryClient, saveMutation, toast, trpc],
  );

  const error = outputQuery.isError ? errorText(outputQuery.error, "读取项目成片规格失败") : null;

  return { error, isLoading: outputQuery.isLoading, output, save, saving };
}
