## Changed

- **`max-classes-per-file` 余下 2 份仓储拆完（该规则 6 份全清，挂账 18 → 17 条）**。拆法同前一块：
  **一文件一类 + 入口原样转出**，调用方导入路径零改动。
  - `repository-film.ts` → `repository-film-project.ts`（`FilmRepository` + 日志互斥 / `FilmSummary`）、
    `repository-film-shot.ts`（`FilmShotRepository`），入口变 barrel。
  - `repository-user.ts` → `repository-user-account.ts`（`UserRepository`）、
    `repository-llm-config.ts`（`LlmConfigRepository` + 加解密小件 + `LlmConfigPatch`）、
    `repository-remote-model.ts`（`RemoteModelRepository` + `syncRemoteModels` +
    `parseAdaptersDocJson`）、`repository-llm-provider.ts`（`LlmProviderRepository` +
    `LlmProviderInput`）、`repository-llm-settings.ts`（跨两张表的 `saveLlmSettings` —— 它天然同时
    依赖两个仓储，留在任何一侧都会让另一侧反向依赖），入口变 barrel。
  - 拆分中撞到 `typescript/no-unnecessary-condition` 的一格：`item !== null` 在类型上不可能
    （`RawExtraModel = string | RemoteModelEntry`），但 DB 的 JSON 列里历史数据可能带 `null` 条目，
    而 `typeof null === "object"` 会漏过 object 判据、随后 `"apiKey" in null` 当场抛错 ——
    两处按「类型说不可能、运行期可能」留了**带理由的行内禁用**。
- 规则登记进「已清零规则集」闸（`ZERO_RULES` 58 → 59 条）。
- 用例：`src/lib/core/repository.test.ts` 91 条 + `src/lib/llm` 378 条照绿。
