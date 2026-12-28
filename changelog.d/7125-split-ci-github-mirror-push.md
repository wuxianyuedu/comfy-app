## Changed

- 拆 `tests/ci-github-mirror-push.test.ts`（3603 行）—— 按 describe 组搬进 `tests/ci-github-mirror/` 下 10 份（最大 435 行）：纯函数（两段）/ PR 标题与上下文 / runMirror（三段）/ 推送后自证 / master 档 / 入口与 once 档 / 等托管机与 LFS 接线。用例体逐行搬移、不重排，**163 条用例数守恒**。其中 `纯函数`（811 行）、`runMirror`（1016 行）两个 describe 自身超 500，按 it 边界拆成多段并保留原名加「第 N 段」后缀。
- 共享夹具抽到 `tests/helpers/ci-mirror-push-fixtures.ts`：头部常量/helper 与两份 harness（`harnessPush` / `harnessMaster`，原先各住在一个 describe 里）。
- 拆文件会改变目录深度：两处 `path.resolve(import.meta.dirname, "..")` 与 `import.meta.dirname + ".."` 上溯各加一级（真进程回归与 `pr-gate.yml` 契约）；数据里的 `#` 号（`PR #3156`、`root/comfy-app#2649`、错误话术里的 `#5534`）改运行时拼接 `const HASH = "#"`。
