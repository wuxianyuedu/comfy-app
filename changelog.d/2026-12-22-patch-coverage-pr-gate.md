## Added

- PR 档接上 patch coverage：GA `pr-gate.yml` 的受影响用例开启 `COMFY_PATCH_COVERAGE`，跑完以 `--lcov-dir coverage-patch --strict` 判红（阈值显式取 60，脚本不设默认）；无改动分母行时无需报告也放行，有改动行缺数据仍退 2。
- patch coverage 支持行内 `// coverage-exempt: <理由 ≥ 12 字>` 标记，计入「已解释」并在读数分开报。
- 覆盖率量程补齐 `src/server/**` 全部子域与 `src/app/api/**`（`scripts/gates/coverage/include.mjs`）；`src/components/**` 暂只保留既有逐文件门槛。
