/**
 * 【历史决定，主列/触发口/判决回调三次迁移后已显式推翻；2026-12-22 质量门禁又迁回自托管 win（§13.5.40）】
 * 「永远不用平台池，只用自托管节点上的容器」曾是三件合取：`runner.namespace: group`（漏掉就
 * 静默回落计费平台池）、`runner.tags` 非空且不是平台池标签（节点离线会改派，`.cnb.yml` 头注第 5 条）、
 * 容器在 Job 级 `image:`（stage 级答 `Runner does not enable Docker.`）；每格须挂同一份浏览器落点，反向控制靠改坏夹具复算。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  BROWSERS_VOLUME,
  containerStages,
  describePlan,
  parseVolume,
  plan,
  PLATFORM_POOL_TAG_PREFIX,
  pipelineRunnerShapes,
  SELF_HOSTED_TAG,
  stageLevelImages,
  stripYamlComments,
} from "../scripts/ci/ci-container-plan.mjs";
import { platformImageStages, ROOT } from "../scripts/ci/ci-image-identity.mjs";
import { stageBlock } from "./no-platform-ci-config.test";

const CNB = readFileSync(path.join(ROOT, ".cnb.yml"), "utf8");

/** 一份最小的、形态合法的流水线夹具（用来做「改坏了会红」的反向复算）。 */
const fixture = (over: { namespace?: string; tags?: Array<string> } = {}) =>
  [
    "master:",
    "  pull_request:",
    "    - runner:",
    `        namespace: ${over.namespace ?? "group"}`,
    "        tags:",
    ...(over.tags ?? [SELF_HOSTED_TAG]).map((t) => `          - ${t}`),
    "      stages:",
    "        - name: A",
    "          script: echo a",
    /* B 那一格是**容器格的标准形态**：stage 项只留 `name` + `jobs:`，`image:` /
     * `volumes:` / `timeout` 全在 Job 那一层（ISSUE #1993 的实测形态，见
     * `.cnb.yml` 里那两格的注释）。 */
    "        - name: B",
    "          jobs:",
    "            - name: B",
    "              image: node:24",
    "              script: echo b",
    "",
  ].join("\n");

