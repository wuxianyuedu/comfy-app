## Fixed

- 远端生图 / 上传入库幂等（#6063）：`createFromUrl` / `createFromUpload` 先按来源键（`sourceKey` = 来源标识 + 内容摘要，落在 `params.sourceKey`）在同归属内查重，命中既有行就返回 `duplicated: 1`，不再每次点击都先落一份重复文件。
- 远端图片不再「先整包 arrayBuffer 再判 20MB」（#6063）：新增 `readBoundedBuffer` 逐块累加、超限即经 `cancelBodyReader` 取消上游流，`content-length` 超限提前拒；无 body 时回落 `arrayBuffer` 并照样限流。
