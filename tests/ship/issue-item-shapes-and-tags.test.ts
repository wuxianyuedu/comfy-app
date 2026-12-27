// ship 的取数判据（原 `tests/ship.test.ts` 第二批分片，用例体逐行搬移、不重排）：issueItemShapes、withCommentHeader、readDevHandle、角色标签与署名。
import fs, { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  authorLabel,
  commentHeader,
  handlerLabel,
  issueItemShapes,
  participantLabel,
  readDevHandle,
  readDevHandleWithSource,
  withCommentHeader,
  whoamiLines,
} from "../../scripts/ship/ship-ticket.mjs";

describe("issueItemShapes：一张单子正文里的条目形态（那次改动 —— 是读数，不是「剩余条数」）", () => {
  it("真实那张单的形态：`###` + 序号在场，而复选框一条都没有", () => {
    /* 立案现场：标题列了 7 条待办的那张单，正文用的是小节与序号，不是 checkbox。
     * 这一格钉的就是「只按 `- [ ]` 数会把 7 条读成 0 条」那一族误读。 */
    const body = [
      "## 读数",
      "### 第 1 条：红的那格",
      "### 第 2 条：警告那三格",
      "1. 待确认 A",
      "2) 待确认 B",
      "- 项目符不算条目形态（它太常见）",
    ].join("\n");
    const s = issueItemShapes(body);
    expect(s.headings).toBe(2);
    expect(s.ordered).toBe(2);
    expect(s.unchecked).toBe(0);
    expect(s.checked).toBe(0);
    expect(s.total).toBe(4);
  });

  it("复选框分未勾 / 已勾两档，缩进的也数得到", () => {
    const s = issueItemShapes("- [ ] 甲\n  - [ ] 乙\n- [x] 丙\n* [X] 丁\n");
    expect(s.unchecked).toBe(2);
    expect(s.checked).toBe(2);
  });

  it("`###` 后面没内容不算小节；空正文与非字符串输入都归零而不是抛", () => {
    expect(issueItemShapes("###   \n### 有内容\n").headings).toBe(1);
    expect(issueItemShapes("").total).toBe(0);
    /* 故意喂非串（undefined / null）——判的就是「非字符串输入归零而不是抛」。
       类型层不让直说，就地豁免这一格（B5 清账：文件级豁免收到行级）。 */
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
    expect(issueItemShapes(undefined as never).total).toBe(0);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
    expect(issueItemShapes(null as never).total).toBe(0);
  });

  it("编号紧贴汉字（`1未给…`）也算序号条目；日期 / 规格行不误计（那次改动）", () => {
    const body = [
      "1未给工作流配置模式时，按默认模式跑",
      "2. 工作流有默认尺寸时，按默认尺寸跑",
      "2026-11-23 修的",
      "16GB 内存",
    ].join("\n");
    const s = issueItemShapes(body);
    expect(s.ordered).toBe(2);
    expect(s.total).toBe(2);
  });
});

