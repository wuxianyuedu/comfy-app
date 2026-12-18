/**
 * `scripts/ci/ci-ga-verdict-annotation.mjs` —— 归属绑定注解那一格的判据。
 *
 * 钉住五件最容易静默失效的事：
 *   ① 只认那四枚键，形状不对（不是数组 / 元素缺 `key`）一律当「没有」，不猜；
 *   ② 命中要求**两个**条件同时成立（同一笔回调 build + 时刻不早于本跑开跑）——
 *      只认「键存在」会把上一跑的绑定当成本跑的，那比没有证据更坏（假权威）；
 *   ③ `sn` 缺席不构成证据：只认严格相等，别拿「有人写过绑定」翻本跑的判决；
 *   ④ 问法：`Authorization: token …`（不是 Bearer）且必须带 `accept: application/json`
 *      —— 少后者平台回 406，而 406 是问法不对、不是读不到（规范 §13.5.33.15）；
 *   ⑤ 读不到 / 读失败 ⇒ 退回现状（不改判决），且**传输失败不落缓存**（一次抖动不能
 *      关掉整跑的升级出口），答了但没键 ⇒ 落缓存（那是稳定事实，反复问也不会变）；
 *   ⑥ `consult` 的降级面：只有**定案**才允许省掉自报身份链那一问，且降级动作要在日志里
 *      念得出来；缺席 / 旧绑定 / 矛盾一律 `decided=false`，旁证照旧跑（不许因降级把
 *      fail-closed 改严或改松）。
 */
import { describe, expect, it } from "vitest";

import {
  annotationsToMap,
  bindChannel,
  BIND_KEYS,
  classifyBind,
  readBind,
} from "../scripts/ci/ci-ga-verdict-annotation.mjs";

const SN = "cnb-7m3-1k9s35ftd";
const START_MS = 1_797_000_000_000;
const START_SEC = START_MS / 1000;

/** 一枚「本跑自己的」绑定键表（默认命中形）。 */
const bindMap = (over: Record<string, string> = {}) => ({
  "ga-at": String(START_SEC + 5),
  "ga-build": SN,
  ...over,
});

describe("annotationsToMap 只认那四枚键", () => {
  it("数组形状直接收；未知键与非绑定键丢掉", () => {
    const map = annotationsToMap([
      { key: "ga-build", value: SN },
      { key: "ci-github-mirror", value: "noise" },
    ]);
    expect(map).toEqual({ "ga-build": SN });
    expect(Object.keys(map)).not.toContain("ci-github-mirror");
  });

  it("信封形 `{data: [...]}` 也收（平台两种回法都见过）", () => {
    expect(annotationsToMap({ data: [{ key: "ga-pr", value: "6730" }] })).toEqual({
      "ga-pr": "6730",
    });
  });

  it("元素缺 value ⇒ 记空串而不是抛；缺 key ⇒ 丢条目", () => {
    const map = annotationsToMap([{ key: "ga-at" }, { value: SN }, null, 7]);
    expect(map).toEqual({ "ga-at": "" });
  });

  it("不是数组 / 干脆不是对象 ⇒ 空表（认不出形状不当成有绑定）", () => {
    expect(annotationsToMap("nope")).toEqual({});
    expect(annotationsToMap(null)).toEqual({});
    expect(annotationsToMap({ msg: "not an array" })).toEqual({});
    expect(BIND_KEYS).toEqual(["ga-build", "ga-at", "ga-raw", "ga-pr"]);
  });
});

