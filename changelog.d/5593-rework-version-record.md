## Added

- `reworkVersionRecord(plan)`：把 `ReworkPlan.versionInput` 摊成 `content-version-store.recordVersion` 入参的纯适配（`entityId/kind/parentVersion/reason/snapshot`）；未给 `newVersionId`→null；不写库、不覆盖原产物、不抹历史（#5593，#5506 子单）。
