/**
 * `repository-asset.ts` — 资产库仓储（Drizzle 版，ISSUE #4868）
 * @module core/repository-asset — 资产库仓储（Drizzle 版）
 */
import "server-only";
import { and, desc, eq, inArray, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "~/lib/db";
import { likePrefixPattern } from "~/lib/media/asset-folders";
import { asset, parseOptionalJsonColumn, type Asset } from "~/server/db/schema";
import { DrizzleRepository } from "./repository-base";
import type { DbExecutor } from "./repository-executor-types";
/** 资产入库行（createFromTask / 手工上传共用）。 */
export type AssetInsertRow = {
  category: string;
  height?: number | null;
  id?: string;
  localPath: string;
  mediaType: string;
  name: string;
  negativePrompt?: string | null;
  params?: unknown;
  projectId?: string | null;
  prompt?: string | null;
  scope: string;
  sourceTaskId?: string | null;
  subdir?: string | null;
  userId: string;
  width?: number | null;
  workflowName?: string | null;
};

/** 列表过滤条件：归属 / 分类 / 媒体类型 / 关键词 / 目录前缀。 */
export type AssetListFilter = {
  category?: string | undefined;
  mediaType?: string;
  projectId?: string | undefined;
  q?: string | undefined;
  scope?: "all" | "public" | "project";
  skip?: number;
  /** 目录前缀：命中该目录本身与其全部后代目录（空串 / 缺省 = 不过滤）。 */
  subdirPrefix?: string | undefined;
  take?: number;
  userId: string;
};

/**
 * 列表 / 计数共用的过滤条件（同一口径，避免两处各写一套筛选语义）。
 * 目录前缀用原生 LIKE + ESCAPE：drizzle 的 `like()` 不带 escape 参数，
 * 而目录名是用户输入，`%` `_` `\` 必须转义后才能进模式串。
 */
function projectScopeCondition(projectId: string | undefined): SQL {
  /* 项目档未指定项目 ⇒ 零行，绝不退化成「该用户全部项目的资产」。 */
  return projectId !== undefined && projectId !== "" ? eq(asset.projectId, projectId) : sql`1 = 0`;
}

function scopeConditions(filter: AssetListFilter): Array<SQL> {
  if (filter.scope === "public") {
    return [eq(asset.scope, "public")];
  }
  if (filter.scope === "project") {
    return [eq(asset.scope, "project"), projectScopeCondition(filter.projectId)];
  }
  return [];
}

function keywordCondition(q: string | undefined): SQL | undefined {
  if (q === undefined || q === "") {
    return undefined;
  }
  return or(like(asset.name, `%${q}%`), like(asset.prompt, `%${q}%`));
}

function subdirPrefixCondition(prefix: string | undefined): SQL | undefined {
  if (prefix === undefined || prefix === "") {
    return undefined;
  }
  return or(
    eq(asset.subdir, prefix),
    sql`${asset.subdir} like ${likePrefixPattern(prefix)} escape '\\'`,
  );
}

function simpleFilterCondition(
  value: string | undefined,
  column: typeof asset.category | typeof asset.mediaType,
): SQL | undefined {
  if (value === undefined || value === "" || value === "all") {
    return undefined;
  }
  return eq(column, value);
}

function filterConditions(filter: AssetListFilter): Array<SQL> {
  const extra: Array<SQL | undefined> = [
    ...scopeConditions(filter),
    simpleFilterCondition(filter.category, asset.category),
    simpleFilterCondition(filter.mediaType, asset.mediaType),
    keywordCondition(filter.q),
    subdirPrefixCondition(filter.subdirPrefix),
  ];
  return [
    eq(asset.userId, filter.userId),
    ...extra.filter((condition): condition is SQL => condition !== undefined),
  ];
}

export class AssetRepository extends DrizzleRepository<Asset> {
  constructor() {
    super(asset, asset.id);
  }

  /**
   * 按过滤条件列资产（新到旧）。`scope = all` 时公共 + 项目一并出；
   * `scope = project` 时必须带 `projectId`（缺项目 ⇒ 空结果，）。
   * 关键词命中名称或提示词；`subdirPrefix` 命中目录本身与其后代。
   */
  async listByUser(filter: AssetListFilter): Promise<Array<Asset>> {
    return db
      .select()
      .from(asset)
      .where(and(...filterConditions(filter)))
      .orderBy(desc(asset.createdAt))
      .limit(filter.take ?? 60)
      .offset(filter.skip ?? 0);
  }

  /** 与 `listByUser` 同一套过滤条件下的总条数（分页判据用）。 */
  async countByUser(filter: Omit<AssetListFilter, "skip" | "take">): Promise<number> {
    const rows = await db
      .select({ n: sql<number>`count(*)` })
      .from(asset)
      .where(and(...filterConditions(filter)));
    return Number(rows[0]?.n ?? 0);
  }

  /** 各分类的资产数（列表接口一并带回的角标；scope 语义与 listByUser 一致）。 */
  async countByCategory(
    filter: Omit<AssetListFilter, "category" | "take" | "skip">,
  ): Promise<Array<{ category: string; count: number }>> {
    const rows = await db
      .select({ category: asset.category })
      .from(asset)
      .where(and(...filterConditions({ ...filter, category: undefined })));
    const counts = new Map<string, number>();
    for (const row of rows) {
      counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
    }
    return [...counts.entries()].map(([category, count]) => ({ category, count }));
  }

  /**
   * 按「分类 × 目录」分组的资产数（目录树角标）。一次带回全部维度，
   * 由调用方按 scope / category 切分并归并出子树计数。
   */
  async countBySubdir(
    filter: Omit<AssetListFilter, "subdirPrefix" | "take" | "skip">,
  ): Promise<Array<{ category: string; count: number; subdir: string | null }>> {
    const rows = await db
      .select({
        category: asset.category,
        subdir: asset.subdir,
        count: sql<number>`count(*)`,
      })
      .from(asset)
      .where(and(...filterConditions({ ...filter, subdirPrefix: undefined })))
      .groupBy(asset.category, asset.subdir);
    return rows.map((row) => ({
      category: row.category,
      subdir: row.subdir,
      count: Number(row.count),
    }));
  }

  /**
   * 重命名目录：把所选归属档下、该分类中落在 `oldPath` 及其后代的资产 `subdir`
   * 前缀整体改写。公共 / 项目两棵树互不影响，所以 scope 是必传的改写范围；
   * 项目档还必须带 `projectId`。
   * SQLite `substr` 从 1 起算：`substr(subdir, len(old)+1)` 取出「父路径之后」的
   * 尾巴（含分隔符），拼上新前缀即为新路径；目录本身（尾巴为空串）同样成立。
   */
  async renameSubdirPrefix(input: {
    category: string;
    newPath: string;
    oldPath: string;
    projectId?: string | undefined;
    scope: "public" | "project";
    userId: string;
  }): Promise<number> {
    const renameConditions: Array<SQL> = [
      eq(asset.userId, input.userId),
      eq(asset.scope, input.scope),
      eq(asset.category, input.category),
    ];
    if (input.scope === "project") {
      if (input.projectId === undefined || input.projectId === "") {
        throw new Error("项目档目录重命名必须指定 projectId");
      }
      renameConditions.push(eq(asset.projectId, input.projectId));
    }
    const rows = await db
      .update(asset)
      .set({
        subdir: sql`${input.newPath} || substr(${asset.subdir}, ${input.oldPath.length + 1})`,
      })
      .where(
        and(
          ...renameConditions,
          or(
            eq(asset.subdir, input.oldPath),
            sql`${asset.subdir} like ${likePrefixPattern(input.oldPath)} escape '\\'`,
          ),
        ),
      )
      .returning({ id: asset.id });
    return rows.length;
  }

  /** 单条资产移动目录（`subdir` 传 null = 移回分类根）。 */
  async updateSubdir(id: string, userId: string, subdir: string | null): Promise<Asset | null> {
    const rows = await db
      .update(asset)
      .set({ subdir })
      .where(and(eq(asset.id, id), eq(asset.userId, userId)))
      .returning();
    return rows[0] ?? null;
  }

  /** 批量入库（一个任务的每张产物各成一条）。`executor` 由调用的 immediate 事务传入
   *  （#6062）：查重 → 复制 → 插行要落在同一写事务里，避免重复点击各落一行一份文件。 */
  async createMany(rows: Array<AssetInsertRow>, executor?: DbExecutor): Promise<Array<Asset>> {
    if (rows.length === 0) {
      return [];
    }
    const exec = executor ?? db;
    return exec
      .insert(asset)
      .values(
        rows.map((row) => ({
          ...(row.id === undefined ? {} : { id: row.id }),
          userId: row.userId,
          name: row.name,
          mediaType: row.mediaType,
          category: row.category,
          scope: row.scope,
          projectId: row.projectId ?? null,
          subdir: row.subdir ?? null,
          localPath: row.localPath,
          width: row.width ?? null,
          height: row.height ?? null,
          sourceTaskId: row.sourceTaskId ?? null,
          prompt: row.prompt ?? null,
          negativePrompt: row.negativePrompt ?? null,
          params: parseOptionalJsonColumn("asset.params", row.params, row.id ?? row.localPath),
          workflowName: row.workflowName ?? null,
        })),
      )
      .returning();
  }

  /** 同一目录（分类 + 归属）里是否已收过这张产物 —— 同源任务 + 同名
   *  （多张产物的名字自带序号，见路由层 `assetNameOf`）。用于「加入资产库」
   *  的目录内去重（ISSUE #4937）：`projectId` 空与非空是两种归属，分别判。 */
  async findDuplicate(
    filter: {
      category: string;
      name: string;
      projectId: string | null;
      scope: string;
      sourceTaskId: string;
      userId: string;
    },
    executor?: DbExecutor,
  ): Promise<boolean> {
    const exec = executor ?? db;
    const conditions = [
      eq(asset.userId, filter.userId),
      eq(asset.sourceTaskId, filter.sourceTaskId),
      eq(asset.name, filter.name),
      eq(asset.category, filter.category),
      eq(asset.scope, filter.scope),
      filter.projectId === null ? isNull(asset.projectId) : eq(asset.projectId, filter.projectId),
    ];
    const rows = await exec
      .select({ id: asset.id })
      .from(asset)
      .where(and(...conditions))
      .limit(1);
    return rows.length > 0;
  }

  /** 远端 / 上传入库的来源幂等键（#6063）：`params.sourceKey` 是来源的确定性摘要，
   *  同一张远端图 / 同一份上传重复点击时命中既有行，不再落第二份文件。判据三件套：
   *  归属维度（userId + 分类 + scope + projectId）+ sourceKey；与 createFromTask 的
   *  findDuplicate 同族，只是那一族靠 sourceTaskId + name，这一族没有任务行。 */
  async findBySourceKey(filter: {
    category: string;
    projectId: string | null;
    scope: string;
    sourceKey: string;
    userId: string;
  }): Promise<Asset | null> {
    const conditions = [
      eq(asset.userId, filter.userId),
      eq(asset.category, filter.category),
      eq(asset.scope, filter.scope),
      filter.projectId === null ? isNull(asset.projectId) : eq(asset.projectId, filter.projectId),
      eq(sql`json_extract(${asset.params}, '$.sourceKey')`, filter.sourceKey),
    ];
    const rows = await db
      .select()
      .from(asset)
      .where(and(...conditions))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 归属校验 + 取单条（路由层的越权判据统一走这里，不再各写一份）。 */
  async findOwned(id: string, userId: string): Promise<Asset | null> {
    const rows = await db
      .select()
      .from(asset)
      .where(and(eq(asset.id, id), eq(asset.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 按 id 集合取（弹窗回显等场景）。 */
  async findByIds(ids: Array<string>, userId: string): Promise<Array<Asset>> {
    if (ids.length === 0) {
      return [];
    }
    return db
      .select()
      .from(asset)
      .where(and(eq(asset.userId, userId), inArray(asset.id, ids)));
  }
}

export const assetRepository = new AssetRepository();
