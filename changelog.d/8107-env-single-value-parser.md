## Fixed

- 收敛 .env 单值解析：app-port 与 env-preflight 共用 parseEnvScalarValue / splitTrailingComment，引号 + 行尾注释与值内 # 的读数逐字一致