describe("classifyBind 四形：命中要同时比 build 与时刻", () => {
  it("同一笔回调 + 时刻不早于开跑 ⇒ hit", () => {
    expect(classifyBind(bindMap(), { nowMs: START_MS, runStartMs: START_MS, sn: SN })).toEqual({
      at: START_SEC + 5,
      build: SN,
      cls: "hit",
    });
  });

  it("同一秒（`ga-at == 本跑开跑秒`）不算命中：边界算在保守那一侧", () => {
    /* 依据是写侧那两格的顺序（归属绑定写入 在 GA 结论判定 之前）⇒ `ga-at <= updated_at` 恒成立。
     * 上一跑的回调恰好在本跑开跑那一秒写注解，是唯一还能从 `>=` 缝里钻进来的形状；收紧成
     * 严格大于就关掉它。真撞上同秒的本跑回调，代价只是**不升级**、退回现状折 2。 */
    expect(
      classifyBind(bindMap({ "ga-at": String(START_SEC) }), {
        nowMs: START_MS,
        runStartMs: START_MS,
        sn: SN,
      }).cls,
    ).toBe("stale");
  });

  it("时刻早于本跑开跑 ⇒ stale（重建复用同一枚预合并 sha 那一形）", () => {
    const got = classifyBind(bindMap({ "ga-at": String(START_SEC - 60) }), {
      nowMs: START_MS,
      runStartMs: START_MS,
      sn: SN,
    });
    expect(got.cls).toBe("stale");
    expect(got.at).toBe(START_SEC - 60);
  });

  it("键在但是别的回调 build ⇒ other-build，不许拿来折本跑", () => {
    expect(classifyBind(bindMap({ "ga-build": "cnb-9zz-000000000" }), { sn: SN }).cls).toBe(
      "other-build",
    );
  });

  it("`sn` 缺席不构成证据：只认严格相等，不升级", () => {
    /* 这一形历史上写的是「sn 空 ⇒ 跳过 build 比对」⇒ 只要有人写过绑定就判命中，
     * 等于把假权威的门开着。现在没有可比对象 ⇒ other-build。 */
    expect(classifyBind(bindMap(), { sn: "" }).cls).toBe("other-build");
    expect(classifyBind({}, { sn: SN }).cls).toBe("absent");
  });

  it("缺 `ga-build` 或 `ga-at` 不是数 ⇒ absent（时刻缺读数记 0）", () => {
    expect(classifyBind({}, { sn: SN })).toEqual({ at: 0, build: "", cls: "absent" });
    expect(classifyBind({ "ga-build": SN, "ga-at": "not-a-number" }, { sn: SN }).cls).toBe(
      "absent",
    );
  });
});

describe("readBind 的问法与失败形状", () => {
  const base = {
    endpoint: "https://api.cnb.moon-read.local",
    repo: "moon-read/comfy-app-t3",
    sha: "abc123",
    token: "tk",
  };

  it("用 `token …` 而不是 Bearer，且一定带 accept: application/json", async () => {
    let seen: Record<string, unknown> = {};
    let url = "";
    const got = await readBind({
      ...base,
      fetchImpl: (u: string, init: { headers?: Record<string, string> }) => {
        url = u;
        seen = init.headers ?? {};
        return Promise.resolve({ json: () => Promise.resolve([]), status: 200 });
      },
    });
    expect(url).toContain("/-/git/commit-annotations/abc123");
    expect(seen.Authorization).toBe("token tk");
    expect(seen.Accept).toBe("application/json");
    expect(got).toEqual({ map: {}, status: 200 });
  });

  it("非 200 ⇒ 空表 + 状态码，并念一行「按没问到处理」", async () => {
    const lines: Array<string> = [];
    const got = await readBind({
      ...base,
      fetchImpl: () => Promise.resolve({ json: () => Promise.reject(new Error("x")), status: 406 }),
      log: (line: string) => lines.push(line),
    });
    expect(got.map).toEqual({});
    expect(got.status).toBe(406);
    expect(lines.join("\n")).toContain("HTTP 406");
    expect(lines.join("\n")).toContain("不改判决");
  });

  it("抛异常 ⇒ 状态 `error:<名字>`，不冒泡打断回读格", async () => {
    const lines: Array<string> = [];
    const got = await readBind({
      ...base,
      fetchImpl: () => Promise.reject(new Error("boom")),
      log: (line: string) => lines.push(line),
    });
    expect(got.status).toBe("error:Error");
    expect(got.map).toEqual({});
    expect(lines.join("\n")).toContain("读失败");
  });

  it("没 sha 或没令牌 ⇒ 一次网络都不发（status `skipped`）", async () => {
    let calls = 0;
    const fetchImpl = () => {
      calls += 1;
      return Promise.resolve({ json: () => Promise.resolve([]), status: 200 });
    };
    expect((await readBind({ ...base, fetchImpl, token: "" })).status).toBe("skipped");
    expect((await readBind({ ...base, fetchImpl, sha: "" })).status).toBe("skipped");
    expect(calls).toBe(0);
  });
});

