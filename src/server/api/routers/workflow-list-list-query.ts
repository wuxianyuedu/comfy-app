import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { workflowTemplate } from "~/server/db/schema";
import type { workflowTemplateRepository as WorkflowTemplateRepositoryType } from "~/lib/core/repository";
import { workflowModelTagRepository } from "~/lib/core/repository";
import {
  getWorkflowType,
  getWorkflowTypesByCategory,
  normalizeTaskType,
  parseModesJson,
} from "~/lib/workflow/workflow-types";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { parseWorkflowParamMap } from "~/lib/workflow/workflow-param-map";
import { workflowOriginOf, type WorkflowListRow } from "~/lib/workflow/workflow-list-types";
import {
  findRootFor,
  pathKey,
  pendingId,
  executionShapeOf,
  type LocalPendingRow,
  type getLocalWorkflowRoots,
} from "./workflow-local-roots";
import type { LocalWorkflowFile } from "~/lib/comfyui/local-workflows";

export type SortBy = "createdAt" | "updatedAt" | "name" | "source" | "taskType";
export type SortDir = "asc" | "desc";

export type WorkflowListInput =
  | {
      category?: string | undefined;
      includeDisabled?: boolean | undefined;
      model?: string | undefined;
      search?: string | undefined;
      skip?: number | undefined;
      sortBy?: SortBy | undefined;
      sortDir?: SortDir | undefined;
      take?: number | undefined;
      type?: string | undefined;
    }
  | undefined;

type LocalRoots = ReturnType<typeof getLocalWorkflowRoots>;
type WorkflowTemplateList = Awaited<ReturnType<typeof WorkflowTemplateRepositoryType.listForUser>>;
export type RootedRow = Omit<WorkflowListRow, "sourceRoot"> & { sourceRoot: string | undefined };

function enabledWhereConditions(input: WorkflowListInput): Array<SQL> {
  if (input?.includeDisabled === true) {
    return [];
  }
  /* 停用的工作流不进任何选用界面（相关记录）——统一出口就在 list。
   * 管理页显式 includeDisabled 才看得到，否则关掉后无法再开启。 */
  return [eq(workflowTemplate.enabled, true)];
}

function typeCategoryWhereConditions(input: WorkflowListInput): Array<SQL> {
  if (input?.type !== undefined && input.type !== "") {
    return [eq(workflowTemplate.taskType, normalizeTaskType(input.type))];
  }
  if (input?.category === undefined || input.category === "") {
    return [];
  }
  const category =
    input.category === "image" || input.category === "video" || input.category === "audio"
      ? input.category
      : null;
  const typesInCat = category ? getWorkflowTypesByCategory(category) : [];
  if (typesInCat.length === 0) {
    return [];
  }
  return [
    inArray(
      workflowTemplate.taskType,
      typesInCat.map((t) => t.code),
    ),
  ];
}

async function modelTagWhereConditions(
  userId: string,
  input: WorkflowListInput,
): Promise<Array<SQL>> {
  if (input?.model === undefined || input.model === "") {
    return [];
  }
  const names = input.model
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (names.length === 0) {
    return [];
  }
  const tagRows = await workflowModelTagRepository.listIdsByNames(userId, names);
  const tagIds = tagRows.map((r) => r.id);
  if (tagIds.length > 0) {
    return [workflowModelTagRepository.templateHasTagIdsWhere(tagIds)];
  }
  // 没有任何匹配标签 → 结果为空
  return [sql`0 = 1`];
}

export async function buildListWhere(
  input: WorkflowListInput,
  userId: string,
): Promise<SQL | undefined> {
  const whereConditions: Array<SQL> = [
    ...enabledWhereConditions(input),
    ...typeCategoryWhereConditions(input),
    ...(await modelTagWhereConditions(userId, input)),
  ];
  return whereConditions.length > 0 ? and(...whereConditions) : undefined;
}

export async function loadTagNamesByTemplate(list: Array<{ id: string }>) {
  // 批量取出每个模板的模型标签名（一次性取全部模板的标签，避免逐条查）
  const wfIds = list.map((w) => w.id);
  const tagRows = await workflowModelTagRepository.getTemplateTagRows(wfIds);
  const tagsByName = new Map<string, Array<string>>();
  for (const r of tagRows) {
    const arr = tagsByName.get(r.templateId) ?? [];
    arr.push(r.name);
    tagsByName.set(r.templateId, arr);
  }
  return tagsByName;
}

