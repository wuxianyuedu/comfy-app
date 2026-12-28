/**
 * `repository-remote-model.ts` — 远端独立模型仓储（option C：独立成表，不与本地 ollama 候选混存）。
 *
 * 从 `./repository-user` 按 `max-classes-per-file`（ISSUE #6444）拆出。`syncRemoteModels`
 * 与 `parseAdaptersDocJson` 跟着本类走：前者是它 `replaceAll` 的语句体、后者只解它那张表
 * 的 JSON 列（跨表入口在 `./repository-llm-settings`）。
 */
import "server-only";

import { db } from "~/lib/db";
import { firstRowOfExisting, firstRowRequired } from "./repository-row";
import { AppError } from "./errors";
import { isSqliteUniqueViolation } from "~/lib/sqlite/sqlite-error";
import { decryptLlmKey, encryptLlmKey } from "~/lib/llm/secrets";
import { type RemoteModelEntry, inferRemoteKindFromName } from "~/lib/llm/types";
import { isLlmApiFormat } from "~/lib/llm/provider-types";
import {
  remoteModel,
  parseNullableJsonColumn,
  parseOptionalJsonColumn,
  type RemoteModel,
} from "~/server/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import { SETTINGS_DB_WRITE } from "~/lib/retry-policy";
import { runWithSqliteBusyRetry } from "~/lib/sqlite/sqlite-busy-retry";
import { tryParseJsonUnknown } from "~/lib/core/json-parse";
import type { DbExecutor } from "./repository-executor-types";
import {
  parseRemoteModelAdaptersDoc,
  type RemoteModelAdaptersDoc,
} from "~/lib/workshop/remote-model-adapter";

// ── 远端独立模型仓储（option C：远端模型独立成表，不与本地 ollama 候选混存）──

/**
 * 远端清单「整份覆盖」的语句体：读（继承来源）+ 删 + 批量 upsert，**自己不碰事务**。
 *
 * 为什么把这段从 `replaceAll` 的事务回调里搬出来（ISSUE #2592）：跨两张表的那次保存
 * 需要在**同一个** executor 上做这件事，而事务只能开一层（SQLite 在嵌套 `begin` 上
 * 直接报错）。留在原处当回调体，`saveLlmSettings` 就只能重抄这四十行 —— 重抄的那一份
 * 会漂，而漂的形态正是 #2586 已经修掉的那个半态。
 *
 * 事务归属由调用方决定，这里两条都不做：既不 `db.transaction(`，也不套重试预算
 * （`replaceAll` 与 `saveLlmSettings` 各按自己的范围开一次带重试的事务）。
 */
