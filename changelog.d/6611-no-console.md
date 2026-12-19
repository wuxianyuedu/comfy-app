## Changed

- **`no-console` 整件清零**：命令行脚本 / 工具 / 测试类文件作为文件类例外；src 内非测试 45 处逐处
  写明理由（客户端日志口由 `LogProvider` 拦截，启动期保留 console），服务端模型目录同步改走 logger。
  挂账数据件删除、`ZERO_RULES` 补登。
