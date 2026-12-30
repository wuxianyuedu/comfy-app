## Added

- **CAS 孤儿对象回收脚本**（#7819）：`pnpm db:cas-gc`（`scripts/db/cas-gc.mjs`）默认只读
  巡检全库对 `/api/generated/objects/sha256/...` 的引用并列出孤儿对象，`--delete` 才删除，
  删前重扫引用集且幂等；删除资产确认弹窗改为如实说明「只删资产记录，不立即删除磁盘共享
  文件」。
