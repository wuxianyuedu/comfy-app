## Fixed

- **资产库：入库子目录路径统一校验**（#7821）：`createFromUpload` / `createFromTask` /
  `createFromUrl` 的 `subdir` 规范化预校验（每段非空、不能是 `.` / `..`、不含控制字符、
  单段 ≤60、总长 ≤120），非法路径返回可读 `BAD_REQUEST`；弹窗内同步预校验。
