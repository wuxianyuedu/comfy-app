/**
 * {@link fetchRangeToFile} 在子进程里跑的载荷 —— 独立成常量，理由与
 * `DOWNLOAD_PROBE_SCRIPT` 逐字相同（它本来就自足，留在函数里只会把「做什么」压过
 * 「怎么做」）。
 *
 * argv：`[1]` URL、`[2]` 目标文件、`[3]` 偏移、`[4]` 长度、`[5]` 超时、`[6]` 只要总长。
 */
export const FETCH_CHUNK_SCRIPT = `
  const { request } = require("node:https");
  const { request: httpRequest } = require("node:http");
  const fs = require("node:fs");
  const url = process.argv[1];
  const dest = process.argv[2];
  const offset = Number(process.argv[3]);
  const size = Number(process.argv[4]);
  const timeoutMs = Number(process.argv[5]);
  const probeOnly = process.argv[6] === "1";
  const fail = (why) => { process.stdout["write"]("ERR " + why); process.exit(0); };
  // 总长：优先取 content-range 的 "/<total>"（分片响应给的就是它），
  // 退回 content-length（整包响应）。
  const totalOf = (res) => {
    const cr = res.headers["content-range"];
    if (typeof cr === "string") {
      const m = /\\/(\\d+)\\s*$/.exec(cr);
      if (m) return Number(m[1]);
    }
    const cl = Number(res.headers["content-length"]);
    if (Number.isFinite(cl) && cl > 0) return cl;
    return null;
  };
  let settled = false;
  const done = (line) => { if (settled) return; settled = true; process.stdout["write"](line); process.exit(0); };
  let fd = null;
  if (!probeOnly) {
    try {
      fd = fs.openSync(dest, "a");
    } catch (e) { done("ERR 打不开目标文件：" + (e && e.message)); }
    if (settled) process.exit(0);
  }
  const send = url.startsWith("http:") ? httpRequest : request;
  const req = send(
    url,
    {
      method: "GET",
      headers: {
        Range: "bytes=" + offset + "-" + (offset + size - 1),
        "Accept-Encoding": "identity",
      },
      timeout: timeoutMs,
    },
    (res) => {
      const code = res.statusCode || 0;
      // 200（服务端不认 Range，回了整包）与 206 都算「能读」；其余交给上层判。
      if (probeOnly) {
        res.resume();
        res.on("end", () => {
          if (code >= 200 && code < 300) done("OK 0 " + (totalOf(res) ?? "null"));
          else done("ERR HTTP " + code);
        });
        res.on("error", (e) => done("ERR " + (e && e.message)));
        return;
      }
      if (code !== 200 && code !== 206) {
        res.resume();
        return done("ERR HTTP " + code);
      }
      let n = 0;
      let stop = false;
      res.on("data", (chunk) => {
        if (stop) return;
        // 只写这一次要的那一段：偏移对得上就整块写，偏移落在块里就切一刀。
        let start = offset + n;
        let take = chunk;
        if (offset > start) {
          const skip = offset - start;
          if (skip >= chunk.length) return;
          take = chunk.subarray(skip);
          start = offset;
        }
        const room = size - n;
        if (room <= 0) return;
        if (take.length > room) take = take.subarray(0, room);
        try {
          fs.writeSync(fd, take);
        } catch (e) {
          stop = true;
          return done("ERR 写盘失败：" + (e && e.message));
        }
        n += take.length;
        if (n >= size) {
          // 收到我要的那一段就收手（这一片不是「下载整包」）。
          stop = true;
          req.destroy();
          done("OK " + n + " " + (totalOf(res) ?? "null"));
        }
      });
      res.on("end", () => {
        if (stop) return;
        done(n > 0 ? "OK " + n + " " + (totalOf(res) ?? "null") : "ERR 这一片 0 字节");
      });
      res.on("error", (e) => { if (!stop) done("ERR " + (e && e.message)); });
    },
  );
  req.on("timeout", () => { req.destroy(); done("ERR 超时（" + timeoutMs + "ms 内这一片没走完）"); });
  req.on("error", (e) => done("ERR " + ((e && e.code) || "ERROR") + "：" + ((e && e.message) || "")));
  req.end();
`;
