/**
 * 独立工具台 · 跨平台入口（ISSUE #6293）。
 *
 * `package.json` 的 `toolbox` 脚本指向本文件：先装 tsx 的 ESM 钩子，再加载
 * `server.ts`。这样 §9.5 的跨平台侧有一个真实的 `.mjs` 入口（登记面要求
 * `.ps1` 与跨平台脚本成对出现），而服务端仍留在 TS 里 —— 与
 * `scripts/executor-host.mjs` 的 dev 形态同一手法。
 *
 * 参数原样透传：`process.argv` 不在这里改写，`server.ts` 的
 * `parseToolboxArgs(process.argv.slice(2))` 仍能看到 `--port` / `--open`。
 */
const { register } = await import("tsx/esm/api");
register();
await import("./server.ts");
