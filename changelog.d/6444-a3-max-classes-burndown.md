## Changed

- **`max-classes-per-file` 清 4/6 份**（挂账 6 → 2 份）。这条规则按文件记账，一份文件一处；
  这一轮拆的都是「一个文件两个类」的地方，公共入口一律保持原路径（调用方零改动）：
  - `src/lib/async-mutex.ts` → `async-mutex-core.ts`（`AsyncMutex`）+ `async-mutex-keyed.ts`
    （`KeyedAsyncMutex`，import 核心那份）+ 入口 re-export。两个拆件按「入口是顶层单例、
    拆件只被入口引用」登记进 `file-structure-rules.cjs` 的 `DOMAIN_EXEMPT`（R13）。
  - `src/lib/core/errors.ts` → `app-error.ts`（基类）+ `auth-error.ts` / `validation-error.ts` /
    `not-found-error.ts`（三个状态码子类）+ 入口 re-export，`normalizeError` / `toErrorEnvelope`
    留在入口。
  - `src/lib/comfy/comfy-liveness-client.test.ts`：`FakeEventSource` 搬进
    `tests/helpers/fake-event-source.ts`（与用例同寿的替身，语义一字不改）。
  - `src/lib/file-io.test.ts`：6 个「按用例就地定义」的 `FakeReader` 类收成一个工厂
    `installFakeReader({ read, result?, error? })`，用例只写结果差异。
- 余下 2 份（`repository-film.ts` / `repository-user.ts`）**刻意没动**：仓储族的拆分要连
  事务边界与共享私有件一起论证，留给单独一单，不塞进本批。
- 台账 §4.2 / §4.5 记本批进度。

## Verified

- `pnpm lint`（全仓 `--type-aware --deny-warnings`）exit 0；`check-file-structure` R1–R12 全过。
- `pnpm typecheck` 0；`repository.test.ts` / `file-io.test.ts` / `comfy-liveness-client.test.ts`
  等受影响用例全绿；挂账契约用例 6 条绿（名单与规则表仍一一对应）。
