## Fixed

- **资产库：项目档资产按项目隔离**（#7817）：`asset.list` / `folderTree` / `renameFolder`
  项目档缺 `projectId` 直接 `BAD_REQUEST`，不再把全部项目资产混在一起；项目档目录树与
  重命名只作用于所选项目，项目下拉列出全部非本地来源项目。