describe("runner 形态：逐条读，不给「全仓一份 runner」留字形", () => {
  /**
   * 现役 `.cnb.yml` 的真实形态（2026-12-27 起）：**11 条平台池 + 4 条自托管（质量门禁、两条镜像出口、GA 判决回调）**。
   *
   * ⚠️ 这一档的读数来源只能是那一格自己声明的形态（旧实现只认文件里第一个 `runner:`，
   * 被锚点遮出过假读数）。质量门禁按业主指令迁回自托管 win 节点（核时配额驱动，
   * §13.5.40）；2026-12-27 两条镜像出口与 GA 判决回调也因平台池核时耗尽临时迁到自托管 win
   * （不参与核时计费）。
   * 其余 11 条留在平台池（GA 派发触发口要出网 github.com，§13.5.40）。
   */
  it("现役配置逐条读完：11 条平台池 + 4 条自托管（质量门禁、两条镜像出口、GA 判决回调），没有一条漏写", () => {
    const rows = pipelineRunnerShapes(CNB);
    expect(rows.length).toBe(15);
    /* 自托管的那四条必须逐条点名 —— 「有几条自托管」不能靠计数蒙对。 */
    expect(
      rows.filter((r) => r.verdict === "self-hosted").map((r) => r.pipeline),
      "自托管读数点名 —— 主列（质量门禁）、两条临时镜像出口与临时判决回调是这四条",
    ).toEqual([
      "质量门禁",
      "GitHub 镜像同步（自托管临时）",
      "GitHub master 镜像（自托管临时）",
      "GA 判决回调（骨架·休眠）",
    ]);
    expect(rows.filter((r) => r.verdict === "platform-pool").length).toBe(11);
    /* 来源分两族，且必须读得出来 —— 「平台池」这个结论在两种形状上的修法不同：
     * 自身声明的改那一格，锚点展开的改锚点（一处改 11 条）。 */
    expect(rows.filter((r) => r.declaredBy === "自身声明").length).toBe(4);
    expect(rows.filter((r) => r.declaredBy === "锚点 &ga_dispatch").length).toBe(11);
  });

  it("主列那一格点名可读（不是靠计数蒙对）", () => {
    const gate = pipelineRunnerShapes(CNB).find((r) => r.pipeline === "质量门禁");
    expect(gate).toMatchObject({
      declaredBy: "自身声明",
      event: "pull_request",
      namespace: "group",
      tags: ["win"],
      verdict: "self-hosted",
    });
  });

  /* 反向复算：改坏真文件里那一格的形态，读数必须跟着翻 —— 否则「主列在自托管」这句
   * 可能只是硬编码或者解析器根本没读到 runner（两种都会一路绿）。 */
  it("把主列改回平台池标签 ⇒ 只有那一条翻红，其余不动（逐条不是聚合）", () => {
    /* 按段切再替换，不拿逐字邻接的整块去 match：`tags:` 与标签之间夹着解释性注释的话，
     * 整块字面量一改注释就失效（第一版就是这么静默没换到，靠下面那句卫兵才被抓出来）。
     * 只换标签就够：带上平台池标签 ⇒ 平台池（哪怕 namespace 还写着 group）。 */
    const at = CNB.indexOf("    - name: 质量门禁");
    const next = CNB.indexOf("\n    - name: ", at + 1);
    expect(at !== -1 && next > at).toBe(true);
    const head = CNB.slice(0, at);
    const seg = CNB.slice(at, next).replace(
      /(?<tagsKey> {8}tags:\n)(?<tag> {10}- win\b)/u,
      "$<tagsKey>          - cnb:arch:amd64",
    );
    const mutated = head + seg + CNB.slice(next);
    expect(mutated).not.toBe(CNB); // 夹具没对上就等于这条用例没跑
    const rows = pipelineRunnerShapes(mutated);
    expect(rows.find((r) => r.pipeline === "质量门禁")?.verdict).toBe("platform-pool");
    expect(rows.filter((r) => r.verdict === "self-hosted").length).toBe(3);
    expect(rows.filter((r) => r.verdict === "platform-pool").length).toBe(12);
  });

  it("漏写 `runner:` ⇒ 该条念 missing（「没写」与「写明平台池」是两件事）", () => {
    /* 分档的理由：`missing` 的下一动作是「补上」，`platform-pool` 的下一动作是「这是显式
     * 选择，要改就改形态」—— 混成一档就分不出该改哪边。 */
    const rows = pipelineRunnerShapes("master:\n  push:\n    - stages: []\n");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      declaredBy: "没写",
      pipeline: "(未命名条目)",
      verdict: "missing",
    });
  });

  it("夹具：`- runner:` 写在列表项那一行也读得到（换个写法读数不能变）", () => {
    expect(pipelineRunnerShapes(fixture()).map((r) => r.verdict)).toEqual(["self-hosted"]);
  });

  it("夹具：漏掉 `namespace: group` ⇒ 平台池（那正是静默回落的那一形态）", () => {
    expect(pipelineRunnerShapes(fixture({ namespace: "public" })).map((r) => r.verdict)).toEqual([
      "platform-pool",
    ]);
  });

  it("夹具：带上平台池标签 ⇒ 平台池，哪怕 namespace 还写着 group", () => {
    /* 自托管节点离线/满载时平台会自动改派，而「其他可用节点」就是平台池 ——
     * 所以只写 namespace 不够，标签必须**排除**池子那一族。 */
    expect(
      pipelineRunnerShapes(
        fixture({ tags: [SELF_HOSTED_TAG, `${PLATFORM_POOL_TAG_PREFIX}amd64`] }),
      ).map((r) => r.verdict),
    ).toEqual(["platform-pool"]);
  });

  it("夹具：注释里的 `namespace:` 不算（本仓注释量极大，一段注释里出现这个键是常态）", () => {
    const text = ["# 以下是反例，别照抄：", "#        namespace: public", fixture()].join("\n");
    expect(pipelineRunnerShapes(text).map((r) => r.verdict)).toEqual(["self-hosted"]);
  });

  it("`imports:` 那种同缩进的列表不当流水线（否则凭空念出一条「没写 runner」）", () => {
    const rows = pipelineRunnerShapes(
      "master:\n  imports:\n    - nodejs: 20\n  push:\n    - stages: []\n",
    );
    expect(rows.map((r) => r.event)).toEqual(["push"]);
  });
});

