## Fixed

- **依赖面清单收成唯一出处（`scripts/lib/dependency-face.mjs` 的 `DEPENDENCY_FACE`）**：
  此前「依赖面」在仓里被手抄四处、条目还不一致 —— `dependency-face.mjs` 三件、
  `ci-deps-face.mjs` 四件、`launcher-core/sync-attribution.mjs` 三件外加一条单列的
  `next.config.*` 正则、`.github/workflows/package-desktop.yml` 的 `paths` 与
  `tests/ci-ga-trigger-map.test.ts` 再各抄一遍。现在面本身带逐件理由（`declaration` /
  `build-config` 两类），另给两个子集：`DEPENDENCY_FACE_FILES`（整面四件）与
  `DEPENDENCY_DECLARATION_FILES`（声明三件）；`next.config.*` 的正则也从面里那一件派生。
  四个消费点改 import 子集（各自注释里点名取的是哪一份、为什么），`paths` 断言由用例
  从整面派生，不再手抄文件名。`affected-tests.mjs` 的宽面触发同样改取声明子集。
- `lib/dependency-face.mjs` 随 `launcher-core/sync-attribution.mjs` 进编排器的相对 import
  闭包 ⇒ 同批登记进 `standalone-private-inputs.mjs` 的 `RUNTIME_SCRIPTS` 与
  `check-standalone-contents.cjs` 的 `ALLOWED_SCRIPTS`（缺一份就是桌包重编排加载期
  `ERR_MODULE_NOT_FOUND`）。用例 `tests/dependency-face-single-source.test.ts` 钉住
  「四处都 import 唯一出处、不再手写清单」。
