import { describe, expect, it } from "vitest";

import { asRecord } from "~/lib/is-record";
import {
  collectPlaceholderTokens,
  numericParamNotes,
  substitutePlaceholders,
} from "./comfyui-template";

/* ── 占位替换的数值档语义（生图 / i2v 共用一份模板层，comfyui.test 留行为面）── */
describe("substitutePlaceholders 数值档", () => {
  it("{{seed}}/{{steps}}/{{cfg}}/{{checkpoint}} 等占位按值替换（整格数字保留 number）", () => {
    const genTemplate = {
      "3": {
        inputs: {
          cfg: "{{cfg}}",
          checkpoint: "{{checkpoint}}",
          height: "{{height}}",
          note: "seed={{seed}} w={{width}}",
          sampler: "{{samplerName}}",
          scheduler: "{{scheduler}}",
          seed: "{{seed}}",
          steps: "{{steps}}",
          width: "{{width}}",
        },
      },
    };
    const out = asRecord(
      substitutePlaceholders(genTemplate, {
        cfg: 5.5,
        checkpoint: "anime.safetensors",
        height: 1024,
        prompt: "p",
        samplerName: "euler_ancestral",
        scheduler: "normal",
        seed: 123_456,
        steps: 28,
        width: 768,
      }),
    )!;
    expect(asRecord(asRecord(out["3"])!["inputs"])).toEqual({
      cfg: 5.5,
      checkpoint: "anime.safetensors",
      height: 1024,
      note: "seed=123456 w=768",
      sampler: "euler_ancestral",
      scheduler: "normal",
      seed: 123_456,
      steps: 28,
      width: 768,
    });
  });

  it("视频数值档（{{duration}}/{{fps}}/{{frames}}）整格命中保留 number", () => {
    const numericTemplate = {
      "4": { class_type: "KSampler", inputs: { duration: "{{duration}}", fps: "{{fps}}" } },
      "5": {
        class_type: "EmptyVideoLatent",
        inputs: { frames: "{{frames}}", note: "f={{frames}}" },
      },
    };
    const out = asRecord(
      substitutePlaceholders(numericTemplate, { duration: 5, fps: 24, frames: 121, prompt: "p" }),
    )!;
    const inputs4 = asRecord(asRecord(out["4"])!["inputs"])!;
    expect(inputs4["duration"]).toBe(5);
    expect(inputs4["fps"]).toBe(24);
    const inputs5 = asRecord(asRecord(out["5"])!["inputs"])!;
    expect(inputs5["frames"]).toBe(121);
    expect(inputs5["note"]).toBe("f=121");
  });

  it("数值档缺省时占位符原样保留：不把 {{seed}} 替成空串打断 INT 控件", () => {
    const numericTemplate = { "4": { inputs: { duration: "{{duration}}", seed: "{{seed}}" } } };
    const out = asRecord(substitutePlaceholders(numericTemplate, { duration: 5, prompt: "p" }))!;
    const inputs4 = asRecord(asRecord(out["4"])!["inputs"])!;
    expect(inputs4["duration"]).toBe(5);
    expect(inputs4["seed"]).toBe("{{seed}}");
  });
});

describe("参数 ↔ 占位符对账（入参不被静默吞）", () => {
  it("collectPlaceholderTokens：字符串模板先解析再扫，命中全部 {{token}} 名", () => {
    const template = JSON.stringify({
      "1": { inputs: { prefix: "wf-{{duration}}-x", seed: "{{seed}}", text: "{{prompt}}" } },
    });
    expect([...collectPlaceholderTokens(template)].sort()).toEqual(["duration", "prompt", "seed"]);
  });

  it("给了参数但模板没有占位符 ⇒ 明说「不生效」", () => {
    const notes = numericParamNotes(collectPlaceholderTokens({ "1": { inputs: { a: "x" } } }), {
      duration: 5,
      seed: undefined,
    });
    expect(notes).toEqual([expect.stringContaining("模板没有 {{duration}}")]);
  });

  it("模板有占位符但没给参数 ⇒ 明说走模板默认；两边都有 ⇒ 不报", () => {
    const tokens = collectPlaceholderTokens({
      "1": { inputs: { d: "{{duration}}", s: "{{seed}}" } },
    });
    expect(numericParamNotes(tokens, { duration: 5 })).toEqual([
      expect.stringContaining("模板有 {{seed}}"),
    ]);
    expect(numericParamNotes(tokens, { duration: 5, seed: 3 })).toEqual([]);
  });
});
