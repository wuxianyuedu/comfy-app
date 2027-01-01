## Fixed

- 分享访问记账按「链接 + 动作」在 30s 窗口内去重：一次访问只写一条 `share_accessed`、只更新一次 `lastAccessedAt`，播放器按 Range 连发的分段请求不再重复记账
