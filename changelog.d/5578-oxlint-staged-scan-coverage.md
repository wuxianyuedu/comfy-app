## Fixed

- **已清零 oxlint 规则集暂存快检不再可能「没扫到却报绿」**（#5578）：本地 D0 的
  `--staged` 曾对新增文件判绿、平台全仓档才判出 3 处 `perfectionist` 排序违例。
  直接复跑同一份历史文件已能判红，故按**结构性缺口**加固：
  - 暂存输入面的扩展名过滤收成可单测的纯函数 `filterStagedSourcePaths`（新增 `.tsx`
    整文件进入扫描）；
  - 扫描后核对 `number_of_files` 与输入面份数：点名 N 份而 oxlint 只扫 M < N 份 ⇒
    按「没跑起来」退 2，不再把「没扫到的 0」当「0 命中」；
  - 补真实暂存索引回归用例：用 `GIT_INDEX_FILE` 临时索引暂存一份带排序违例的新文件，
    `--staged` 必须整文件判红；同时钉住探针配置真的挂上 `eslint-plugin-perfectionist`。
