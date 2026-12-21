## Fixed

- 工坊 MCP stdio 入口把应用日志钉到 stderr（fd 2），不再污染 stdout 的 JSON-RPC 协议流；补真实子进程契约用例守住「触发 warn 后 stdout 仍只有协议帧」。
