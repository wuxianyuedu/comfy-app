import { errorMessage } from "~/lib/error-message";
import { lastSegments } from "~/lib/path-display";
import { withTimeout } from "~/lib/with-timeout";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { logger } from "~/server/lib/logger";
import {
  scanLocalWorkflowChecksums,
  scanLocalWorkflowRoots,
  type LocalWorkflowFile,
} from "~/lib/comfyui/local-workflows";
import { pathKey } from "./workflow-local-roots";
import type { getLocalWorkflowRoots } from "./workflow-local-roots";
import { SCAN_TIMEOUT_MS } from "./workflow-list-shared";

type LocalRoots = ReturnType<typeof getLocalWorkflowRoots>;
type WorkflowTemplateList = Awaited<ReturnType<typeof workflowTemplateRepository.listForUser>>;

/** 扫描本地工作流根目录与文件清单。 */
export async function scanLocalRoots(localRoots: LocalRoots) {
  let localRootsSummary: Array<{
    absPath: string;
    count: number;
    error?: string;
    exists: boolean;
    rawPath: string;
  }> | null = null;
  let localRootsList: Array<{
    absPath: string;
    exists: boolean;
    rawPath: string;
  }> = [];
  let localAllFiles: Array<LocalWorkflowFile> = [];
  if (localRoots.length > 0) {
    /* 递归扫描：ComfyUI 的 workflows/ 与桌面版 user/default/workflows 都会分子目录（default/、image/…），
     * 只扫一层会把它们全漏掉而界面只显示「还没有工作流」。整体超时见模块顶的
     * SCAN_TIMEOUT_MS：超时抛 `TimeoutError`，由 tRPC 转成可展示错误，用户至少
     * 能看到原因并重试。 */
    const { roots, allFiles } = await withTimeout(
      scanLocalWorkflowRoots(localRoots, { recursive: true }),
      SCAN_TIMEOUT_MS,
      { label: "扫描本地工作流目录" },
    );
    localRootsSummary = roots.map((root) => ({
      rawPath: root.rawPath,
      absPath: root.absPath,
      exists: root.exists,
      count: root.files.length,
      ...(root.error === undefined ? {} : { error: root.error }),
    }));
    localRootsList = roots.map((root) => ({
      rawPath: root.rawPath,
      absPath: root.absPath,
      exists: root.exists,
    }));
    localAllFiles = allFiles;
  }
  return { localAllFiles, localRootsList, localRootsSummary };
}

/** 建立磁盘 mtime 索引，并按内容寻址重新关联被改名的本地文件。 */
function buildChecksumIndex(
  checksumEntries: Awaited<ReturnType<typeof scanLocalWorkflowChecksums>>,
): Map<string, { absPath: string; mtimeMs: number }> {
  const checksumIndex = new Map<string, { absPath: string; mtimeMs: number }>();
  for (const e of checksumEntries) {
    if (!e.checksum) {
      continue;
    }
    const cur = checksumIndex.get(e.checksum);
    if (!cur || e.mtimeMs > cur.mtimeMs) {
      checksumIndex.set(e.checksum, {
        absPath: e.absPath,
        mtimeMs: e.mtimeMs,
      });
    }
  }
  return checksumIndex;
}

function collectRelinkCandidates(
  list: WorkflowTemplateList,
  checksumIndex: Map<string, { absPath: string; mtimeMs: number }>,
  diskMtimeByPath: Map<string, number>,
): Array<{ hit: { absPath: string; mtimeMs: number }; w: WorkflowTemplateList[number] }> {
  const candidates: Array<{
    hit: { absPath: string; mtimeMs: number };
    w: WorkflowTemplateList[number];
  }> = [];
  for (const w of list) {
    if (w.sourcePath === null || w.sourceChecksum === null) {
      continue;
    }
    if (diskMtimeByPath.has(pathKey(w.sourcePath))) {
      continue;
    }
    const hit = checksumIndex.get(w.sourceChecksum);
    if (!hit) {
      continue;
    }
    candidates.push({ w, hit });
  }
  return candidates;
}

function applyRelinkResults({
  candidates,
  diskMtimeByPath,
  relinkResults,
  renamedFromTo,
}: {
  candidates: Array<{ hit: { absPath: string; mtimeMs: number }; w: WorkflowTemplateList[number] }>;
  diskMtimeByPath: Map<string, number>;
  relinkResults: Array<
    PromiseSettledResult<{
      hit: { absPath: string; mtimeMs: number };
      w: WorkflowTemplateList[number];
    }>
  >;
  renamedFromTo: Map<string, string>;
}): void {
  for (let i = 0; i < relinkResults.length; i++) {
    const res = relinkResults[i];
    const candidate = candidates[i];
    if (!res || !candidate) {
      continue;
    }
    if (res.status === "fulfilled") {
      const { w, hit } = res.value;
      /* 末段取文件名进「改名对账」展示文本——出口走 path-display 的
       * lastSegments（P56），空段语义由出口统一。 */
      const oldSeg = lastSegments(candidate.w.sourcePath ?? "", 1);
      const oldName = oldSeg === "" ? (candidate.w.sourcePath ?? "") : oldSeg;
      const newSeg = lastSegments(hit.absPath, 1);
      const newName = newSeg === "" ? hit.absPath : newSeg;
      w.sourcePath = hit.absPath;
      w.sourceMtime = Math.floor(hit.mtimeMs / 1000);
      diskMtimeByPath.set(pathKey(hit.absPath), hit.mtimeMs);
      renamedFromTo.set(w.id, `${oldName} → ${newName}`);
    } else {
      const msg = errorMessage(res.reason, String(res.reason));
      logger.warn(`[workflow.list] relink failed for ${candidate.w.id}: ${msg}`);
    }
  }
}

export async function relinkLocalWorkflows({
  list,
  localAllFiles,
  localRoots,
}: {
  list: WorkflowTemplateList;
  localAllFiles: Array<LocalWorkflowFile>;
  localRoots: LocalRoots;
}) {
  // ── 按绝对路径建「磁盘 mtime」索引 ──
  const diskMtimeByPath = new Map<string, number>();
  for (const f of localAllFiles) {
    if (!f.absPath) {
      continue;
    }
    diskMtimeByPath.set(pathKey(f.absPath), f.mtimeMs);
  }
  // ── 按内容寻址重新关联（本地文件被改名的情况） ──
  const renamedFromTo = new Map<string, string>();
  if (localAllFiles.length > 0) {
    /* 与主扫描同口径：递归 + 整体超时（相关记录——此前不递归，子目录改名文件
     * 永远无法重连；且这一趟没有预算，网络盘挂起会让列表请求一直不返回）。 */
    const checksumEntries = await withTimeout(
      scanLocalWorkflowChecksums(localRoots, { recursive: true }),
      SCAN_TIMEOUT_MS,
      { label: "扫描本地工作流校验和" },
    );
    const checksumIndex = buildChecksumIndex(checksumEntries);
    const relinkCandidates = collectRelinkCandidates(list, checksumIndex, diskMtimeByPath);
    if (relinkCandidates.length > 0) {
      const relinkResults = await Promise.allSettled(
        relinkCandidates.map(async ({ w, hit }) => {
          await workflowTemplateRepository.relinkSourcePath(w.id, {
            sourcePath: hit.absPath,
            sourceMtime: Math.floor(hit.mtimeMs / 1000),
          });
          return { w, hit };
        }),
      );
      applyRelinkResults({
        candidates: relinkCandidates,
        diskMtimeByPath,
        relinkResults,
        renamedFromTo,
      });
    }
  }
  return { diskMtimeByPath, renamedFromTo };
}