/**
 * 容器格夹具（Job 层挂 `image:`），现役配置无容器格（`image:` 被答 Docker 未启用，§13.5.3.4.1.5），保证「桥」判据有执行对象、不空转。
 * @param {{ bridge?: string[] }} [over] 哪几格挂卷（缺省 = 两格都挂同一份落点）
 * @returns {string}
 */
const containerFixture = ({ bridge }: { bridge?: Array<string> } = {}) => {
  const vols = bridge ?? ["A", "B"];
  const one = (name: string) => [
    `        - name: ${name}`,
    `          script: echo ${name}`,
    "          jobs:",
    `            - name: ${name}`,
    "              image: mcr.microsoft.com/playwright:v1.63.0-noble",
    ...(vols.includes(name)
      ? ["              volumes:", `                - comfyapp-ms-playwright:${BROWSERS_VOLUME}`]
      : []),
    "",
  ];
  return ["master:", "  pull_request:", "    - stages:", ...one("A"), ...one("B")].join("\n");
};

describe("容器格：卷声明是「别每格重下 120 MiB」的唯一执行者", () => {
  it("现役 `.cnb.yml`：有容器格时每一格都挂着同一个浏览器落点（此刻没有容器格 ⇒ `none`）", () => {
    /* 两态都由**同一份现役配置**判出来：有容器格 ⇒ 桥必须通（`complete` 且 `missing`
     * 为空）；没有容器格 ⇒ `none`（不是 `broken`，也不是「桥修好了」）。后者是这一档
     * 此刻的真形态 —— 两格都跑在宿主机上，同一块盘，没有「跨容器」这回事。 */
    const p = plan(CNB);
    /* 两态都由同一份现役配置判出来：有容器格 ⇒ 桥必须通（`complete` 且 `missing`
     * 为空）；没有容器格 ⇒ `none`（不是 `broken`，也不是「桥修好了」）—— 后者是
     * 这一档此刻的真形态：两格都跑在宿主机上，同一块盘，没有「跨容器」这回事。
     * 分支收进期望值，断言本体无条件跑（no-conditional-expect）。 */
    expect(
      p.containers.length === 0 ? p.bridge === "none" : p.bridge === "complete",
      p.containers.length === 0
        ? "没有容器格时 `bridge` 必须是 `none` —— `complete` 会让人以为桥在起作用"
        : `没挂 ${BROWSERS_VOLUME} 的格：${p.missing.join(" / ")}`,
    ).toBe(true);
    expect(p.missing).toEqual([]);
  });

  it("两格挂同一份落点 ⇒ 桥通；一格都不挂 ⇒ 断，且点名是哪几格（反向复算）", () => {
    expect(plan(containerFixture()).bridge).toBe("complete");
    const p = plan(containerFixture({ bridge: [] }));
    expect(p.containers.length).toBe(2);
    expect(p.bridge).toBe("broken");
    expect(p.missing).toEqual(["A", "B"]);
  });

  it("只给一格挂卷 ⇒ 另一格仍点名（半通不算通）", () => {
    const p = plan(containerFixture({ bridge: ["A"] }));
    expect(p.bridge).toBe("broken");
    expect(p.missing).toEqual(["B"]);
  });

  it("容器格与 `镜像身份` 那份读数是同一批格（两个出口，一份事实）", () => {
    const fromPlan = containerStages(CNB).map((s) => s.name);
    const fromReadout = platformImageStages(CNB).map((s) => s.name);
    expect(fromPlan).toEqual(fromReadout);
  });

  it("`env:` 里的 `image:` / `volumes:` 不算项自己的键（同名键不算第二份声明）", () => {
    const text = [
      "master:",
      "  push:",
      "    - stages:",
      "        - name: X",
      "          script: echo x",
      "          env:",
      "            image: not-an-image-key",
      "            volumes: not-a-volume-key",
      "        - name: Y",
      "          jobs:",
      "            - name: Y",
      "              image: node:24",
      "              env:",
      "                image: still-not",
      "              volumes:",
      "                - v:/data",
      "",
    ].join("\n");
    expect(containerStages(text)).toEqual([{ name: "Y", image: "node:24", volumes: ["v:/data"] }]);
  });

  it("`volumes:` 写在 `image:` 之前也认（键的先后不该改变判定）", () => {
    const text = [
      "master:",
      "  push:",
      "    - stages:",
      "        - name: X",
      "          jobs:",
      "            - name: X",
      "              volumes:",
      "                - vol:/ms-playwright",
      "              image: node:24",
      "",
    ].join("\n");
    expect(containerStages(text)).toEqual([
      { name: "X", image: "node:24", volumes: ["vol:/ms-playwright"] },
    ]);
  });

  it("`image:` 写在 **stage** 上 ⇒ 那不是容器格，而是**写错层**（整格起不来）", () => {
    /* 现场（`cnb-0ka-1k5517hk3`）：上一版把 `image:` 写在 stage 级，平台 99ms
     * 就答 `Runner does not enable Docker.` —— 容器都没起。两层语义不同，所以
     * 两件事**分两个出口**：`containerStages()` 不认它，`stageLevelImages()` 点名它。 */
    const text = [
      "master:",
      "  push:",
      "    - stages:",
      "        - name: X",
      "          image: node:24",
      "          volumes:",
      "            - vol:/ms-playwright",
      "          script: echo x",
      "",
    ].join("\n");
    expect(containerStages(text)).toEqual([]);
    expect(stageLevelImages(text)).toEqual([{ name: "X", image: "node:24" }]);
  });

  it("现役 `.cnb.yml` 没有写错层的 `image:`（这一条是那次 99ms 红的回归判据）", () => {
    /* 这条判据的存在理由只有一个：**写错层不报错，整格起不来**。它是本仓唯一
     * 一次「配置解析期就被平台挡下」的形态，而本地任何一条判据此前都看不见它。 */
    expect(
      stageLevelImages(CNB),
      "这些格的 `image:` 写在 stage 上 —— 自托管上整格会以「Runner does not enable Docker.」失败，" +
        "要拆成 `jobs:` + Job 级 `image:`（见 .cnb.yml 那两格的注释）",
    ).toEqual([]);
  });

  it("带 `env:` 的执行格，`env` / `timeout` 真的挂在它自己那一层（不是「看着缩进对、其实挂到了别层」）", () => {
    /* 真踩到的坑：`image:` 下移到 Job 时 `env:`/`timeout:` 缩进没跟着走 —— YAML 把
       `PLAYWRIGHT_DOWNLOAD_HOST` 读成 stage 项自己的键（`env:` 变 null），配置仍合法而 `env` 空了。
       #3504 起带 `env:` 的执行格整体搬到了 GA `daily.yml`（CNB 侧只剩不带 `env:` 的回读格，
       lane 级 `env:` 是整条流水线共享的，不存在「挂在某一格上」的形态），而同一个坑在 GA 的
       step 形态里**同形**：`- name:` 深一层是 step 自己的键，`env:` 的键再深一层。
       判据全按行读原文、本地无 YAML 解析器，故按层级判：`timeout` 属项自己（`- name:` 深一层），
       `env` 的键与项自己的键同层；更浅的都落在别层，YAML 会把 `env` 读成 null。 */
    const offenders: Array<string> = [];
    /**
     * 对一个「`- name:` 项块」跑层级扫描（缩进无关：`keyIndent` 从项自己的行算出来，
     * CNB 的 2 空格 stage 与 GA 的 6 空格 step 共用同一套判法）。
     * @param {string} label 读数前缀（人照着它去改）
     * @param {string} block 项块原文
     */
    const scan = (label: string, block: string): void => {
      /** 当前项的键应该在的缩进（`- name:` 缩进 + 2）。 */
      /** @type {number | null} */
      let keyIndent = null;
      /** `env:` 的键应该在的缩进；`null` = 不在 `env` 里。 */
      /** @type {number | null} */
      let envKeyIndent = null;
      for (const raw of String(block).split("\n")) {
        if (raw.trim() === "") {
          continue;
        }
        const indent = raw.length - raw.trimStart().length;
        const body = raw.trim();
        /* 项块尾会带上**下一项之前那一段注释**（块收口只按缩进与顶格键），它不属于
         * 本项的任何一层 —— 跳过，否则深度判据会对着注释开火。 */
        if (body.startsWith("#")) {
          continue;
        }
        if (body.startsWith("- name:")) {
          keyIndent = indent + 2;
          envKeyIndent = null;
          continue;
        }
        if (keyIndent === null) {
          continue;
        }
        /* 列表项（`volumes:` 的 `- <卷名>:<路径>`）：它比 `volumes:` 深一层，
         * 是**合法**的更深层键 —— 只有当 `env` 正在收键时越过它才算挂错层。 */
        if (body.startsWith("- ")) {
          if (envKeyIndent !== null && indent <= envKeyIndent) {
            offenders.push(`${label}：${body}`);
            envKeyIndent = null;
          }
          continue;
        }
        /* `env:` 正在收键：比 `env:` 还浅（`indent < envKeyIndent`）就是跑到了项上面
         * —— `env` 会被读成 null，那几个键挂到别层，而本判据要抓的就是这一次。
         * ⚠️ 这一支必须排在「比项自己的键更浅 ⇒ 结束」**之前**：挂错层时它们的缩进
         * 恰好等于项自己那一层，先判「结束」会悄悄放过去。 */
        if (envKeyIndent !== null) {
          if (indent >= envKeyIndent) {
            continue;
          }
          offenders.push(`${label}：${body.slice(0, 30)}（缩进 ${indent}，该在 ${envKeyIndent}）`);
          envKeyIndent = null;
          continue;
        }
        /* 比项自己的键更浅 ⇒ 这一项结束了。 */
        if (indent < keyIndent) {
          keyIndent = null;
          continue;
        }
        if (body.startsWith("env:")) {
          /* `env:` 的键与项自己的键**同一层**（`env:` 深一层，它的键再深一层 ——
           * 正好落在项自己的键那一层上）。 */
          envKeyIndent = keyIndent;
          if (indent !== keyIndent) {
            offenders.push(`${label}：env:（缩进 ${indent}，该在 ${keyIndent}）`);
          }
          continue;
        }
        /* 不在 `env` 里：`timeout` 该在 `keyIndent` 那一层。
         * （GA 的 `timeout-minutes:` 不以 `timeout:` 开头，不会被误抓。） */
        if (body.startsWith("timeout:") && indent !== keyIndent) {
          offenders.push(`${label}：${body}`);
        }
      }
    };

    /* CNB 侧：现役唯一带外置键的格是回读格（`timeout`）—— 写错层的话整个格的外框就没了。 */
    const readout = stageBlock(CNB, "GA 回调结论回读");
    expect(readout, "找不到 stage 项：GA 回调结论回读").toBeTruthy();
    scan("GA 回调结论回读", readout ?? "");

    /* GA 侧：带 `env:` 的 step（#3504 起执行格的家）。**名单不写死** —— 按 6 空格
     * step 头全量扫，谁搬进来都逃不掉；但至少要扫到一块带 `env:` 的，不然这条
     * 用例空转（同「解析失败伪装成结论」族）。 */
    const daily = readFileSync(path.join(ROOT, ".github", "workflows", "daily.yml"), "utf8");
    const gaStepBlocks = (text: string): Array<[string, string]> => {
      const lines = text.split("\n");
      const out: Array<[string, string]> = [];
      for (let i = 0; i < lines.length; i += 1) {
        const head = /^ {6}- name: (?<name>.+)$/.exec(lines[i] ?? "");
        if (!head) {
          continue;
        }
        let end = lines.length;
        for (let j = i + 1; j < lines.length; j += 1) {
          /* 块尾有两种：下一个 step 头，或**下一个 job 的边界**（2 空格缩进的非空行 ——
           * job 键或挂在它头上的注释段）。少了后者，一个 job 的**最后一步**会把下一个
           * job 的头整段吞进来，于是 `env:` 的收键层一路收到 `  <job>:` 那一行上，
           * 报出「缩进 2，该在 8」这种指不到真因的红（daily.yml 自 #3563 起有两个 job）。 */
          if (/^ {6}- name: /.test(lines[j] ?? "") || /^ {2}\S/.test(lines[j] ?? "")) {
            end = j;
            break;
          }
        }
        out.push([(head.groups?.["name"] ?? "").trim(), lines.slice(i, end).join("\n")]);
      }
      return out;
    };
    let envBlocks = 0;
    for (const [name, block] of gaStepBlocks(daily)) {
      if (/\n {8}env:/.test(block)) {
        envBlocks += 1;
      }
      scan(`${name}（GA daily.yml）`, block);
    }
    expect(
      envBlocks,
      "GA daily.yml 里一块带 `env:` 的 step 都没扫到 —— 这条判据空转了",
    ).toBeGreaterThan(0);
    expect(
      offenders,
      "这些键没挂在它那一项的正确层级上 —— YAML 会把它们读成别层的键（`env` 变 null），" +
        "而配置文件仍然合法、本地判据（按行读）也全绿",
    ).toEqual([]);
  });

  it("写错层时读数把它排在**最前**（更重的结论不许排在更轻的后面）", () => {
    /* 夹具而不是现役配置：现役配置此刻**没有**容器格，从它身上摘 `jobs:` 什么都摘不到。
     * 而这一条判的是「一个更重的结论排在更轻的前面」这条顺序，与配置有没有容器格无关。 */
    const wrong = [
      "master:",
      "  pull_request:",
      "    - runner:",
      "        namespace: group",
      "        tags:",
      `          - ${SELF_HOSTED_TAG}`,
      "      stages:",
      "        - name: 浏览器安装",
      "          image: node:24",
      "          script: echo x",
      "",
    ].join("\n");
    const lines = describePlan(wrong);
    expect(lines[1]).toContain("stage");
    expect(lines[1]).toContain("浏览器安装");
  });
});

