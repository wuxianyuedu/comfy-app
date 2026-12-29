## Fixed

- gent:codefilm 按子命令校验旗标集合；数值旗标（--wait-seconds/--timeout/--target-shots）解析失败时返回参数错误，不再静默回退默认值；HTTP 失败在结构化输出中保留 tRPC 错误码。