export async function syncRemoteModels(
  exec: DbExecutor,
  entries: ReadonlyArray<RemoteModelEntry>,
): Promise<void> {
  /* 既有行在这里取：`workshopAdapters` 与 `apiKey` 都要从它继承。这个接口是
   * 「整份覆盖」，而调用点（设置页保存）手里的清单来自 `getConfigForClient` ——
   * 那份是**脱敏过的**（条目不带 apiKey）。把「没带」读成「用户要清空」，就是
   * 台账 A11：原样保存一次设置，所有远端模型的密钥没了。
   * 读放在事务**内**而不是让调用方在事务外先取一份快照：那份快照可以被另一次保存
   * 插队改掉，那时这里会按一份已经不存在的状态去继承（#2586 的期望 1 明确
   * 不许「只把两条写塞进事务、读仍留在外面」）。 */
  const rows = await exec.select().from(remoteModel).orderBy(remoteModel.createdAt);
  /* #3501：整份清单保存只管**历史遗留行**（providerId IS NULL）。挂在供应商下的
   * 模型由供应商页各自维护，整份覆盖读不到它们、也不许删它们 —— 否则设置页保存
   * 一次别的设置，用户配好的供应商模型就整批消失。 */
  const legacyRows = rows.filter((r) => r.providerId === null);
  const providerNames = new Set(rows.filter((r) => r.providerId !== null).map((r) => r.name));
  const keyByName = new Map(legacyRows.map((r) => [r.name, r.apiKey ?? null]));
  const seen = new Set<string>();
  const cleaned: Array<{
    apiKey: string | null;
    baseUrl: string | null;
    kind: string;
    name: string;
  }> = [];
  for (const e of entries) {
    const name = e.name.trim();
    /* 供应商模型的同名条目一律不在这里写：那条连接参数属于供应商，不该被
     * 一份「本地候选 + 遗留远端」的清单覆盖。 */
    if (!name || seen.has(name) || providerNames.has(name)) {
      continue;
    }
    seen.add(name);
    /* `apiKey` 的三态（与 `~/lib/llm/types` 的 `normalizeEntryApiKey` 同一语义）：
     *   · `undefined`（缺键）→ 继承库里那把，不二次加密、也不清空；
     *   · `null` / 空串 / 全空白 → 用户显式清空；
     *   · 非空串 → 加密后写入。加密这一步 `llmConfig` 那条路径一直有做，而这里
     *     此前直接落明文 —— `db.sqlite` 会被 `next build` 整份复制进 standalone
     *     产物（硬规则 17），明文密钥就是这么跟着桌包分发的。读取侧
     *     `decryptLlmKey` 对历史明文值原样透传，所以老数据不受影响。 */
    const apiKey =
      e.apiKey === undefined
        ? (keyByName.get(name) ?? null)
        : e.apiKey === null || e.apiKey.trim() === ""
          ? null
          : encryptLlmKey(e.apiKey.trim());
    /* trim 后空串与缺省同义 = 清空（与 apiKey 的三态语义一致） */
    cleaned.push({
      name,
      baseUrl: e.baseUrl?.trim() !== undefined && e.baseUrl.trim() !== "" ? e.baseUrl.trim() : null,
      apiKey,
      kind: e.kind ?? "chat",
    });
  }
  const removed = legacyRows.filter((r) => !seen.has(r.name));
  if (removed.length > 0) {
    await exec.delete(remoteModel).where(
      inArray(
        remoteModel.name,
        removed.map((r) => r.name),
      ),
    );
  }
  if (cleaned.length > 0) {
    /* 单条语句批量 upsert（P2：替代原先循环内逐条 update/insert）。
     * 以唯一索引 remoteModel_name_uniq 为冲突目标：已存在则更新、不存在则插入；
     * workshopAdapters 从既有行继承（本接口不覆盖它）。 */
    const adaptersByName = new Map(rows.map((r) => [r.name, r.workshopAdapters]));
    await exec
      .insert(remoteModel)
      .values(
        cleaned.map((e) => ({
          name: e.name,
          baseUrl: e.baseUrl,
          apiKey: e.apiKey,
          kind: e.kind,
          workshopAdapters: adaptersByName.get(e.name) ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: remoteModel.name,
        set: {
          baseUrl: sql`excluded.baseUrl`,
          apiKey: sql`excluded.apiKey`,
          kind: sql`excluded.kind`,
          workshopAdapters: sql`excluded.workshopAdapters`,
          updatedAt: new Date(),
        },
      });
  }
}

/** 远端模型行的读侧解密：`apiKey` 密文 → 明文（历史明文由 `decryptLlmKey` 原样透传）。 */
function decryptRemoteRow(row: RemoteModel): RemoteModel {
  return { ...row, apiKey: decryptLlmKey(row.apiKey) };
}

function normalizeRemoteModelBase(input: RemoteModelInput): {
  apiFormat: string | null;
  baseUrl: string | null;
  extraBody: string | null;
  name: string;
} {
  const name = input.name.trim();
  if (name === "") {
    throw new Error("模型名称不能为空");
  }
  const baseUrl = input.baseUrl?.trim() ? input.baseUrl.trim() : null;
  /* 格式是模型级配置：非法值折成 null = 跟随供应商，不在写侧猜一个格式
   * （猜错的表现是「请求发到了一个不存在的端点」，比回落更难查）。 */
  const apiFormat = isLlmApiFormat(input.apiFormat) ? input.apiFormat : null;
  const extraBody =
    typeof input.extraBody === "string" && input.extraBody.trim() !== ""
      ? input.extraBody.trim()
      : null;
  return { name, baseUrl, apiFormat, extraBody };
}

function remoteModelDefaultColumns(
  input: RemoteModelInput,
  rowId: string,
): Pick<
  typeof remoteModel.$inferInsert,
  | "capabilities"
  | "contextWindow"
  | "enabled"
  | "inputTypes"
  | "kind"
  | "maxOutputTokens"
  | "outputTypes"
  | "reasoningLevels"
  | "reasoningParamMapping"
  | "smartConfig"
> {
  return {
    kind: input.kind ?? "chat",
    enabled: input.enabled ?? true,
    contextWindow: input.contextWindow ?? null,
    maxOutputTokens: input.maxOutputTokens ?? null,
    inputTypes: parseNullableJsonColumn("remoteModel.inputTypes", input.inputTypes ?? null, rowId),
    outputTypes: parseNullableJsonColumn(
      "remoteModel.outputTypes",
      input.outputTypes ?? null,
      rowId,
    ),
    capabilities: parseNullableJsonColumn(
      "remoteModel.capabilities",
      input.capabilities ?? null,
      rowId,
    ),
    reasoningLevels: parseNullableJsonColumn(
      "remoteModel.reasoningLevels",
      input.reasoningLevels ?? null,
      rowId,
    ),
    reasoningParamMapping: parseOptionalJsonColumn(
      "remoteModel.reasoningParamMapping",
      input.reasoningParamMapping ?? null,
      rowId,
    ),
    smartConfig: input.smartConfig ?? true,
  };
}

export class RemoteModelRepository {
  /** 全部远端模型，按创建先后排序（配置视图稳定顺序）。读侧解密独立 apiKey
   *  （#3509：此前只在写侧加密，读侧把密文当密钥发给上游）。 */
  async list(): Promise<Array<RemoteModel>> {
    const rows = await db.select().from(remoteModel).orderBy(remoteModel.createdAt);
    return rows.map(decryptRemoteRow);
  }

  /** 预置模型补种（ISSUE #5660）：只插入缺行，撞 id / 名字唯一索引时静默不动。
   *  返回是否真的插入了新行（调用方据此决定要不要把 id/name 记入本轮已存在集合）。
   *  `apiKey` 不在这里写：预置模型不带密钥，供应商级密钥由用户配置。 */
  async insertBuiltIn(input: {
    apiFormat: string | null;
    capabilities: Array<string> | null;
    contextWindow: number | null;
    enabled: boolean;
    id: string;
    inputTypes: Array<string> | null;
    kind: string;
    maxOutputTokens: number | null;
    name: string;
    outputTypes: Array<string> | null;
    providerId: string;
    reasoningLevels: Array<string> | null;
    reasoningParamMapping: unknown;
  }): Promise<boolean> {
    const rows = await db
      .insert(remoteModel)
      .values({
        id: input.id,
        providerId: input.providerId,
        name: input.name,
        kind: input.kind,
        apiFormat: input.apiFormat,
        contextWindow: input.contextWindow,
        maxOutputTokens: input.maxOutputTokens,
        inputTypes: parseNullableJsonColumn("remoteModel.inputTypes", input.inputTypes, input.id),
        outputTypes: parseNullableJsonColumn(
          "remoteModel.outputTypes",
          input.outputTypes,
          input.id,
        ),
        capabilities: parseNullableJsonColumn(
          "remoteModel.capabilities",
          input.capabilities,
          input.id,
        ),
        reasoningLevels: parseNullableJsonColumn(
          "remoteModel.reasoningLevels",
          input.reasoningLevels,
          input.id,
        ),
        reasoningParamMapping: parseOptionalJsonColumn(
          "remoteModel.reasoningParamMapping",
          input.reasoningParamMapping,
          input.id,
        ),
        enabled: input.enabled,
        smartConfig: true,
      })
      .onConflictDoNothing()
      .returning({ id: remoteModel.id });
    return rows.length > 0;
  }

  /** 按名查找单个远端模型；不存在返回 null（apiKey 已解密）。 */
  async findByName(name: string): Promise<RemoteModel | null> {
    const rows = await db.select().from(remoteModel).where(eq(remoteModel.name, name)).limit(1);
    return rows[0] ? decryptRemoteRow(rows[0]) : null;
  }

  /**
   * 以给定条目列表为远端模型的最终态做全量同步（去重键=name）：
   *   已存在 name → 更新 baseUrl / kind / apiKey；新 name → 插入；
   *   库里存在但本次未给出 → 删除。
   * 设置页保存整份远端清单时调用，保证服务端只认这一份真相。
   * ⚠️ `apiKey` 是**三态**的（缺键 = 继承既有、`null`/空 = 清空、非空串 = 写入新值），
   *   `workshopAdapters` 一律从既有行继承 —— 见 `syncRemoteModels` 里的注释与台账 A11。
   * 读、删、写三条语句在同一个事务内（`BEGIN IMMEDIATE`）：这份「整份覆盖」中途
   * 失败必须整体回滚，否则未给出的行已删而新清单没落库，用户会丢整份配置与其中的密钥。
   *
   * 这条链自己开事务 ⇒ 它**不能**被用在别人的事务里（SQLite 不许嵌套 `begin`）。
   * 设置页那条跨两张表的保存走 `saveLlmSettings`，它直接复用 `syncRemoteModels`
   * 那一份语句体、把事务开在更大的范围上 —— 两个入口共用实现，不各写一份。
   */
  async replaceAll(entries: ReadonlyArray<RemoteModelEntry>): Promise<Array<RemoteModel>> {
    /* 运行时这一侧要带写锁的事务（ISSUE #3171）：生产已从 `drizzle-orm/libsql`
     * 换成 `drizzle-orm/sqlite-proxy`（node:sqlite 单连接），proxy 会话会把第二个
     * 参数拼进 `begin`，所以这里显式给 `immediate`（= `BEGIN IMMEDIATE`）；不传就
     * 退回默认的 deferred，撞锁时是「先读后写」才失败，晚了半拍。测试宿主
     * （`tests/helpers/test-db.ts`）也是 sqlite-proxy，两侧同形。
     *
     * 旧注释里那句「测试基建跑 better-sqlite3（同步驱动）不接受 async 事务回调」描述的是
     * 换宿主之前的形状，那是**测试的形状、不是生产的约束**；测试宿主现在也接得住 async
     * 回调了（见 `tests/helpers/test-db.ts` 文件头），所以这条通道没有理由继续空着。 */
    await runWithSqliteBusyRetry(
      () => db.transaction(async (tx) => syncRemoteModels(tx, entries), { behavior: "immediate" }),
      { policy: SETTINGS_DB_WRITE },
    );
    return this.list();
  }

  /** 读取某条远端模型的工坊适配器存档（模型级 envelope，ISSUE #3622；
   *  兼容旧版裸数组形状。未配置 / 模型不存在返回空档）。 */
  async getWorkshopAdaptersDoc(name: string): Promise<RemoteModelAdaptersDoc> {
    const row = await this.findByName(name);
    if (!row) {
      return { endpointPath: "", adapters: [] };
    }
    return parseAdaptersDocJson(row.workshopAdapters);
  }

  /** 保存某条远端模型的工坊适配器存档（整份覆盖）。模型不存在时静默不动。 */
  async saveWorkshopAdaptersDoc(
    name: string,
    doc: RemoteModelAdaptersDoc,
  ): Promise<RemoteModelAdaptersDoc> {
    const row = await this.findByName(name);
    if (!row) {
      return doc;
    }
    await db
      .update(remoteModel)
      .set({
        workshopAdapters: JSON.stringify(doc),
        updatedAt: new Date(),
      })
      .where(eq(remoteModel.id, row.id));
    return doc;
  }

  /** 新建 / 更新一条供应商下的模型（#3501）。
   *  `apiKey` 三态与 `syncRemoteModels` 同一语义：缺键 = 不动既有、`null`/空白 = 清空、
   *  非空串 = 加密后写入。
   *  `opts.workshopAdapters`（#4232）：调用方要把端点存档与模型行**同一条语句**落库时
   *  传入合并好的整份 doc（省略 = 不动既有列）。原先路由器两段独立提交，第二段失败时
   *  模型行已是新值、endpointPath 存档仍旧值（§08 8.12② 的失败窗口）。 */
  async saveModel(
    input: RemoteModelInput,
    opts?: { workshopAdapters?: RemoteModelAdaptersDoc },
  ): Promise<RemoteModel> {
    const { name, baseUrl, apiFormat, extraBody } = normalizeRemoteModelBase(input);
    const values = {
      providerId: input.providerId,
      ...remoteModelDefaultColumns(input, input.id ?? name),
      name,
      baseUrl,
      apiFormat,
      extraBody,
    };
    if (input.id !== undefined) {
      const patch: Partial<typeof remoteModel.$inferInsert> = { ...values, updatedAt: new Date() };
      if (opts?.workshopAdapters !== undefined) {
        patch.workshopAdapters = JSON.stringify(opts.workshopAdapters);
      }
      if (input.apiKey !== undefined) {
        patch.apiKey =
          input.apiKey === null || input.apiKey.trim() === ""
            ? null
            : encryptLlmKey(input.apiKey.trim());
      }
      try {
        const rows = await db
          .update(remoteModel)
          .set(patch)
          .where(eq(remoteModel.id, input.id))
          .returning();
        return decryptRemoteRow(firstRowOfExisting(rows, `模型不存在: ${input.id}`));
      } catch (error) {
        /* 改名撞 `remoteModel_name_uniq`（ISSUE #3866）：转成可读的冲突错误。 */
        if (isSqliteUniqueViolation(error)) {
          throw new AppError(`模型名称已被使用：${name}`, "conflict.model_name", 409);
        }
        throw error;
      }
    }
    /* 新建（ISSUE #3866）：并发/重名建同名模型时，捕获唯一冲突转成可读的 409
     * 冲突错误，不再漏裸 500（「重名当场拒绝」语义不变，见 repository.test.ts）。 */
    try {
      const rows = await db
        .insert(remoteModel)
        .values({
          ...values,
          ...(opts?.workshopAdapters === undefined
            ? {}
            : { workshopAdapters: JSON.stringify(opts.workshopAdapters) }),
          apiKey: encryptLlmKey(input.apiKey?.trim() ? input.apiKey.trim() : null),
        })
        .returning();
      return decryptRemoteRow(firstRowRequired(rows, "模型写入"));
    } catch (error) {
      if (isSqliteUniqueViolation(error)) {
        throw new AppError(`模型名称已被使用：${name}`, "conflict.model_name", 409);
      }
      throw error;
    }
  }

  /** 删除一条模型（供应商页的行内删除）。 */
  async deleteModel(id: string): Promise<void> {
    await db.delete(remoteModel).where(eq(remoteModel.id, id));
  }

  /** 启用 / 停用一条模型（停用的模型不下发给工坊下拉）。 */
  async setEnabled(id: string, enabled: boolean): Promise<RemoteModel> {
    const rows = await db
      .update(remoteModel)
      .set({ enabled, updatedAt: new Date() })
      .where(eq(remoteModel.id, id))
      .returning();
    return decryptRemoteRow(firstRowOfExisting(rows, `模型不存在: ${id}`));
  }

  /** 把探测到的服务端模型目录落进该供应商名下（#3577「获取到的模型应该全部
   *  显示出来，默认关闭状态」）：
   *  · 已存在的名字**一行不动**（不重置启停、不覆盖任何已配字段）——目录同步
   *    是「补缺」，不是「整份覆盖」，反复点测试连接不能把用户启用过的模型又关掉；
   *  · 缺的名字插入为**停用**行（enabled=false），用途按名字推断（video/image
   *    关键词），窗口 / 能力留空由「智能配置」在编辑时补；
   *  · 同名行已挂在**别的供应商**下也跳过（name 全局唯一索引，撞了就跳）。
   *  单语句 `onConflictDoNothing` + returning（ISSUE #3835）：注释自述「反复点
   *  测试连接不能重复」—— 先查后插在并发点按下会同抢 `remoteModel_name_uniq`
   *  让后到者 500；现在重复执行成功且无害，返回真正新插入的名字。 */
  async syncProviderCatalog(
    providerId: string,
    names: ReadonlyArray<string>,
  ): Promise<Array<string>> {
    const cleaned = [...new Set(names.map((n) => n.trim()).filter((n) => n !== ""))];
    if (cleaned.length === 0) {
      return [];
    }
    const inserted = await runWithSqliteBusyRetry(
      () =>
        db
          .insert(remoteModel)
          .values(
            cleaned.map((name) => ({
              name,
              providerId,
              apiFormat: null,
              kind: inferRemoteKindFromName(name),
              enabled: false,
              smartConfig: true,
            })),
          )
          .onConflictDoNothing()
          .returning({ name: remoteModel.name }),
      { policy: SETTINGS_DB_WRITE },
    );
    return inserted.map((r) => r.name);
  }
}

export type RemoteModelInput = {
  apiFormat?: string | null | undefined;
  apiKey?: string | null | undefined;
  baseUrl?: string | null | undefined;
  capabilities?: Array<string> | null | undefined;
  contextWindow?: number | null;
  enabled?: boolean;
  /** 额外请求体字段（#3626）：raw JSON 对象文本；空白串落 null。 */
  extraBody?: string | null;
  id?: string;
  inputTypes?: Array<string> | null;
  kind?: string;
  maxOutputTokens?: number | null;
  name: string;
  outputTypes?: Array<string> | null;
  providerId: string;
  reasoningLevels?: Array<string> | null;
  reasoningParamMapping?: unknown;
  smartConfig?: boolean;
};

/** 解析 `remoteModel.workshopAdapters` 的 JSON 文本（模型级 envelope，坏数据按空档处理）。
 *
 *  保留手写收窄（不迁 `JSON_COLUMN_SCHEMAS`）：这一列是普通 text，不是
 *  `mode: "json"` 列，登记表不覆盖；且坏数据这里刻意按「没有适配器」降级，
 *  与 JSON 列「按数据损坏抛出」是两种语义。 */
export function parseAdaptersDocJson(raw: string | null): RemoteModelAdaptersDoc {
  /* DB 读出的 JSON 列空串与 null 同义 = 没有数据 */
  if (raw === null || raw === "") {
    return { endpointPath: "", adapters: [] };
  }
  const parsed = tryParseJsonUnknown(raw);
  if (parsed === undefined) {
    return { endpointPath: "", adapters: [] };
  }
  return parseRemoteModelAdaptersDoc(parsed);
}

export const remoteModelRepository = new RemoteModelRepository();
