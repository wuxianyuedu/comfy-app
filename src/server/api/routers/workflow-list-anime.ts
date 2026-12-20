import { withTimeout } from "~/lib/with-timeout";
import { authedProcedure } from "~/server/api/trpc";
import { scanLocalWorkflowRoots } from "~/lib/comfyui/local-workflows";
import { readLocalFile } from "~/lib/comfyui/import-source";
import { analyzeAnimeWorkflowPack } from "~/lib/workshop/anime-workflow-pack";
import { getLocalWorkflowRoots } from "./workflow-local-roots";
import { SCAN_TIMEOUT_MS, type AnimePackCandidate } from "./workflow-list-shared";

export const workflowListAnime = {
  /** 漫剧推荐包候选（相关记录）：只读扫描用户导入的 RAW JSON 并给导入前报告，
   *  不落库、不下载模型、不改工作流库唯一来源。 */
  animePackCandidates: authedProcedure.query(async () => {
    const roots = getLocalWorkflowRoots();
    if (roots.length === 0) {
      return [] as Array<AnimePackCandidate>;
    }
    const { allFiles } = await withTimeout(
      scanLocalWorkflowRoots(roots, { recursive: true }),
      SCAN_TIMEOUT_MS,
      { label: "扫描本地工作流目录" },
    );
    const results = await Promise.all(
      allFiles.slice(0, 50).map(async (file): Promise<AnimePackCandidate | null> => {
        try {
          const { text } = await readLocalFile(file.absPath);
          let raw: unknown;
          try {
            raw = JSON.parse(text);
          } catch {
            return null;
          }
          const analysis = analyzeAnimeWorkflowPack(raw);
          if (analysis.mode === null) {
            return null;
          }
          return { analysis, name: file.name, path: file.absPath };
        } catch {
          return null;
        }
      }),
    );
    return results.filter((item): item is AnimePackCandidate => item !== null);
  }),
};
