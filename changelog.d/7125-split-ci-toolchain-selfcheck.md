## Changed

- 拆 `tests/ci-toolchain-selfcheck.test.ts`（2649 行）—— 工具链自证那一族按 describe 组搬进 `tests/ci-toolchain/` 下 8 份文件（最大 409 行，全部 ≤500）：Python 候选表与 engines.node / 缺件安装路径 / 浏览器安装命令行与执行入口 / pnpm 那一格与复验 / 退出码与下载失败读数 / 装过就不装与下载根 / 下载根 HEAD 探测 / 浏览器续传。用例体逐行搬移、不重排，**94 条用例数守恒**。
- 共享夹具抽到 `tests/helpers/ci-toolchain-fixtures.ts`：路径常量、三组动态模块绑定（browser-reach / browser / browser-fetch）、`read` / `norm` / `readEnginesNode` / `requireVersion` / `makeZip` / `crc32` / `candidatesInSource`，以及两个原先落在 describe 之间的顶层 helper（`silentPorts` / `firstStdoutMatch`）—— 不在 8 份里各留一份。
- 两处「本文件」自指判据改成扫整个目录（拆文件后「本文件」不再等于全部用例）：`installPython({…})` 调用点形状与 stderr 抓取覆盖同一套做法。
- 规范 13 章里 14 处指向旧单文件路径的引用同步改成目录引用。
