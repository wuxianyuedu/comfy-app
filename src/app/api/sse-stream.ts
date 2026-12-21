/**
 * 服务端推流（SSE）的公共边缘：帧头、心跳、关闭收尾。`/api/comfy/liveness` 与
 * `/api/comfy/queue/events` 曾各抄一份被 §12.12 判成孪生对。只做传输层，帧内容与
 * 订阅源由调用方注入。
 */

/** SSE 帧头：反代（若有）按 `X-Accel-Buffering` 关缓冲，否则帧会攒到连接关闭才到客户端。 */
const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/** 心跳间隔：远小于常见代理的 30–60s 空闲超时（超时被掐即客户端重连、界面刷屏）。 */
const HEARTBEAT_MS = 15_000;

/** 一条 SSE 流的写端：调用方只关心「发什么帧」，不关心「还能不能发」。 */
export type SseChannel = {
  /** 挂上退订函数：收尾时（关流 / 浏览器断开）由边缘替调用方调一次。 */
  onClose: (unsubscribe: () => void) => void;
  /** 发一帧 `data: <json>`。流已关则静默丢弃（不抛给调用方）。 */
  send: (payload: unknown) => void;
};

/**
 * 建一条 SSE 响应。`onOpen` 在流起来时被调用一次：发首帧、挂订阅源都在它里面。
 * 收尾（清心跳、退订、关流）只跑一次：`send`/心跳入队抛错与流自身 `cancel`（浏览器断开）
 * 三条路径收进同一个收尾函数，漏一条会让 15s 心跳在流关闭后继续跑。
 */
export function createSseResponse(onOpen: (channel: SseChannel) => void): Response {
  const encoder = new TextEncoder();
  /** 收尾函数：`cancel` 在流对象之外才知道，故用一格引用先兜住。 */
  let cleanup: () => void = () => undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let unsubscribe: () => void = () => undefined;

      const finish = (): void => {
        if (closed) {
          return;
        }
        closed = true;
        if (heartbeat !== null) {
          clearInterval(heartbeat);
        }
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* catch-ignore: 流已经关闭，忽略写帧失败不影响业务 */
        }
      };
      cleanup = finish;

      const enqueue = (text: string): void => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          finish();
        }
      };

      /* 注释行对 `EventSource.onmessage` 不可见，却能刷新内核的 TCP 空闲计时器。 */
      heartbeat = setInterval(() => {
        if (!closed) {
          enqueue(`: hb ${Date.now()}\n\n`);
        }
      }, HEARTBEAT_MS);

      onOpen({
        send: (payload) => {
          if (!closed) {
            enqueue(`data: ${JSON.stringify(payload)}\n\n`);
          }
        },
        onClose: (fn) => {
          unsubscribe = fn;
        },
      });
    },
    cancel() {
      /* 浏览器断开：`ReadableStream` 只认 `cancel`，不调 `start` 的返回值。 */
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
