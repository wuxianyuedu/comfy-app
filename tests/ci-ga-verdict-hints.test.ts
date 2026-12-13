/**
 * `scripts/ci/ci-ga-verdict-hints.mjs` 里那两枚**零覆盖**的出口。
 *
 * 其余八个「XX档」话术构造器由 `tests/ci-ga-verdict-readout.test.ts` 的主流程带着跑
 * （各有 3–7 处引用），而这两枚只在这里判：
 *
 *   · `buildNo` —— 本跑那一笔回调 build 的构建号。两处来源都认（`callbackSn` 优先、
 *     老字段 `sn` 兜底），**认不出就回空串**，调用方据此不印一个空号；
 *   · `makeRunWindowObserver` —— 轮询窗口里的两句「说一次」读数：这一行是不是**本跑期间
 *     出现的**（#6627，出现时机本身就是归属证据），以及这一行**写在本跑开跑之前**时提醒
 *     它可能是上一跑的结论（#6624）。`--json` 那一档一个字都不吐。
 */
import { describe, expect, it } from "vitest";

import { buildNo, makeRunWindowObserver } from "../scripts/ci/ci-ga-verdict-hints.mjs";

describe("buildNo：两处来源都认，认不出回空串", () => {
  it("`callbackSn` 优先于老的 `sn`", () => {
    expect(buildNo({ callbackSn: "cnb-a-1", sn: "cnb-b-2" })).toBe("cnb-a-1");
  });

  it("`callbackSn` 缺席 / 空白 ⇒ 退回 `sn`（老读数只有那一枚）", () => {
    expect(buildNo({ sn: "cnb-b-2" })).toBe("cnb-b-2");
    expect(buildNo({ callbackSn: "   ", sn: "cnb-b-2" })).toBe("cnb-b-2");
  });

  it("两处都没有 ⇒ 空串（调用方不印空号）", () => {
    expect(buildNo({})).toBe("");
    expect(buildNo({ callbackSn: "", sn: "" })).toBe("");
  });
});

describe("makeRunWindowObserver：两句「说一次」的读数", () => {
  const collector = () => {
    const lines: Array<string> = [];
    return { lines, log: (line: string) => lines.push(line) };
  };

  it("`emerged` 只念第一次（那是归属证据，重复念没有新信息）", () => {
    const { lines, log } = collector();
    const observe = makeRunWindowObserver({ log });
    observe({ emerged: true }, 0);
    observe({ emerged: true }, 0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("认定是本跑那一笔");
  });

  it("`stale` 在场时念三行，且只念一次；空值不念", () => {
    const { lines, log } = collector();
    const observe = makeRunWindowObserver({ log });
    observe({ stale: null }, 0);
    expect(lines).toHaveLength(0);

    observe({ stale: { at: "2026-12-13T04:00:00Z", sn: "cnb-x-1", state: "error" } }, 0);
    expect(lines).toHaveLength(3);
    expect(lines.join("\n")).toContain("上一跑");
    expect(lines.join("\n")).toContain("cnb-x-1");

    observe({ stale: { at: "2026-12-13T05:00:00Z", sn: "cnb-x-2", state: "success" } }, 0);
    expect(lines).toHaveLength(3);
  });

  it("`--json` 那一档一个字都不吐（机器读数只有一行）", () => {
    const { lines, log } = collector();
    const observe = makeRunWindowObserver({ json: true, log });
    observe(
      { emerged: true, stale: { at: "2026-12-13T04:00:00Z", sn: "cnb-x-1", state: "error" } },
      0,
    );
    expect(lines).toHaveLength(0);
  });

  it("读数把「行比本跑还老」的理由与出口都写出来（推一笔换 tip，别点重建）", () => {
    const { lines, log } = collector();
    const observe = makeRunWindowObserver({ log });
    observe({ stale: { at: "2026-12-13T04:00:00Z", sn: "cnb-x-1", state: "error" } }, 0);
    const text = lines.join("\n");
    expect(text).toContain("重新构建");
    expect(text).toContain("--rerun-ci");
    /* 缺的读数念成 (未标)，不留空档让人自己猜。 */
    const { lines: bare, log: bareLog } = collector();
    makeRunWindowObserver({ log: bareLog })({ stale: {} }, 0);
    expect(bare.join("\n")).toContain("(未标)");
  });
});
