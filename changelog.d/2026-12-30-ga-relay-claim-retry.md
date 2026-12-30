## Fixed

- GA 结论回传与日志附件上传在网络瞬时失败时增加有限重试，减少误判为未回传的情况
- GA relay 评论明确标注 merge_sha/head_sha 来源，ship 日志认领按 marker sha 或 head_sha 任一命中