describe("bindChannel：先问主证据、按 sn 只问一次，未定案则逐字退回旁证", () => {
  /** 造一枚通道：`fetch` 只回答 status 那一问以外的绑定注解。 */
  const channel = (payload: unknown, over: { http?: number; nowMs?: number } = {}) => {
    const lines: Array<string> = [];
    let calls = 0;
    const target = {
      endpoint: "https://api.cnb.moon-read.local",
      fetch: (_url: string, _init: unknown) => {
        calls += 1;
        return Promise.resolve({ json: () => Promise.resolve(payload), status: over.http ?? 200 });
      },
      log: (line: string) => lines.push(line),
      repo: "moon-read/comfy-app-t3",
      sha: "abc123",
      token: "tk",
    };
    const run = { now: () => over.nowMs ?? START_MS + 60_000, start: START_MS };
    return { calls: () => calls, lines, target, binding: bindChannel(target, run) };
  };

  /** 同一枚通道，但按机器档（`--json`）跑：散文应当一条都不发。 */
  const jsonChannel = (payload: unknown) => {
    const lines: Array<string> = [];
    const base = channel(payload);
    return {
      lines,
      binding: bindChannel(
        { ...base.target, log: (line: string) => lines.push(line) },
        { json: true, now: () => START_MS + 60_000, start: START_MS },
      ),
    };
  };

  it("命中 ⇒ 交回调用方给的 verdict，并念出「主证据 = 绑定注解」认下", async () => {
    const c = channel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(1);
    expect(c.lines.join("\n")).toContain("归属（主证据 = 绑定注解）认下");
  });

  it("旧绑定 ⇒ 退回 noFact，话术点名「上一跑」", async () => {
    const c = channel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC - 3600) },
    ]);
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(2);
    expect(c.lines.join("\n")).toContain("上一跑");
  });

  it("没绑定键 ⇒ noFact，但**要念**一行「由旁证兜底」（降级动作不许静默换锚）", async () => {
    const c = channel([]);
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(2);
    expect(c.lines.join("\n")).toContain("由旁证兜底");
  });

  it("传输失败也念兜底那一行（成因那行由 readBind 自己念，这里只说主证据没答成）", async () => {
    const c = channel({}, { http: 503 });
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(2);
    expect(c.lines.join("\n")).toContain("这一问没答成");
  });

  /* 主证据与那一行自己的旧行读数互斥 ⇒ 不认下。这不是假想的形状：写侧那两格的顺序保证
   * `ga-at <= updated_at`，所以「注解在本跑开窗之后、行却写于开窗之前」只能是仪器坏了。
   * 宁可退回兜底 —— 拿一个自相矛盾的读数翻掉本跑判决，比没有证据更坏。 */
  it("绑定命中、但那一行写于本跑开窗之前 ⇒ 不认下，并念出这处矛盾", async () => {
    const c = channel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    expect(await c.binding.resolve({ sn: SN, stale: { at: "2026-12-07T01:59:00Z" } }, 1, 2)).toBe(
      2,
    );
    expect(c.lines.join("\n")).toContain("互相矛盾");
  });

  it("同一 sn 只问一次：答过之后反复 resolve 不再发网络", async () => {
    const c = channel([]);
    await c.binding.resolve({ sn: SN }, 1, 2);
    await c.binding.resolve({ sn: SN }, 1, 2);
    await c.binding.resolve({ sn: SN }, 1, 2);
    expect(c.calls()).toBe(1);
  });

  it("传输失败至多重试 3 次，之后按「没有这条证据」落缓存（不再每轮询都问）", async () => {
    /* 不落缓存的初衷是「一次抖动不该关掉整跑的出口」；但真实预算是 70m / 20s 一轮，
     * 一条**持续**失败的端点会被问上两百多次 —— 那是拿兜底通道当轮询目标。取两者之间：
     * 允许三次，之后按稳定事实缓存。 */
    const c = channel({}, { http: 503 });
    const codes: Array<number> = [];
    for (let i = 0; i < 6; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- 重试上限只有「一次次顺序问」才判得出来；Promise.all 会一次问完，缓存那一档根本没被走到
      codes.push(await c.binding.resolve({ sn: SN }, 1, 2));
    }
    expect(codes).toEqual([2, 2, 2, 2, 2, 2]);
    expect(c.calls()).toBe(3);
  });

  it("`--json` 那一档：绑定命中也不掺散文，只交结论", async () => {
    const c = jsonChannel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(1);
    expect(c.lines).toEqual([]);
  });

  it("这行 status 连构建号都没有 ⇒ 一次都不问（没有可比的东西）", async () => {
    const c = channel([]);
    expect(await c.binding.resolve({ sn: "" }, 1, 2)).toBe(2);
    expect(c.calls()).toBe(0);
  });

  /* consult 是「先问绑定」那一步的出口：命中 ⇒ 调用方可以不发自报身份链那一问（候选一降级）。
   * 关键是**降级只在定案时成立** —— 缺席 / 旧绑定 / 矛盾都照旧走旁证，行为与降级前逐字相同。 */
  it("consult：命中 ⇒ decided，并念出「自报身份链这一问没发」（只念一次）", async () => {
    const c = channel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    expect(await c.binding.consult({ sn: SN })).toEqual({ cls: "hit", decided: true });
    await c.binding.consult({ sn: SN });
    expect(c.lines.filter((l) => l.includes("自报身份链这一问没发"))).toHaveLength(1);
  });

  it("consult：没绑定键 ⇒ decided=false（身份链照旧跑），且兜底那行照念", async () => {
    const c = channel([]);
    expect(await c.binding.consult({ sn: SN })).toEqual({ cls: "absent", decided: false });
    expect(c.lines.join("\n")).toContain("由旁证兜底");
  });

  it("consult：绑定命中但那一行写于开窗之前（矛盾）⇒ decided=false —— 保守支不许误伤旁证", async () => {
    const c = channel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    const asked = await c.binding.consult({ sn: SN, stale: { at: "2026-12-07T01:59:00Z" } });
    expect(asked.decided).toBe(false);
    expect(c.lines.join("\n")).toContain("互相矛盾");
    expect(c.lines.join("\n")).not.toContain("自报身份链这一问没发");
  });

  it("consult 之后 resolve 复用同一读数：同一 sn 全程只发一次网络", async () => {
    const c = channel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    await c.binding.consult({ sn: SN });
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(1);
    expect(await c.binding.resolve({ sn: SN }, 1, 2)).toBe(1);
    expect(c.calls()).toBe(1);
  });

  it("机器档（`--json`）consult 不掺散文，只给结论", async () => {
    const c = jsonChannel([
      { key: "ga-build", value: SN },
      { key: "ga-at", value: String(START_SEC + 5) },
    ]);
    expect(await c.binding.consult({ sn: SN })).toEqual({ cls: "hit", decided: true });
    expect(c.lines).toEqual([]);
  });
});
