## Changed

- 台账 C5 关闭：单包仓的 `pnpm-workspace.yaml` 不需要 `packages:` 字段（pnpm 12 缺该字段时
  把仓库根当唯一项目），`sharp` 那半已被 `check-allow-builds` 实扫否掉；同步从「未勾项承接单索引」移除。
