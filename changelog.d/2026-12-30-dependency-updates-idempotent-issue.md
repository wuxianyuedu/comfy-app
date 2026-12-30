## Fixed

- 修复每周依赖升级候选 workflow 缺令牌或写 CNB 失败时反复新建失败单的问题：失败单按 `dependencies` 标签与标题前缀查重，已有 open 单时追加评论，不再重复建单；标题与正文根因按实际失败原因动态生成，不再写死「缺 CNB 侧令牌」。
- 依赖升级候选 workflow 支持推分支与开 PR 分用 `CNB_MIRROR_TOKEN`（`repo-code:rw`）与 `CNB_PULL_REQUEST_TOKEN`（`repo-pr:rw`，缺席时回落前者），并在提交时显式带固定 bot 身份以适配 GitHub 托管 runner；检出改为全量历史，避免 pre-commit 的来源锚判据在浅克隆上解析不出历史提交而红。
- 依赖升级候选每组从脚本启动时的基线切分支并直推 CNB 源库（GitHub 检出的 `origin` 是镜像仓）；改完 lockfile 后执行 `pnpm install --frozen-lockfile` 同步安装记录，让 pre-commit 的依赖新鲜度判据通过。
- 依赖升级候选更新 `package.json` 时按实际包名匹配 `npm:` 别名（保留别名与 `^`/`~` 前缀），避免把 `typescript` 别名误改成 `@typescript/native` 的目标版本。
- 依赖升级候选在改依赖前先切基线分支，避免上一组提交占着工作区导致 checkout 失败；重跑同日 workflow 时按 head 分支复用已有开放 PR；git 子进程与分支推送拆到独立模块，控制编排层文件长度。
