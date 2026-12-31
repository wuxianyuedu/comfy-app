import path from "node:path";
import { GA_TRIGGER_TARGETS, dispatchStageName } from "../scripts/ci/ci-ga-trigger-map.mjs";
import {
  DAILY_YML,
  ROOT,
  gaStepBlock,
  pipelineStageNames,
  readFileAt,
  readRegisteredConfig,
  stageScriptLine,
  topLevelKeys,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("单跑口：三档 + 桌包各自派发到 GA 对应 workflow，跨档同形格逐字相同", () => {
  /**
   * 锚点列表里（恰好两空格缩进的 `- name:`）出现**两次以上**的格名：`.gates` 的 stage 项在这一层。
   * `jobs:` 下的 Job 与所属 stage **同名是刻意的**（容器那格），更深缩进不算违规。要防「两条流水线里有两个同名 stage」——那会让按名取块的解析器读到哪个变成运气。
   */
  function duplicatedStageNames(text: string): Array<string> {
    const seen = new Map<string, number>();
    for (const m of text.matchAll(/^ {2}- name: (?<name>\S.*?)[ \t]*$/gm)) {
      const name = m.groups?.["name"] ?? "";
      seen.set(name, (seen.get(name) ?? 0) + 1);
    }
    return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
  }

  /** GA workflow 里某 step 的 `run:` 行原文（去掉缩进）。取不到给空串。 */
  function gaRunLine(file: string, stepName: string): string {
    const block = gaStepBlock(file, stepName);
    return (
      block
        ?.split("\n")
        .find((l) => /^\s*run:/.test(l))
        ?.trim() ?? ""
    );
  }

  it("每档的 web 与 api 两条流水线跑同一格派发，且派发目标等于注册表那一行", () => {
    const text = readRegisteredConfig();
    for (const target of GA_TRIGGER_TARGETS) {
      const expected = [dispatchStageName(target)];
      for (const [ev, pipeline] of [
        [target.eventWeb, target.pipelineWeb],
        [target.eventApi, target.pipelineApi],
      ] as const) {
        expect(
          pipelineStageNames(text, pipeline),
          `${ev} 那一条跑的清单与注册表不一致：期望 ${expected.join(" → ")}`,
        ).toEqual(expected);
      }
    }
  });

  /**
   * ＃3504 把 CNB 的单跑 stage 清单换成了「一格派发」，前提格跟着进了 GA workflow ——
   * 「同一份脚本长在两条流水线上各漂一份」（ISSUE ＃2081 那一族）没有消失，只是
   * 换了宿主：**共享格的 `run:` 行在 daily.yml 与 oneshot-*.yml 之间必须逐字相同**。
   * 对照表只收「两处真的都有」的格（每日档与单跑档的工序交集）；package 档不收 ——
   * 它的安装格带 better-sqlite3 原生编译说明、没有每日对位格。
   */
  it("GA 侧的跨档同形格：共享格的 run 行与 daily.yml 逐字相同（副本不许漂）", () => {
    /* 每对是 [每日 step 名, 单跑 step 名] —— **名字刻意不同**（另起不重名的名字），
     * 比「同一件事只能由 run 行相同保证」；对照表只收「两处真的都有」的格。
     * package 档不收 —— 它的安装格带 better-sqlite3 原生编译说明、没有每日对位格。 */
    const sharedSteps: Array<[string, Array<[string, string]>]> = [
      [
        "oneshot-build.yml",
        [
          [
            "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
            "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
          ],
          ["同步数据库表结构（cnb 同款判据一字不改）", "同步数据库表结构（cnb 同款判据一字不改）"],
          ["生产构建（cnb 同款判据一字不改）", "生产构建（cnb 同款判据一字不改）"],
        ],
      ],
      [
        "oneshot-e2e.yml",
        [
          [
            "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
            "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
          ],
          ["同步数据库表结构（cnb 同款判据一字不改）", "同步数据库表结构（cnb 同款判据一字不改）"],
          [
            "浏览器安装（cnb 同款入口；npmmirror 镜像源同 CNB）",
            "浏览器安装（cnb 同款入口；npmmirror 镜像源同 CNB）",
          ],
          ["全量E2E（cnb 同款判据一字不改）", "全量E2E（cnb 同款判据一字不改）"],
        ],
      ],
      [
        "oneshot-unit.yml",
        [
          [
            "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
            "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
          ],
          [
            "单元测试（排最后：唯一会因机器负载而红的一档，同 CNB 口径）",
            "全量单测（cnb 同款判据一字不改）",
          ],
        ],
      ],
    ];
    for (const [wf, pairs] of sharedSteps) {
      for (const [dailyName, oneshotName] of pairs) {
        const daily = gaRunLine(DAILY_YML, dailyName);
        const oneshot = gaRunLine(path.join(".github/workflows", wf), oneshotName);
        expect(
          daily,
          `daily.yml 里取不到「${dailyName}」的 run 行 —— 对照表收了一个不存在的格`,
        ).not.toBe("");
        expect(
          oneshot,
          `${wf} 里取不到「${oneshotName}」的 run 行 —— 对照表收了一个不存在的格`,
        ).not.toBe("");
        expect(
          oneshot,
          `「${dailyName} ⇄ ${oneshotName}」的 run 行在 ${wf} 与 daily.yml 之间漂了 —— ` +
            "改一边不改另一边就是两个 workflow 各自一份判据（§12.12 的孪生形态）",
        ).toBe(daily);
      }
    }
  });

  it("GA 单跑 workflow 的形态：workflow_dispatch 带 head_sha 输入 + 注册表的并发组", () => {
    for (const target of GA_TRIGGER_TARGETS) {
      const text = readFileAt(ROOT, path.join(".github/workflows", target.workflow));
      expect(
        /^\s*workflow_dispatch:\s*$/m.exec(text),
        `${target.workflow} 没有 \`workflow_dispatch\` —— 派发那一跳会 404，触发口按了没反应`,
      ).toBeTruthy();
      expect(
        /^\s*head_sha:\s*$/m.exec(text),
        `${target.workflow} 的 workflow_dispatch 没有 \`head_sha\` 输入 —— 派发口送的那笔 sha 没人接，` +
          "GA 会判在默认分支 HEAD 上而不是按下的那一刻",
      ).toBeTruthy();
      expect(
        text,
        `${target.workflow} 没有按检出 \`ref\` 用 \`inputs.head_sha\` —— 派发的是那一笔、判的是另一笔`,
      ).toContain("inputs.head_sha");
      const group = /concurrency:\s*\n(?:\s*#[^\n]*\n)*\s*group:\s*(?<g>\S+)/.exec(text)?.groups?.[
        "g"
      ];
      expect(
        group,
        `${target.workflow} 没有 \`concurrency.group\` —— 同档连点两次会两跑同时压 runner`,
      ).toBe(target.concurrencyGroup);
    }
  });

  it("单跑安装格的名字不许再出现在 .cnb.yml（接槽那一族随执行面退役）", () => {
    const text = readRegisteredConfig();
    for (const retired of [
      "单跑构建·安装依赖",
      "单跑E2E·安装依赖",
      "单跑单测·安装依赖",
      "单跑E2E·浏览器安装",
      "单跑E2E·同步数据库表结构",
    ]) {
      expect(
        text.includes(`- name: ${retired}`),
        `\`${retired}\` 又出现在 .cnb.yml 里 —— 单跑口只剩一格派发，` +
          "把前提格挂回触发口 = 触发口重新装依赖（＃3504 撤的就是这个）",
      ).toBe(false);
    }
  });

  it("单跑的格名不许与每日格或彼此重名", () => {
    const text = readRegisteredConfig();
    expect(
      duplicatedStageNames(text),
      "锚点清单里出现了同名 stage：按名字取块的解析器会读错那一条流水线",
    ).toEqual([]);
  });

  it("顶层 `master:` 只许有一份：多开一份会让触发口那一批静默消失", () => {
    const text = readRegisteredConfig();
    const keys = topLevelKeys(text);
    const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(
      dup,
      `顶层键重复（YAML 静默取后一份，前一份里的事件就此没有执行者）：${dup.join(" / ")}`,
    ).toEqual([]);
    /* 量具自己先自证：同一份文本里写两次就会被数出来，而注释里的 `master:` 不算。 */
    expect(topLevelKeys("a:\n  x: 1\na:\n  y: 2\n")).toEqual(["a", "a"]);
    expect(topLevelKeys("# c:\nx:\n  y: 1\n")).toEqual(["x"]);
  });

  it("反向自检：四种坏形状都要被各自的判据点名，而现役形状一条都不许被抓", () => {
    const text = readRegisteredConfig();
    const e2e = GA_TRIGGER_TARGETS.find((t) => t.preset === "e2e");
    if (!e2e) {
      throw new Error("注册表里没有 e2e 那一行，这条自检没有基准");
    }
    const pipeline = e2e.pipelineWeb;
    const live = pipelineStageNames(text, pipeline);

    /* ① 漏派发格：删掉那一个 stage 项（从 `- name:` 到它自己的 `timeout:` 行收口，
     * 不越过流水线边界 —— 跨界删会把下一条流水线的 `name:` 一起删掉，变异就失真了）。 */
    const stageAt = text.indexOf(`        - name: ${dispatchStageName(e2e)}`);
    if (stageAt === -1) {
      throw new Error("单跑E2E 的派发格在 .cnb.yml 里找不到，自检没有对象");
    }
    const stageEnd = text.indexOf("timeout: 10m", stageAt);
    if (stageEnd === -1) {
      throw new Error("单跑E2E 的派发格没有 timeout 收口行，自检没有对象");
    }
    const dropped = text.slice(0, stageAt) + text.slice(stageEnd + "timeout: 10m".length);
    const droppedList = pipelineStageNames(dropped, pipeline);
    expect(droppedList, "① 漏派发格必须让清单变短").not.toEqual(live);
    expect(droppedList).toHaveLength(0);

    /* ② preset 漂移：把 `--preset e2e` 改成别的档，由「命令与注册表一致」那条抓。 */
    const drifted = text.replace(
      `script: node scripts/ci/ci-ga-dispatch.mjs --preset e2e`,
      "script: node scripts/ci/ci-ga-dispatch.mjs --preset build",
    );
    expect(
      stageScriptLine(drifted, dispatchStageName(e2e)),
      "② preset 漂移必须改得到那一行",
    ).not.toBe(`node scripts/ci/ci-ga-dispatch.mjs --preset e2e`);

    /* ③ 并发组漂移：改 oneshot-e2e.yml 的 group 值，由「workflow 形态」那条抓。 */
    const oneshotE2e = readFileAt(ROOT, ".github/workflows/oneshot-e2e.yml");
    const driftedWorkflow = oneshotE2e.replace("group: oneshot-e2e", "group: oneshot-build");
    expect(driftedWorkflow).not.toContain("group: oneshot-e2e");
    expect(driftedWorkflow).toContain("group: oneshot-build");

    /* ④ 名字撞车：把锚点层（2 空格）唯一那格复制一份，由「不许重名」那条抓 ——
     * 派发格在 8 空格层（流水线内联），锚点层才是这个判据的扫描面。 */
    const collided = text.replace(
      "  - name: GA 判决回读",
      "  - name: GA 判决回读\n  - name: GA 判决回读",
    );
    expect(duplicatedStageNames(collided), "④ 重名必须被点名").toContain("GA 判决回读");

    /* 现役形状：四条判据一条都不许抓到东西（否则上面的「会变」是自证的假象）。 */
    expect(live).toEqual([dispatchStageName(e2e)]);
    expect(duplicatedStageNames(text)).toEqual([]);
  });
});
