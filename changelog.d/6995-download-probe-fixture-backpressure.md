## Fixed

- **test(ci): 下载根探测「收到第一批字节就收手」夹具改为按背压写入，消除 Windows 时序假红**：
  旧夹具用 `setInterval(0)` 无视 `res.write` 返回值持续排队 64 KiB，在 `close` 事件到达前
  可能先把几十 MiB 塞进服务端用户态缓冲区，导致 `written` 计量的是入队量；同一份正确实现
  （收到首块就 `res.destroy()`）在本地 Windows 也会偶发超过 8 MiB 阈值。夹具改为尊重背压
  逐块写，并按 close/finish 回报实际推进量：正确探测停在首块，把 body 读完的错误探测才会
  一路 drain 到完整 8 MiB；生产探测实现未改动。
