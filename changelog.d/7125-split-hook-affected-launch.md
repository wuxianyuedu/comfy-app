## Changed

- 拆 `tests/hook-affected-launch.test.ts`（2492 行）—— 受影响用例启动器那一族按 describe 组搬进 `tests/affected-launch/` 下 8 份文件（最大 447 行，全部 ≤500）：分块与负载自适应、超时指纹与整条判决链、并发兜底与显式全量档、隔离复跑面、按文件判决与日志预算、逐份用时与墙钟判点、墙钟上界，外加一份目录级卫生判据。用例体逐行搬移、不重排，129 条用例数守恒（其中「本文件不许出现没接住 stderr 的调用点」随「本文件」语义失效、改成扫整个目录的集合判据，仍是 1 条）。共享夹具（路径常量 / `captureStderr` / 合成清单 / 钩子 C 组体解析）抽到 `tests/helpers/affected-launch-fixtures.ts`，不在 8 份里各留一份。
- 固定结构守护清单（`scripts/affected-tests/fixed-structural-tests.mjs`）把原来那条单文件路径改成整目录 `tests/affected-launch/` —— 拆只是搬家、不是把判据分档，整族仍要每次跑；清单项作为 vitest 位置参数会收目录，存在性判据（`existsSync`）也认目录。相关脚本注释里的旧路径同步改成目录引用。
