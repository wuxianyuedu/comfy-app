import { NextResponse, type NextRequest } from "next/server";

/**
 * Proxy（Next 16 的 `middleware` 新名字）：本机单用户桌面应用，不做登录墙。
 *
 * - 本应用为本地 ComfyUI 桌面壳，无需登录即可使用全部界面功能：所有 tRPC 过程
 *   （authedProcedure）与 REST 路由在无会话时回退到 demo 用户（见
 *   src/server/api/trpc.ts 与 src/lib/auth-server.ts）。
 * - 登录页已移除（ISSUE #3827），此处不再对界面路由做登录重定向。
 * - /api/* 不在此拦截：鉴权由 tRPC protected/authed 过程与服务端
 *   getServerUser() / requireServerUser() 在各自路由内处理。
 *
 * **它还留着一条真活**：把老数据里 `/generated/**` 那种形状折进带闸门的
 * `/api/generated/**`（台账 A13），见下面 `proxy()` 里那段注释。
 *
 * 为什么文件叫 proxy 而不是 middleware：Next 16 起 `middleware` 约定名已废弃
 * （构建期固定打一条 deprecation 警告），`proxy.ts` 是它的继任约定，语义等价。
 * ⚠️ 而且**两个文件不能同时存在**：实测 Next 16.3.5 在 `next dev` 期抛
 * `Both middleware file and proxy file are detected` 的 unhandledRejection，
 * 结果是新加的那条**一个字都没生效**（静态文件照发）。加规则改这里，别再建
 * `src/middleware.ts`。
 *
 * 文件位置：必须在 `src/` 下与 `app/` 同级。放到 `app/` 里 Next 不会当成 proxy
 * 加载，只会静默失效——构建期不报错，真到要拦请求时才发现「根本没跑」。
 *
 * **运行时**：Next 16 起 proxy 默认、且只支持 **Node.js runtime**（`runtime` 段配置在
 * proxy 里会直接报错），本仓也没有任何 Edge 路由。所以本文件由
 * `src/instrumentation.ts` 的 `NEXT_RUNTIME === "nodejs"` 分支里的
 * `sentry.server.config.ts` 覆盖；`sentry.edge.config.ts` 已随「无 Edge 消费者」删除。
 */

/** 历史产物前缀：旧数据里那种「不带 `api/` 的产物 URL」的形状。 */
const ARTIFACT_STATIC_PREFIX = "/generated";

export function proxy(req: NextRequest) {
  /* 这条 rewrite 的职责变了，说清：产物根以前在 `public/generated/`，而 `public/**`
   * 由 Next **按静态文件直接发出**、不经过任何 route handler —— 于是把 URL 里的
   * `api/` 去掉就整条绕过，且绕得毫无动静（本机实测：同一份图静态形状 200、
   * 带闸形状 401）。那是一堵不存在的墙 —— 登录流程与那把闸今天都已移除，
   * 产物统一由 `/api/generated/**` 那一处路由送达（做法是路径穿越判据，
   * 不是按用户归属拦截）。
   *
   * 现在根搬到 `generated/`（`generatedRoot()`），静态通道**不存在了**：
   * `/generated/**` 不再对应磁盘上的真文件，这条 rewrite 因此从「安全上的必须」
   * 降级成「可用性上的兼容」—— 库里老行存的正是这种不带 `api/` 的形状
   * （`workshop/media-source.server.ts` 历史上两种形状都收），折进 `/api/generated/**`
   * 之后它们仍然答得出，而且**和别的形状过同一道闸**。
   *
   * 漏掉 matcher 条目时的表现也跟着变了：以前是「绕过闸门」（200 原图），
   * 现在是「这条路 404」——  fail 的方向从泄漏变成读不到，这是刻意的取舍：
   * 结构性地把旁路关掉之后，才允许这一层只负责兼容。
   *
   * 顺序上只有这一层在「文件系统（含 public）」之前：`next.config.js` 的
   * `rewrites()` 返回扁平数组时属于 `afterFiles`，实测压不过 `public/` 里的真文件
   * （当年 `/generated/hello.txt` 仍回静态字节）—— 那个形态在根搬走之后不再是
   * 安全问题，但仍然解释为什么这条做在 proxy 而不是配置层：这里只做 rewrite，
   * 不做鉴权（判决全在 `route.ts` 那一处，在这里再判一次就是 §12.12 的第二份实现，
   * 而 Edge 侧本来也读不到 Node 侧的库）。 */
  if (
    req.nextUrl.pathname === ARTIFACT_STATIC_PREFIX ||
    req.nextUrl.pathname.startsWith(`${ARTIFACT_STATIC_PREFIX}/`)
  ) {
    const url = req.nextUrl.clone();
    url.pathname = `/api${req.nextUrl.pathname}`;
    return NextResponse.rewrite(url);
  }

  return NextResponse.next();
}

export const config = {
  /* 第一条是原来那份「除内部资源与带点路径」的声明，保留它 = 保留「将来哪些路径
   * 要走代理」这个落点。第二、三条是产物前缀：注意**第一条匹配不到它们** ——
   * 它把带 `.` 的路径整个排除掉了（为了不动静态资源），而产物 URL 个个带扩展名。
   * 也就是说「proxy 里加了规则」与「规则真的跑到了」是两件事：漏掉后两条时
   * `proxy()` 里的判据一次都不会执行，而且不报错。
   * `/generated` 不带斜杠那条也要匹配：它会解析成产物根目录本身，交给 route 回 404，
   * 而不是在这里替它决定。 */
  /* `matcher` 由 Next 16 静态求值（extract-const-value 只认字面量节点）：用字符类 `[.]`
   * 匹配字面点，既不引入转义，也不用 `String.raw` 标签模板 —— 后者在该静态求值里判
   * unsupported，errorFromUnsupportedSegmentConfig 会让构建必红。 */
  matcher: ["/((?!_next|.*[.].*).*)", "/generated", "/generated/:path*"],
};
