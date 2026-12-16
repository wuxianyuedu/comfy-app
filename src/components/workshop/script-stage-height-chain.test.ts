// 剧本内容区贴到窗口底部（ISSUE #6218）：正文区吃满剩余高度，不再靠
// `max-h-[calc(100vh-19rem)]` 那个魔法数兜版面。
//
// 现场：短剧本不溢出时，卡片底边停在文字末尾，滚动条（连同它的轨道）离窗口底部
// 还差三百多像素。根因是「高度链」断在几层自然高度的 div 上 —— 内层拿到的不是
// 「还剩多少高度」而是「内容有多高」，于是 `flex-1` 一次也没生效。
//
// 判据分两半（渲染档量不到布局，jsdom / happy-dom 的尺寸恒 0）：
// ① 源码档：链上每一层都写着「吃满剩余高度」的那几个类，且没人把 max-h 魔法数加回来；
// ② 渲染档：剧本段根节点与内层滚动区确实拿到了 flex-1 / min-h-0。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { stripComments } from "../../../tests/helpers/strip-comments";
import { WORKSHOP_STAGE_BODY_FAMILY } from "../../../tests/helpers/stage-body-family";

function readSource(name: string): string {
  return stripComments(readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8"));
}

describe("剧本内容区的高度链（ISSUE #6218）", () => {
  /* 拆件后按族读（#6444）：高度链跨「视图宿主 + 剧本段」两份，判据照旧一路核下去。 */
  const stageBody = WORKSHOP_STAGE_BODY_FAMILY.map((file) => readSource(file)).join("\n");
  const pipeline = readSource("WorkshopPipeline.tsx");
  const stageFrame = readSource("StageFrame.tsx");

  it("滚动层与网格都吃满剩余高度：内容区拿到的是「还剩多少」而不是「内容多高」", () => {
    /* 滚动层是整屏唯一那条滚动条的宿主，它必须是 flex 列 —— 否则里面的
       `flex-1` 没有可分配的剩余空间，下游全部退成内容高度。 */
    expect(pipeline).toContain('"flex min-h-0 flex-1 flex-col overflow-y-auto pb-6"');
    expect(pipeline).toContain('"grid min-h-0 flex-1 grid-cols-1 gap-5 p-6"');
  });

  it("阶段帧与段容器在链上，一路把剩余高度传下去", () => {
    expect(stageFrame).toContain('"flex h-full min-h-0 min-w-0 flex-col"');
    expect(stageBody).toContain('"flex min-h-0 flex-1 flex-col"');
  });

  it("剧本卡片吃满列高，正文区用 flex-1 而不是视口魔法数兜高度", () => {
    /* 魔法数 `max-h-[calc(100vh-19rem)]` 是这次要修的形态本身：它算的是「一屏减去
       顶栏 / 段头 / 工具栏」的总和，而那个和会随壳的工具栏、提示条、聚焦开关漂移 ——
       短剧本时卡片就停在了算出来的那个高度上。 */
    expect(stageBody).not.toContain("max-h-[calc(100vh-19rem)]");
    expect(stageBody).toContain(
      "border-border bg-surface flex h-full min-h-0 min-w-0 flex-col rounded-2xl border",
    );
    expect(stageBody).toContain("bg-bg/40 min-h-80 flex-1 p-6");
  });
});
