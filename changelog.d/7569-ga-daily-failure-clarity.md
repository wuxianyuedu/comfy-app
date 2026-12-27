## Changed

- 每日红单正文与旧单追加评论的首格 / 失败日志节补充清晰的定位信息：新增「失败原因（日志原话）」与 Playwright 失败用例摘要（去重用例数、含重试尝试数、spec 分布与最多失败 spec），关键行限定在失败 step 输出段内提取，过滤前序构建日志的裸文件清单与 chunk gzip 噪声，并只放最先出现的 3 条不重复 Playwright 失败样例；超时 step 会直接显示 `timed out after 45 minutes` 原话。
