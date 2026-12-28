// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：reapCheckoutInstances。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import {
  decideReap,
  instanceReading,
  reapCheckoutInstances,
} from "../../scripts/ship/ship-reap.mjs";

describe("reapCheckoutInstances：只收 via port 那批，session 那一档不归它收", () => {
  type Live = { pids?: Array<number>; running?: boolean; via?: string | null };

  /** 「判据 + 执行者」的替身：`before` 是收尾那一格第一次读到的形状。 */
  function io(before: Live | null | Error, after: Live | null | Error, reapStatus = 0) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    let n = 0;
    const read = (_root: string): Promise<Live> => {
      const one = n++ === 0 ? before : after;
      if (one instanceof Error) {
        throw one;
      }
      if (one === null) {
        throw new Error("判据返回了空形状");
      }
      return Promise.resolve(one);
    };
    const run = (_cmd: string, args: Array<string>) => {
      calls.push(args.join(" "));
      return {
        status: reapStatus,
        stdout: `via taskkill /PID ${args[1]} /T /F`,
        stderr: "",
        error: null,
      };
    };
    return { read, run, calls, log };
  }

  const portLive = { running: true, pids: [4242], via: "port" };
  const sessionLive = { running: true, pids: [777, 778], via: "session" };
  const noneLive = { running: false, pids: [], via: null };

  it("判据答「无」⇒ 绿、且一次回收都不发", async () => {
    const f = io(noneLive, noneLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual([]);
    expect(f.log.join("\n")).toContain("没有需要收的");
  });

  it("via port：逐个发 reap-process.mjs，然后**独立回读**才算收干净", async () => {
    const f = io(portLive, noneLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual(["scripts/reap-process.mjs 4242"]);
    expect(f.log.join("\n")).toContain("已无在跑的应用实例");
  });

  it("关键负控制：via session ⇒ 不杀会话，也**不许**念成「没有需要收的」", async () => {
    const f = io(sessionLive, sessionLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
    const all = f.log.join("\n");
    expect(all).toContain("不是残留");
    // 关键的那一句：不许走到「无事可做」那条出口（它打的是一句把在跑的服务报成没东西可收的话）。
    expect(all).not.toContain("没有在跑的应用实例");
    // 出口要指到编排器自己的收尾路径，不然这一句只是拒绝。
    expect(all).toContain("dev-launcher.mjs");
  });

  it("decideReap 四态各给一个动作（判断与效应分家，这条边界不写在效应代码里）", () => {
    expect(decideReap(noneLive)).toEqual({
      act: "none",
      code: CODE.GREEN,
      pids: [],
      reason: "",
    });
    expect(decideReap(sessionLive).act).toBe("session");
    expect(decideReap(sessionLive).code).toBe(CODE.NOT_RUN);
    expect(decideReap(portLive)).toEqual({
      act: "port",
      code: null,
      pids: [4242],
      reason: "",
    });
    // running:true 却没 pid ⇒ 不猜、不按端口反查。
    const odd = decideReap({ running: true, pids: [], via: "port" });
    expect(odd.code).toBe(CODE.NOT_RUN);
    expect(odd.act).toBe("none");
  });

  it("负控制：回收全退 0 而回读说还在 ⇒ 红（退码不算结论）", async () => {
    const f = io(portLive, portLive);
    expect(
      await reapCheckoutInstances({
        root: "/tmp",
        log: (s) => f.log.push(s),
        run: f.run,
        read: f.read,
      }),
    ).toBe(CODE.RED);
  });

  it("负控制：归属判据本身抛错 ⇒ 2 且不发回收（读不出来 ≠ 没有残留）", async () => {
    const f = io(new Error("netstat 起不来"), noneLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
  });

  it("负控制：回读那一次抛错 ⇒ 2（收令发出去了，落没落不知道）", async () => {
    const f = io(portLive, new Error("第二次查询失败"));
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual(["scripts/reap-process.mjs 4242"]);
  });

  it("instanceReading：无 / 在场 / 读不出 / 矛盾形状各有一句实话", () => {
    expect(instanceReading(noneLive)).toBe("无");
    expect(instanceReading(portLive)).toContain("1 个（via port · pids 4242）");
    expect(instanceReading(sessionLive)).toContain("via session");
    expect(instanceReading(null)).toContain("没读到");
    expect(instanceReading({ running: false, pids: [7], via: "port" })).toContain("形状矛盾");
  });
});
