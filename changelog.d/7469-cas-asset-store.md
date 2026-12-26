## Added

- 落地 FR-TM-06 内容寻址资产库：整文件 SHA-256 CAS（`generated/objects/sha256/<前两位>/<完整 sha256>`，逻辑地址 `/api/generated/objects/sha256/...`），写入走同目录临时文件 + `fsync` + `rename`，同哈希幂等复用且已有对象不覆盖；`asset-store.ts` 作为资产库 / 角色库 / 参考素材库 / 项目包导入的唯一入库入口，不再双写旧 `assets/<assetId>/` 目录；删除资产或角色肖像只删逻辑引用、不删共享 blob；`/api/generated/[...path]` 支持规范 CAS 地址并按文件头给无扩展名对象补 `Content-Type`。
- 项目包升 v2：`manifest.assets[]` 记录 `sha256` / `size`，`manifest.files[]` 覆盖 `project.json` / `production.json`，导出前自检并拒绝缺件、哈希 / 大小不符与未登记文件；兼容 v1 旧包导入时现算哈希；导入资产先入 CAS 再建引用，同素材跨项目导入只落一份对象且不覆盖原项目。
