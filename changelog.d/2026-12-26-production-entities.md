## Changed

- **项目内场景与镜头独立表（FR-SR-03）**：`production.scenes` / `production.shots` 的条目拆入 `scene` / `shot` 独立表（带 `projectId` / `episodeId` / `sceneId` 外键与 `index` / `approved` / `status` 等列）；写路径双写 JSON 与实体行，新读面从实体表还原并在未回填项目回落旧 JSON；新增 `pnpm db:backfill-entities` 存量回填脚本，逐项目校验数量与字段一致；系列资产镜头模板可直接经 `seriesAsset.shotId` 引用 `shot` 行（引用而非拷贝），`task.shotId` / `filmShot.shotId` 改为指向 `shot.id` 的外键。
