/**
 * `repository-user.ts` — User / LLM 配置 / 远端模型 / 供应商仓储（Drizzle 版）
 * @module core/repository-user — User / LLM 配置 / 远端模型 / 供应商仓储（Drizzle 版）
 *
 * 四个仓储各占一份文件（`max-classes-per-file`，ISSUE #6444）；这里是**唯一入口** ——
 * 调用方照旧 `from "~/lib/core/repository-user"`，不感知拆分。
 *
 * LlmConfig 是唯一存 API Key 的配置表。为避免密钥以明文落盘（本地 SQLite 可被直接读取），
 * 仓库在 `./repository-llm-config` 里对 DB 字节做 AES-256-GCM 加密：落库前加密、读取后解密，
 * 上层（getLLMConfig / 各 API 路由）拿到的始终是内存中的明文，DB 里只有密文。
 *
 * 写入范围：一次设置保存要动两张表（`remoteModel` 全量清单 ⇄ `llmConfig` 单例），事务由
 * `./repository-llm-settings` 的 `saveLlmSettings` 开一次并把 executor 传给两个方法 ——
 * 路由层不写库、也不自己 `db.transaction(`（口径见 `docs/standards/18-lib层规范.md` §18.10.1）。
 */
export * from "./repository-user-account";
export * from "./repository-llm-config";
export * from "./repository-llm-provider";
export * from "./repository-remote-model";
export * from "./repository-llm-settings";
