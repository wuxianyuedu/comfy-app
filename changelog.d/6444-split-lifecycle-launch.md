## Changed

- **拆文件第八刀：`comfyui/lifecycle-launch.ts` 894 → 四份 + 入口**。
  - `lifecycle-launch-types.ts`（83 行）：`EnsureResult` / `LaunchHost` / `EnsureCtx` 三张契约
    - 两个保活节拍常量（三方共用的契约叶子，避免 `launch ⇄ keepalive-*` 导入环）。
  - `lifecycle-launch-cpu.ts`（97 行）：CPU 档位的两件施加。
  - `lifecycle-keepalive-launch.ts`（294 行）：保活模式拉起。
  - `lifecycle-keepalive-watch.ts`（121 行）：保活退出监督器（globalThis 单例）。
  - `lifecycle-launch.ts`（364 行）：`runEnsureLaunch` / `waitForExistingInstanceReady` /
    `launchBoundMode` / `probeChildReady`，公开面原样转出。

## Fixed

- `no-unnecessary-condition` **5 处归零**：三态超时先归一成 `const deadlineMs: number | null`；
  跨闭包的 `portConflict` 收进对象（`let x = false` 会被 TS 收窄成恒假）；
  外部设置文件的 `comfyuiPort / comfyuiExtraArgs` 两处 `??` 留守卫 + 理由。
- `max-lines` 1 条随拆分消失；`no-underscore-dangle` 3 处随 globalThis 键改路径
  （`lifecycle-launch.ts` → `lifecycle-keepalive-watch.ts`）。
- **`ui-primitives` P42**：新拆出的两份里手拼的错误文案前缀改用 `errorText(...)`
  （唯一出口，判据按「文件里用了出口」自动合规）。
- `if (childPid === undefined || childPid === null)` 保留双判：类型只写了 `undefined`，
  运行期 spawn 失败会给 `null`。

## Notes

- `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS` 补登
  `src/lib/comfyui/lifecycle-keepalive-launch.ts`：它顶层 `node:fs` / `node:path`，与入口
  `lifecycle-launch.ts` 同族（§18.4 第三类），拆出来不换声明形态。
- `tests/comfyui-cpu-limit-wiring.test.ts` 的源码形状判据改读**这一族四份**：拆开后
  「两条路径都真施加了 CPU 档位」横跨 `lifecycle-launch` / `-types` / `-cpu` /
  `-keepalive-launch`，判据本身不变，只是不再要求它们落在同一个文件里。