describe("解析器的两处细节：注释与卷写法", () => {
  it("剥整行注释与行尾注释，但引号里的 `#` 不剥", () => {
    expect(stripYamlComments('a: "x#y" # 行尾\n# 整行\nb: 1')).toEqual(['a: "x#y" ', "", "b: 1"]);
  });

  it("卷声明只认 `<卷名>:<容器内路径>` 那一形态（宿主路径不是本仓的口径）", () => {
    expect(parseVolume("comfyapp-ms-playwright:/ms-playwright")).toEqual({
      source: "comfyapp-ms-playwright",
      target: "/ms-playwright",
    });
    expect(parseVolume("/host/path")).toBeNull();
    expect(parseVolume(":/only-target")).toBeNull();
  });

  it("读数是人读的三行，且断桥那一档**点名**（不是一句「有问题」）", () => {
    const lines = describePlan(CNB);
    expect(lines[0]).toContain("runner 逐条");
    /* 有容器格才读得到卷名 —— 条件收进合取式（无容器格即恒真），
     * 断言本体无条件跑（no-conditional-expect）。 */
    expect(plan(CNB).containers.length === 0 || lines.join("\n").includes(BROWSERS_VOLUME)).toBe(
      true,
    );
    const broken = describePlan(containerFixture({ bridge: [] }));
    expect(broken.join("\n")).toContain("重下");
    /* 点名到格：两格都要出现，不是一句「有格没挂卷」。 */
    expect(broken.join("\n")).toContain("A");
    expect(broken.join("\n")).toContain("B");
  });
});
