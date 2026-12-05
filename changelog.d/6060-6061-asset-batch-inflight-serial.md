## Fixed

- **资产库批量删除无 in-flight 门禁 + 批量动作 N 条并发（#6060 / #6061）**：`AssetLibrary` 批量删除 `ConfirmDialog` 传 `pending={removingMany}`、在飞 `onConfirm` no-op；`useAssetLibrary.confirmRemoveMany` 加 `useBusyAction` + `useReentrancyLock` 单飞 + **串行**逐条 + **逐条点名失败** + 结果条 `batchReport`（取代 `Promise.allSettled` 全并发、纯计数、无点名）；`use-asset-folders.moveAssets` 同样**串行** + 逐条点名 + `useReentrancyLock` + 不重复提交（桌面壳 SQLite 单写者，不 N 条 `asset.updateSubdir`/`asset.delete` + N 次 `fs.rm` 排队）。`AssetBatchBar` 结果条。同批用例（在飞 no-op / 串行顺序 / 单条失败不挡其余 + 点名）+ `docs/product/feature-specs.md` FR-AL-01 批量动作口径。