export function enrichWorkflowRows({
  diskMtimeByPath,
  list,
  renamedFromTo,
  tagsByName,
}: {
  diskMtimeByPath: Map<string, number>;
  list: WorkflowTemplateList;
  renamedFromTo: Map<string, string>;
  tagsByName: Map<string, Array<string>>;
}): Array<WorkflowListRow> {
  return list.map((row) => {
    const def = getWorkflowType(normalizeTaskType(row.taskType));
    const exec = executionShapeOf(row);
    let diskMtimeSec: number | null = null;
    let diskDirty = false;
    let diskMissing = false;
    if (row.sourcePath !== null) {
      const diskMs = diskMtimeByPath.get(pathKey(row.sourcePath));
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (diskMs === null || diskMs === undefined) {
        diskMissing = true;
      } else {
        diskMtimeSec = Math.floor(diskMs / 1000);
        if (typeof row.sourceMtime === "number" && diskMtimeSec > row.sourceMtime) {
          diskDirty = true;
        }
      }
    }
    const renamed = renamedFromTo.get(row.id) ?? null;
    return {
      id: row.id,
      name: row.name,
      taskType: row.taskType,
      modes: parseModesJson(row.modes),
      defaultMode: row.defaultMode ?? null,
      promptDialect: row.promptDialect ?? null,
      createdAt: row.createdAt,
      /* 走权威读边界：这一列的形状有唯一出处（`WorkflowParamMap`），
       * 路由只负责把它收窄，不在出口再抄一份声明（相关记录）。 */
      paramMap: parseWorkflowParamMap(row.paramMap),
      sourcePath: row.sourcePath,
      /* 来源三分（相关记录）：有 sourcePath 即磁盘临时版；在线行按 origin 分
       * 随仓库种入的 official 与存用户库的 cloud。 */
      origin: workflowOriginOf(row),
      source: workflowOriginOf(row),
      typeLabel: def?.label ?? row.taskType,
      typeCategory: def?.category ?? "image",
      typeDescription: def?.description ?? "",
      isGenerative: def?.isGenerative ?? true,
      ...exec,
      workflowIO: parseWorkflowIOMap(row.workflowIO),
      modelTags: tagsByName.get(row.id) ?? [],
      sourceMtimeSec: typeof row.sourceMtime === "number" ? row.sourceMtime : null,
      diskMtimeSec,
      diskDirty,
      diskMissing,
      diskRenamed: renamed !== null,
      diskRenamedTo: renamed,
    };
  });
}

export function buildLocalPendingRows({
  enriched,
  localAllFiles,
  localRoots,
}: {
  enriched: Array<WorkflowListRow>;
  localAllFiles: Array<LocalWorkflowFile>;
  localRoots: LocalRoots;
}) {
  const localPending: Array<LocalPendingRow> = [];
  if (localRoots.length === 0) {
    return localPending;
  }
  const existingByPath = new Set<string>();
  for (const w of enriched) {
    if (w.sourcePath === null) {
      continue;
    }
    existingByPath.add(pathKey(w.sourcePath));
  }
  for (const f of localAllFiles) {
    if (!f.absPath) {
      continue;
    }
    const key = pathKey(f.absPath);
    if (existingByPath.has(key)) {
      continue;
    }
    const friendly = f.name.replace(/\.(?:json|workflow)$/i, "").trim() || "未命名工作流";
    localPending.push({
      id: pendingId(f.absPath),
      name: friendly,
      taskType: "",
      modes: [],
      defaultMode: null,
      /* 与已导入行**同一形状**：`createdAt` 是 `Date`（那不是「格式选择」，
       *  superjson 过线后它就是 `Date`；这里写成 ISO 字符串会让同一份 payload
       *  里出现两种形状，视图读哪一行都得先判形状）。 */
      createdAt: new Date(f.mtimeMs),
      paramMap: {},
      sourcePath: f.absPath,
      sourceRoot: f.rootRawPath,
      source: "local-pending",
      typeLabel: "本地工作流（未导入）",
      typeCategory: "image",
      typeDescription: "",
      isGenerative: false,
      hasRaw: false,
      usable: false,
      workflowIO: {},
      modelTags: [],
      pending: true,
      pendingSize: f.size,
      pendingMtime: f.mtimeMs,
    });
  }
  return localPending;
}