describe("withCommentHeader：开头署名有且只有一行（那次改动）", () => {
  it("没有 ⇒ 补本检出那一行；已有 ⇒ 原样保留，不再前插", () => {
    expect(withCommentHeader("## 症状\n\nCI 红了\n", "yuedu-win")).toBe(
      "**[评论人：yuedu-win]**\n\n## 症状\n\nCI 红了\n",
    );
    const once = "**[评论人：yuedu-win]**\n\n## 症状\n\n正文\n";
    expect(withCommentHeader(once, "yuedu-win")).toBe(once);
  });

  it("重复的两行收成一行（那次改动 的现场）", () => {
    const dup = "**[评论人：b-win]**\n**[评论人：b-win]**\n\n## 症状\n\n正文\n";
    const got = withCommentHeader(dup, "yuedu-win");
    expect(got.startsWith("**[评论人：b-win]**\n\n## 症状")).toBe(true);
    expect(got.match(/\*\*\[评论人：/g) ?? []).toHaveLength(1);
  });

  it("不改写人名：开头那行是谁写的就留谁，工具只管「有且只有一行」", () => {
    const got = withCommentHeader("**[评论人：b-win]**\n\n## 症状\n", "yuedu-win");
    expect(got).toContain("b-win");
    expect(got).not.toContain("yuedu-win");
  });

  it("前导空行与正文中间的同形文字都不误伤", () => {
    expect(
      withCommentHeader("\n\n  \n## 症状\n", "h").startsWith("**[评论人：h]**\n\n## 症状"),
    ).toBe(true);
    /* 中间那行是正文内容（比如文档里在讲这个格式），不算署名、不许被吃掉。 */
    const mid = "## 说明\n\n**[评论人：x]** 这一行的形状是……\n\n结尾\n";
    const got = withCommentHeader(mid, "h");
    expect(got.startsWith("**[评论人：h]**\n\n## 说明")).toBe(true);
    expect(got).toContain("**[评论人：x]** 这一行的形状是");
  });

  it("幂等：跑第二遍与第一遍逐字节相同", () => {
    const once = withCommentHeader("**[评论人：a]**\n**[评论人：a]**\n正文\n", "b");
    expect(withCommentHeader(once, "b")).toBe(once);
  });
});

describe("readDevHandle：进程环境优先，回落本检出 .env，读不到就是「没配」", () => {
  /** 造一份只有 `.env` 的临时检出根。 */
  function envRoot(text: string) {
    const root = mkdtempSync(path.join(os.tmpdir(), "ship-handle-"));
    fs.writeFileSync(path.join(root, ".env"), text);
    return root;
  }

  it("进程环境里给了就用它（首尾空白吃掉）", () => {
    const root = envRoot('COMFYAPP_DEV_HANDLE="from-file"');
    try {
      expect(
        readDevHandle({
          root,
          env: { COMFYAPP_DEV_HANDLE: "  from-env  " },
        }),
      ).toBe("from-env");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("回落到 `.env`：与 `COMFYAPP_PORT` 同一份最小解析（引号、行尾注释都算对）", () => {
    const root = envRoot('COMFYAPP_DEV_HANDLE="yuedu-win" # 提单留痕\n');
    try {
      expect(readDevHandle({ root, env: {} })).toBe("yuedu-win");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("负控制：`.env.example` 那种**注释掉**的形态不算填了 ⇒ 走取值链，不念成空短名", () => {
    const root = envRoot('# COMFYAPP_DEV_HANDLE="yuedu-win"\n');
    try {
      const r = readDevHandleWithSource({ root, env: {} });
      expect(r.name.trim()).not.toBe("");
      expect(r.explicit).toBe(false);
      expect(r.source).not.toBe(".env");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("没有 `.env`（CI / 干净检出）⇒ 取值链给一个名字，而不是抛错也不是空串", () => {
    const r = readDevHandleWithSource({
      root: path.join(os.tmpdir(), "comfy-no-such-checkout"),
      env: {},
    });
    expect(r.name.trim()).not.toBe("");
    expect(r.explicit).toBe(false);
  });
});

describe("角色标签与署名：提单人 / 处理人 / 参与人 —— 只有一份生成处（那次改动 / 那次改动 / 那次改动）", () => {
  it("同一份短名派生三枚标签：issue 侧 `提单人:`、PR / 领取侧 `处理人:`、只增不删的 `参与人:`", () => {
    expect(authorLabel("yuedu-win")).toBe("提单人:yuedu-win");
    expect(handlerLabel("yuedu-win")).toBe("处理人:yuedu-win");
    expect(participantLabel("yuedu-win")).toBe("参与人:yuedu-win");
    expect(commentHeader("yuedu-win")).toBe("**[评论人：yuedu-win]**");
    // 首尾空白吃掉 —— 与 `readDevHandle` 同一条口径。
    expect(authorLabel("  yuedu-win  ")).toBe("提单人:yuedu-win");
    expect(handlerLabel("  yuedu-win  ")).toBe("处理人:yuedu-win");
    expect(participantLabel("  yuedu-win  ")).toBe("参与人:yuedu-win");
  });

  it("未配 / 空白 ⇒ 标签 null、署名如实写「未配」，不编一个名字", () => {
    for (const v of [null, undefined, "", "   "]) {
      expect(authorLabel(v)).toBeNull();
      expect(handlerLabel(v)).toBeNull();
      expect(participantLabel(v)).toBeNull();
      expect(commentHeader(v)).toBe("**[评论人：未配]**");
    }
  });

  it("--whoami 出口：三枚标签、三条规则与可粘贴命令都在", () => {
    const all = whoamiLines({
      handle: "yuedu-win",
      root: "/checkout/one",
      slug: "moon-read/comfy-app-t3",
    }).join("\n");
    expect(all).toContain("提单人:yuedu-win");
    expect(all).toContain("处理人:yuedu-win");
    expect(all).toContain("参与人:yuedu-win");
    expect(all).toContain("正文最前面带一行粗体署名 `**[评论人：yuedu-win]**`");
    expect(all).toContain("提单 / PR 正文与领取 / 结束评论同一格式");
    expect(all).toContain(
      "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number <PR号> --labels 处理人:yuedu-win -v",
    );
    // 回读那一行不是可选提示：回执不算结论，看得见名字才算打上了。
    expect(all).toContain("cnb pulls list-pull-labels");
    expect(all).toContain("回读里看得见那个名字才算打上了");
    // 领取 / 结束 / 列表的入口也要在这里列出来（手工通道的自查出口）。
    expect(all).toContain("pnpm ship --claim <号>");
    expect(all).toContain("pnpm ship --release <号>");
    expect(all).toContain("pnpm ship --claims");
  });

  it("没配 ⇒ 点到这一份检出的 .env 与 env:init，而不是只说「未配」", () => {
    const all = whoamiLines({ handle: null, root: "/checkout/one" }).join("\n");
    expect(all).toContain("未配");
    expect(all).toContain(path.join("/checkout/one", ".env"));
    expect(all).toContain("pnpm env:init");
    expect(all).toContain("**[评论人：未配]**");
    // 仓库取不到时占位，而不是把 `undefined` 拼进一条能粘贴的命令。
    expect(all).toContain("--repo <组织>/<仓库>");
  });
});
