## Changed

- **收拢「已有现成工具却自研」的两处明确重复**：
  - `src/lib/comfy/comfy-stats-client.ts`、`src/lib/feedback/feedback-contract.ts` 的手写 `typeof` / `isRecord` 逐字段判型改用 `zod` `safeParse` 守卫（保留原有导出类型与中文错误文案）；`feedbackValidationReason` 的分层用户文案保持原逻辑。
  - `src/lib/app-events.ts` 的 9 条轻量载荷守卫保持自研：其中 4 条是 `undefined` 纯信号、5 条是 2~3 字段最小形状，引 zod 反增依赖面与类型桥接成本，不算重复。
- **随机收口到既有出口**：`use-reference-library.ts` 出图种子改用 `~/lib/comfyui/random-seed` 的 `randomSeed()`（CSPRNG），`canvas-store.ts` 项目 ID 改用 `proj_${createId()}`（与服务端同前缀一致），`unique-id.ts` 的 `randomToken()` 由 `Math.random` 改为 `crypto.getRandomValues` + base36 拒绝采样。
- 其余「需引入新直接依赖 / 面广需逐一对拍」的候选（3 份 `globToRegExp`→picomatch、JSONC 剥离→jsonc-parser、argv→`node:util` `parseArgs`、版本比较→semver 等）另立单评估，本批不动。
