## Changed

- CI 临时把两条镜像出口（`GitHub 镜像同步（自托管临时）` / `GitHub master 镜像（自托管临时）`）从平台池迁到自托管 win 节点：平台池核时配额耗尽时 Prepare 预冻结失败会导致镜像同步根本起不来、GA 也派不出去；改走不参与核时计费的自托管节点，并在 `.cnb.yml` 留平台池原形态回退留档。每格脚本按自托管 Windows 形态补 PowerShell UTF-8 前缀与 `ci-cp936-exit.mjs` 外壳，锁与 stage 名不变，出勤/失败立案读数不断档。同步更新 runner 形态、自托管编码与内部提示文案的判据及文档。自托管服务以 LocalSystem 运行、读不到开发机用户级代理，直连 GitHub 三次分别在 LFS batch / 核对 / 推送超时；临时镜像格脚本显式注入本机 dev-sidecar 代理与 CA 环境变量（Node fetch / git / git-lfs 三路），回退平台池时一并摘掉。
