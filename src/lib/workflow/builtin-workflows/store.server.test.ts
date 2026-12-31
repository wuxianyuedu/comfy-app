/**
 * 内置工作流固件的磁盘读写与官方闸门口径（#5869）。
 * 数据层用临时 root（造 / 拆 `scripts/dev-launcher.mjs`），真写固件文件、不碰仓库。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);

import {
  isOfficialFirmwareId,
  readBuiltinWorkflowSeeds,
  saveBuiltinWorkflow,
} from "./store.server";
import { BUILTIN_WORKFLOWS } from "./registry";
import type { OfficializableWorkflowRow } from "./registry";
import { isPlainRecord } from "~/lib/is-record";

const roots: Array<string> = [];

function makeRoot(dev: boolean): string {
  const root = mkdtempSync(path.join(tmpdir(), "builtin-wf-"));
  roots.push(root);
  if (dev) {
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    writeFileSync(path.join(root, "scripts", "dev-launcher.mjs"), "", "utf8");
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 一条能通过 validateBuiltinWorkflow 的最小固件行。 */
function validRow(over: Partial<OfficializableWorkflowRow> = {}): OfficializableWorkflowRow {
  return {
    id: "wf-official-1",
    name: "demo workflow",
    taskType: "T2I",
    modes: '["T2I"]',
    defaultMode: "T2I",
    rawJson: {
      nodes: [{ id: 1, type: "TextGenerateV2" }],
      definitions: {
        subgraphs: [
          {
            nodes: [
              {
                type: "TextGenerateV2",
                inputs: [{ widget: { name: "thinking" } }],
                widgets_values: [false],
              },
            ],
          },
        ],
      },
    },
    paramMap: { source: { "prompt:T2I": { prompt: "1:prompt" } } },
    workflowIO: {
      prompt: { direction: "input", kind: "param", name: "prompt", nodeId: "1", type: "STRING" },
    },
    positions: null,
    hasRaw: true,
    ...over,
  };
}

describe("readBuiltinWorkflowSeeds", () => {
  it("正式包：读不到 src/ ⇒ 回落编译进包的静态清单", async () => {
    const root = makeRoot(false);
    expect(await readBuiltinWorkflowSeeds(root)).toEqual(BUILTIN_WORKFLOWS);
  });

  it("开发检出：现读磁盘固件目录（含新写回的固件）", async () => {
    const root = makeRoot(true);
    await saveBuiltinWorkflow({ row: validRow(), root });
    const seeds = await readBuiltinWorkflowSeeds(root);
    expect(seeds.map((seed) => seed.id)).toContain("wf-official-1");
  });
});

describe("saveBuiltinWorkflow", () => {
  it("开发检出：整行写进版本库固件目录，重复保存内容相同不报错", async () => {
    const root = makeRoot(true);
    const first = await saveBuiltinWorkflow({ row: validRow(), root });
    expect(first.saved).toBe(true);
    expect(first.key).toBe("demo-workflow");
    const file = path.join(root, "src/lib/workflow/builtin-workflows", "demo-workflow.json");
    expect(existsSync(file)).toBe(true);
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    expect(saved).toMatchObject({
      id: "wf-official-1",
      key: "demo-workflow",
      name: "demo workflow",
    });
    /* 固件只有工作流内容，不把 userId / origin 这类本机库列写进版本库。 */
    expect(isPlainRecord(saved)).toBe(true);
    if (!isPlainRecord(saved)) {
      throw new Error("写回的固件不是对象");
    }
    expect("origin" in saved).toBe(false);
    expect("userId" in saved).toBe(false);
    expect(await saveBuiltinWorkflow({ row: validRow(), root })).toEqual(first);
  });

  it("正式包形态（没有 dev-launcher）大声拒绝，不写文件", async () => {
    const root = makeRoot(false);
    await expect(saveBuiltinWorkflow({ row: validRow(), root })).rejects.toThrow(
      /只在开发检出可用/,
    );
    expect(existsSync(path.join(root, "src/lib/workflow/builtin-workflows"))).toBe(false);
  });

  it("固件内容不合法（thinking 打开）→ 拒绝写回，不留半截文件", async () => {
    const root = makeRoot(true);
    const bad = validRow();
    bad.rawJson = {
      nodes: [],
      definitions: {
        subgraphs: [
          {
            nodes: [
              {
                type: "TextGenerateV2",
                inputs: [{ widget: { name: "thinking" } }],
                widgets_values: [true],
              },
            ],
          },
        ],
      },
    };
    await expect(saveBuiltinWorkflow({ row: bad, root })).rejects.toThrow(/拒绝写回/);
    expect(existsSync(path.join(root, "src/lib/workflow/builtin-workflows"))).toBe(false);
  });
});

describe("isOfficialFirmwareId", () => {
  it("只认版本库固件里的 id，不认本机另存出的 official 行 id", async () => {
    const root = makeRoot(true);
    await saveBuiltinWorkflow({ row: validRow(), root });
    expect(await isOfficialFirmwareId("wf-official-1", root)).toBe(true);
    expect(await isOfficialFirmwareId("local-copy-id", root)).toBe(false);
  });
});
