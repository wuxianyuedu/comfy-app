/**
 * 一次 spawn 的命令行长预算（字符），`affected-launch-spawn` 与 `run-affected-tests` 共用。
 *
 * 为什么单独一份：`affected-launch-spawn.mjs` 要用它做 `planLaunches` 的默认值，
 * 而 `run-affected-tests.mjs` 经 `affected-launch-segments` 又回头 import spawn ——
 * 常量留在后者会让三份模块成环（`import/no-cycle`，ISSUE #6444 清账批）。
 * 只含一个数字与它的理由，谁 import 都不会再引出依赖。
 *
 * `CreateProcess` 的整条命令行上限是 32767，这里取 **24000**：留给 node 自身、
 * vitest 入口、`run --maxWorkers=4` 这些固定段的余量，也避免将来有人在
 * 外面再套一层 shell 时直接顶穿。数字本身不是判据，**「不丢用例」**才是 ——
 * `tests/affected-launch/（按 describe 组拆分的多份）` 判的是分块后并集等于输入且每块不超预算。
 */
export const SAFE_ARGV_BUDGET = 24_000;