export function attachLocalRoots(
  enriched: Array<WorkflowListRow>,
  localRootsList: Array<{ absPath: string; rawPath: string }>,
): Array<RootedRow> {
  return enriched.map((row) => ({
    ...row,
    sourceRoot:
      row.sourcePath !== null && localRootsList.length > 0
        ? findRootFor(row.sourcePath, localRootsList)
        : undefined,
  }));
}

function workflowIOHaystack(row: RootedRow): Array<string> {
  const ioHay: Array<string> = [];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  for (const entry of Object.values(row.workflowIO ?? {})) {
    if (entry.label) {
      ioHay.push(entry.label);
    }
    if (entry.name) {
      ioHay.push(entry.name);
    }
    if (entry.nodeTitle) {
      ioHay.push(entry.nodeTitle);
    }
    if (entry.classType) {
      ioHay.push(entry.classType);
    }
    if (entry.type) {
      ioHay.push(entry.type);
    }
    for (const opt of entry.options ?? []) {
      ioHay.push(opt);
    }
  }
  return ioHay;
}

function rowMatchesSearch(row: RootedRow, searchNeedle: string): boolean {
  const haystacks = [
    row.name,
    row.taskType,
    row.typeLabel,
    row.sourcePath ?? "",
    row.sourceRoot ?? "",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    ...(row.modelTags ?? []),
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    ...(row.modes ?? []),
    ...workflowIOHaystack(row),
  ]
    .join("\n")
    .toLowerCase();
  return haystacks.includes(searchNeedle);
}

export function filterWorkflowRows({
  enrichedWithRoot,
  localPending,
  searchNeedle,
}: {
  enrichedWithRoot: Array<RootedRow>;
  localPending: Array<LocalPendingRow>;
  searchNeedle: string;
}) {
  const filteredWorkflows =
    searchNeedle === ""
      ? enrichedWithRoot
      : enrichedWithRoot.filter((row) => rowMatchesSearch(row, searchNeedle));
  const filteredPending =
    searchNeedle === ""
      ? localPending
      : localPending.filter((row) => row.name.toLowerCase().includes(searchNeedle));
  return { filteredPending, filteredWorkflows };
}

function resolveSortOrder(input: WorkflowListInput): {
  dir: number;
  sortBy: SortBy;
  sortDir: SortDir;
} {
  const sortBy = input?.sortBy ?? "createdAt";
  const sortDir =
    input?.sortDir ?? (sortBy === "createdAt" || sortBy === "updatedAt" ? "desc" : "asc");
  return { dir: sortDir === "asc" ? 1 : -1, sortBy, sortDir };
}

function rowUpdatedAtSeconds(row: RootedRow): number {
  return (
    row.diskMtimeSec ?? row.sourceMtimeSec ?? Math.floor(new Date(row.createdAt).getTime() / 1000)
  );
}

function compareWorkflowRows(a: RootedRow, b: RootedRow, sortBy: SortBy, dir: number): number {
  const cmpText = (x: string, y: string) => x.localeCompare(y, "zh-CN");
  if (sortBy === "name") {
    return dir * cmpText(a.name, b.name) || a.id.localeCompare(b.id);
  }
  if (sortBy === "source") {
    return dir * cmpText(a.source, b.source) || a.id.localeCompare(b.id);
  }
  if (sortBy === "taskType") {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return dir * cmpText(a.taskType ?? "", b.taskType ?? "") || a.id.localeCompare(b.id);
  }
  if (sortBy === "updatedAt") {
    return dir * (rowUpdatedAtSeconds(a) - rowUpdatedAtSeconds(b)) || a.id.localeCompare(b.id);
  }
  const av = new Date(a.createdAt).getTime();
  const bv = new Date(b.createdAt).getTime();
  return dir * (av - bv) || a.id.localeCompare(b.id);
}

export function sortWorkflowRows(
  rows: Array<RootedRow>,
  input: WorkflowListInput,
): { sortDir: SortDir; sortedWorkflows: Array<RootedRow> } {
  const { dir, sortBy, sortDir } = resolveSortOrder(input);
  return {
    sortDir,
    sortedWorkflows: [...rows].sort((a, b) => compareWorkflowRows(a, b, sortBy, dir)),
  };
}

export function paginateWorkflowRows(
  rows: Array<RootedRow>,
  input: WorkflowListInput,
): Array<RootedRow> {
  const take = input?.take;
  const skip = input?.skip ?? 0;
  return typeof take === "number" ? rows.slice(skip, skip + take) : rows.slice(skip);
}
