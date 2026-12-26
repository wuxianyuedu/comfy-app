// 「夹具话术不许糊进报告」的调用点形状判据 —— 原住在拆开前的单文件末尾；拆文件后
// 「本文件」不再等于「全部用例」，所以判据换成扫整个 `tests/affected-launch/` 目录。
//
// 为什么要有读者：新用例忘了走 `captureStderr` 时没有断言会红，只有读报告的人把
// 「未校验 / 真红」当成真跑结论（平台 `cnb-n1j-1k5ct202i` 第 9 格就这样被读错）。
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = import.meta.dirname;
const FILES = readdirSync(DIR).filter((name) => name.endsWith(".test.ts"));

describe("stderr 抓取覆盖（拆文件后的集合判据）", () => {
  it("目录里没有任何调用点直接 await 这两个函数", () => {
    /* 针尖按**拼接**构造：把它整段写成字面量的话，这条断言会命中它自己（恒红 ——
     * 而恒红的判据比没有更坏，下一个人学到的动作是「先把它删掉」）。 */
    const leaky = new RegExp(`await\\s+(${["runChunk", "waitForLoadToSettle"].join("|")})\\(`);
    const sources = FILES.map((name) => ({
      name,
      text: readFileSync(path.join(DIR, name), "utf8"),
    }));
    expect(sources.length, "目录读不到用例文件 —— 路径变了？").toBeGreaterThan(3);
    expect(
      sources.some((source) => source.text.includes("runChunk(")),
      "整个目录都没提到 runChunk —— 判据失锚（调用点可能被搬走了）",
    ).toBe(true);
    const offenders = sources
      .filter((source) => leaky.test(source.text))
      .map((source) => source.name);
    expect(
      offenders,
      "有调用点没接住 stderr：它的判决话术会以「真跑的结论」的形态出现在报告里",
    ).toEqual([]);
  });
});
