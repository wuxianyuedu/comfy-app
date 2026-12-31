import { describe, expect, it } from "vitest";

import {
  MIRROR_STAGE_NAME,
  mirrorReadbackKind,
  mirrorReadbackLines,
} from "../scripts/ci/ci-build-mirror-readout.mjs";
import { mirrorReadbackExitReadout } from "../scripts/ship/ship-diagnose.mjs";

const NO_FACT = [
  "[mirror] L10 推送后回读重试预算用尽：已试 2 次、耗 60s（预算 60s）→ 按最后一次结果交账",
  "[mirror] L11 git ls-remote 超时（>24957 ms）：这一跳没拿到任何回话 —— 是没通，不是判出的红",
  "[mirror] 结论：exit 2 —— 回读没通（exit -1）⇒ 远端到没到没结论（测量缺失，可重试；不是判据红）",
  "[mirror] 小结（没结论（可重试；不是判据红））：wire=回读没通（没结论，可重试；…）｜LFS=通",
].join("\n");

describe("镜像格成因分型：回读没通（没结论）与判据红分开", () => {
  it("四类各认各的：回读没通 / 事实红 / 其它没结论 / 正文认不出", () => {
    expect(mirrorReadbackKind({ text: NO_FACT })).toBe("readback-no-fact");

    expect(
      mirrorReadbackKind({
        text: "[mirror] 结论：exit 1 —— 回读不符：remote=bbbb local=aaaa\n[mirror] 小结（判决）：…",
      }),
    ).toBe("fact-red");

    expect(
      mirrorReadbackKind({
        text: "[mirror] 结论：exit 2 —— 前提没落地（egress / 目标仓库 / 令牌三层之一）",
      }),
    ).toBe("other-no-fact");

    expect(mirrorReadbackKind({ text: "" })).toBe("unknown");
    expect(mirrorReadbackKind({ text: "   \n " })).toBe("unknown");
    expect(mirrorReadbackKind({ text: "Runner[orange] $ npm test" })).toBe("unknown");
  });

  it("回读没通那段明说不是内容判据红、不改代码、给 --rerun-ci 出口", () => {
    const text = mirrorReadbackLines({ kind: "readback-no-fact" }).join("\n");

    expect(text).toContain("回读没通");
    expect(text).toContain("不是内容判据红");
    expect(text).toContain("不是这次改动有问题");
    expect(text).toContain("不改代码");
    expect(text).toContain("pnpm ship --rerun-ci");
    expect(text).not.toContain("按上面 wire / LFS 结论处置");
  });

  it("事实红指回 wire / LFS；其它没结论只按原因处置；unknown 不出声", () => {
    const red = mirrorReadbackLines({ kind: "fact-red" }).join("\n");

    expect(red).toContain("事实红");
    expect(red).toContain("不是回读超时");
    expect(mirrorReadbackLines({ kind: "other-no-fact" }).join("\n")).toContain("没结论");
    expect(mirrorReadbackLines({ kind: "unknown" })).toEqual([]);
  });

  it("--diagnose 的读数只接 GitHub 镜像同步那一格，并在没正文时说「不猜」", () => {
    const got: Array<string> = [];

    mirrorReadbackExitReadout(
      { detail: { text: NO_FACT }, stage: { name: MIRROR_STAGE_NAME } },
      {
        log: (line: string) => {
          got.push(line);
        },
      },
    );

    const said = got.join("\n");

    expect(said).toContain("回读没通");
    expect(said).toContain("不是内容判据红");
    expect(said).toContain("pnpm ship --rerun-ci");

    const unrelated: Array<string> = [];

    mirrorReadbackExitReadout(
      { detail: { text: NO_FACT }, stage: { name: "单元测试" } },
      {
        log: (line: string) => {
          unrelated.push(line);
        },
      },
    );

    expect(unrelated).toEqual([]);

    const missing: Array<string> = [];

    mirrorReadbackExitReadout(
      { detail: null, stage: { name: MIRROR_STAGE_NAME } },
      {
        log: (line: string) => {
          missing.push(line);
        },
      },
    );

    expect(missing.join("\n")).toContain("分不出");
    expect(missing.join("\n")).toContain("不猜");
  });
});
