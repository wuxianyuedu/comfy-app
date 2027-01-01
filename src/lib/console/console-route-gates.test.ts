/**
 * 回归护栏：`/api/console/run` 的**三道闸门与它们的顺序**（ISSUE #1327）。
 *
 * 为什么是源形态判据而不是请求级用例：这条路由能执行**任意本机命令**，而它的
 * 安全性完全由「三道闸是否按序生效」决定 —— 而这三道闸各自都好测
 * （`isLoopbackRequest` / `requireRequestUser` / `parseConsoleLine` 都有独立
 * 用例），**唯独它们在这份文件里的排列与「一个都不许省」**没有任何运行时用例
 * 抓得住：删掉回环检查之后，一个带着合法会话的请求照样 200，测起来一切正常。
 *
 * 这与 `tests/container-single-access.test.ts`（唯一装配点）、
 * `tests/film-resume-startup-point.test.ts`（唯一启动点）是同一类判据：
 * 被守的不是某段逻辑，而是**这份文件里那几行的存在与次序**。
 *
 * 正文里逐条说明「为什么必须是这个顺序」（顺序即成本：先便宜的后贵的）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { stripComments } from "../../../tests/helpers/strip-comments";

const ROOT = process.cwd();
const ROUTE = join(ROOT, "src/app/api/console/run/route.ts");
const source = readFileSync(ROUTE, "utf8");

/* 剥掉注释再判形态：注释里出现「allow」这类词不该被当成代码。
 * `{ trailing: true }` 是因为下面的判据全是 `not.toMatch`（「有没有留后门」），
 * 一段正在教人别这么写的行尾注释会把判据红在自己身上。
 * 旧形是**无锚**的行跳（`$` 都不写的字符类到行尾那种）—— 它会从字符串里的第一个
 * 双斜杠一路吃到行尾，于是被禁写法只要落在同一行引号之后，这一格永远看不见（ISSUE #2969）。 */
const code = stripComments(source, { trailing: true });

/** 某个片段的出现位置；-1 = 没出现。 */
const at = (needle: string) => code.indexOf(needle);

describe("/api/console/run 的准入闸", () => {
  it("① 监听地址闸在最前：非回环监听整条路由关掉，连请求头与会话都不看", () => {
    const listen = at("consoleListenGate(process.env[LISTEN_HOST_ENV_KEY])");
    const loopback = at("isLoopbackRequest(req.headers)");
    const auth = at("requireRequestUser()");
    expect(
      listen,
      "监听地址闸不见了 —— 非回环监听下 Host 头可被任意客户端伪造，回环闸拦不住远程执行",
    ).toBeGreaterThan(-1);
    expect(loopback).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(-1);
    // 顺序即成本：先判「这个服务有没有暴露出去」，再判请求头，最后才查会话。
    expect(listen).toBeLessThan(loopback);
    expect(loopback).toBeLessThan(auth);
    // 挡下时回 403（不是 401 —— 「不是本机」与「没登录」是两件事，
    // 混成一个状态码会让用户去查错方向）。
    expect(code).toContain("status: 403");
  });

  it("① 的第二层：请求头回环闸（DNS rebinding / 跨站那族）也在会话之前", () => {
    const loopback = at("isLoopbackRequest(req.headers)");
    const auth = at("requireRequestUser()");
    expect(loopback).toBeGreaterThan(-1);
    expect(loopback).toBeLessThan(auth);
  });

  it("② 会话闸在解析命令之前：未登录不进入命令解析", () => {
    const auth = at("requireRequestUser()");
    const readBody = at("readJsonRecord(req)");
    const parse = at("parseConsoleLine(");
    expect(auth).toBeGreaterThan(-1);
    expect(readBody).toBeGreaterThan(auth);
    expect(parse).toBeGreaterThan(readBody);
    // 未登录走与其余 REST 面**同一条** 401 信封（不自己拼一份）。
    expect(code).toContain("unauthorizedResponse()");
  });

  it("③ 入参闸：长度先于解析，解析不通过不许起进程", () => {
    const lengthCheck = at("MAX_COMMAND_CHARS");
    const parse = at("parseConsoleLine(");
    expect(lengthCheck).toBeGreaterThan(-1);
    expect(parse).toBeGreaterThan(-1);
    expect(lengthCheck).toBeLessThan(parse);
    // 解析失败即 400 返回，后面才轮到 `runner.run`。
    expect(code).toContain("status: 400");
    expect(at("runner.run(")).toBeGreaterThan(parse);
  });

  it("单槽：忙时 409 拒绝（而不是排队让用户以为点了没反应）", () => {
    expect(code).toContain("runner.busy()");
    expect(code).toContain("status: 409");
    expect(at("runner.busy()")).toBeLessThan(at("runner.run("));
  });

  it("断开即回收：cancel 里调 runner.cancel()，且用 cancelOnClose 判据避免重复杀", () => {
    expect(code).toContain("cancelOnClose");
    expect(code).toContain("runner.cancel()");
    /* 正常跑完（exit 帧已发）之后必须把 cancelOnClose 置 false —— 否则我们
     * 主动 close 流时还会去杀一次已经退出的 pid（失败路径上多一条噪声，
     * 且在「pid 被复用」的极端情况下会杀错进程）。 */
    expect(code).toMatch(/cancelOnClose\s*=\s*false/);
  });

  it("回路与其余流式路由同形：SSE 帧头与禁缓冲都写全", () => {
    expect(code).toContain("text/event-stream");
    expect(code).toContain("X-Accel-Buffering");
    expect(code).toContain("no-store");
  });

  it("预算常量只有一个出处（路由不许自己写死上限）", () => {
    expect(source).toContain("MAX_COMMAND_CHARS");
    expect(source).toContain("MAX_RUN_MS");
    // 路由里不得出现裸的数字上限（写死一处就会与界面/文档三处漂移）。
    expect(code).not.toMatch(/MAX_COMMAND_CHARS\s*=\s*\d/);
    expect(code).not.toMatch(/timeoutMs:\s*\d/);
  });
});
