/**
 * 模式契约读取与写入的判据：成品配置（项目默认基线）、本机覆盖
 * （`data/workshop-mode-contracts.json`）与生效注册表三层怎么合、怎么落。
 *
 * 各钉一件事：
 *   ① 没有覆盖文件时读到的是成品配置（不是空数组）；
 *   ② 覆盖存在且非空时**逐模式**压过成品配置（其余模式仍读成品配置那份）；
 *   ③ 覆盖与成品配置一致时差集为空（`[]` = 这本机没改过）；
 *   ④ 老检出（曾落在 `config/`）升级后不丢配置：老文件在、覆盖不在时读它，只读不搬；
 *   ⑤ 坏 JSON / 读不出来按「没有覆盖」处理，不把工坊打成 500；
 *   ⑥ 写失败抛出带路径的错误；
 *   ⑦ 项目默认**现读磁盘**，写完即生效；
 *   ⑧ 新增 / 删除 / 改名模式在「本机覆盖」与「保存到项目仓库」两边都能往返。
 *
 * 这里真读写临时目录（不 mock fs），`root` 参数就是为它留的。
 */
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseOverrideFile } from "./mode-contract-registry";
import {
  loadModeContracts,
  loadModeContractLayers,
  readConfiguredModeContracts,
  resetModeContractOverride,
  saveModeContractDefaults,
  saveModeContracts,
} from "./mode-contract.server";
import {
  MODE_CONTRACTS_REL_PATH,
  MODE_CONTRACT_DEFAULTS_REL_PATH,
} from "./mode-contract-write-path";
import { projectDefaultsJsonFile } from "./mode-contract-export";
import {
  configuredModeContracts,
  derivedModeContract,
  newModeContract,
  type ModeContract,
} from "./model-mode-contract";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "mode-contracts-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** 读覆盖那份文件的原始文本（不存在返回 null）。 */
async function readRaw(): Promise<string | null> {
  try {
    return await fs.readFile(path.join(root, MODE_CONTRACTS_REL_PATH), "utf8");
  } catch {
    return null;
  }
}

/** 造一份「老检出」的文件（契约曾落在入库的 `config/` 里）。 */
async function writeLegacy(contracts: unknown): Promise<string> {
  const legacy = path.join(root, "config", "workshop-mode-contracts.json");
  await fs.mkdir(path.dirname(legacy), { recursive: true });
  await fs.writeFile(legacy, JSON.stringify(contracts), "utf8");
  return legacy;
}

/** 往临时 root 里写一份项目默认基线（`src/lib/workshop/mode-contract-defaults.json`）。 */
async function writeProjectDefaults(contracts: unknown): Promise<string> {
  const file = path.join(root, MODE_CONTRACT_DEFAULTS_REL_PATH);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(contracts, null, 2), "utf8");
  return file;
}

/** 把临时 root 伪装成开发检出（检出判据 = 有启动编排器）。 */
async function markDevCheckout(): Promise<void> {
  await fs.mkdir(path.join(root, "scripts"), { recursive: true });
  await fs.writeFile(path.join(root, "scripts", "dev-launcher.mjs"), "// 桩", "utf8");
}

/** 把基线里的一条替换掉，供「整份注册表」保存用例复用。 */
function replacing(
  contracts: ReadonlyArray<ModeContract>,
  replacement: ModeContract,
): Array<ModeContract> {
  return contracts.map((c) => (c.mode === replacement.mode ? replacement : c));
}

describe("模式契约：成品配置 + 本机覆盖", () => {
  it("覆盖落在本机运行期目录 data/，不是入库的项目配置 config/", () => {
    expect(MODE_CONTRACTS_REL_PATH).toBe("data/workshop-mode-contracts.json");
    expect(MODE_CONTRACTS_REL_PATH.startsWith("config/")).toBe(false);
    expect(MODE_CONTRACTS_REL_PATH.startsWith("data/")).toBe(true);
  });

  it("没有覆盖文件时读到的是成品配置（不是空数组）", async () => {
    const contracts = await loadModeContracts(root);
    expect(contracts).toEqual(configuredModeContracts());
    expect(contracts.length).toBeGreaterThan(0);
    await expect(readRaw()).resolves.toBeNull();
  });

  it("覆盖存在且非空时**逐模式**压过成品配置（其余模式仍读成品配置那份）", async () => {
    const configured = configuredModeContracts();
    const tweaked: ModeContract = { mode: "T2I", inputs: ["prompt", "size"], required: ["prompt"] };
    await saveModeContracts(replacing(configured, tweaked), root);
    const loaded = await loadModeContracts(root);
    expect(loaded.find((c) => c.mode === "T2I")).toEqual(tweaked);
    expect(loaded.length).toBe(configured.length);
    expect(loaded.find((c) => c.mode === "I2I")).toEqual(configured.find((c) => c.mode === "I2I"));
  });

  it("覆盖条目与成品配置内容相同时按「没改过」处理（生效值回落成品配置本身）", async () => {
    const [t2i] = configuredModeContracts(["T2I"]);
    if (!t2i) {
      throw new Error("成品配置里没有 T2I");
    }
    await saveModeContracts(configuredModeContracts(), root);
    await expect(readRaw()).resolves.toBe("[]\n");
    const loaded = await loadModeContracts(root);
    expect(loaded.find((c) => c.mode === "T2I")).toEqual(t2i);
  });

  it("覆盖为空数组（`[]` = 这本机没改过）时读到成品配置", async () => {
    await saveModeContracts(configuredModeContracts(), root);
    await expect(readRaw()).resolves.toBe("[]\n");
    await expect(loadModeContracts(root)).resolves.toEqual(configuredModeContracts());
  });

  it("保存走差集：与成品配置相同的模式不落盘", async () => {
    const configured = configuredModeContracts();
    const [t2i, i2i] = configuredModeContracts(["T2I", "I2I"]);
    if (!t2i || !i2i) {
      throw new Error("成品配置里没有 T2I / I2I");
    }
    const saved = await saveModeContracts(
      replacing(configured, { ...i2i, required: ["prompt", "size"] }),
      root,
    );
    expect(saved.map((c) => c.mode)).toEqual(["I2I"]);
    expect(JSON.parse((await readRaw()) ?? "{}")).toEqual(saved);
  });

  it("还原默认：把模式从本机覆盖移除；覆盖不在时不动、不建文件", async () => {
    const configured = configuredModeContracts();
    const [t2i, i2i] = configuredModeContracts(["T2I", "I2I"]);
    if (!t2i || !i2i) {
      throw new Error("成品配置里没有 T2I / I2I");
    }
    const edited = replacing(replacing(configured, { ...t2i, required: ["prompt", "size"] }), {
      ...i2i,
      required: ["prompt", "size"],
    });
    await saveModeContracts(edited, root);
    const res = await resetModeContractOverride("T2I", root);
    expect(res.contracts.map((c) => c.mode)).toEqual(["I2I"]);
    expect(res.effective).toEqual(t2i);
    const loaded = await loadModeContracts(root);
    expect(loaded.find((c) => c.mode === "T2I")).toEqual(t2i);
    expect(loaded.find((c) => c.mode === "I2I")?.required).toEqual(["prompt", "size"]);

    await fs.rm(path.join(root, "data"), { recursive: true, force: true });
    const noop = await resetModeContractOverride("T2I", root);
    expect(noop.contracts).toEqual([]);
    expect(noop.effective).toBeNull();
    await expect(readRaw()).resolves.toBeNull();
  });

  it("老检出（曾落在 config/）升级后不丢配置，且读路径只读不搬", async () => {
    const legacy = await writeLegacy([{ mode: "I2I", inputs: ["prompt", "first-frame"] }]);
    const loaded = await loadModeContracts(root);
    expect(loaded.find((c) => c.mode === "I2I")).toEqual({
      mode: "I2I",
      inputs: ["prompt", "first-frame"],
    });
    expect(loaded.length).toBe(configuredModeContracts().length);
    await expect(fs.stat(legacy)).resolves.toBeTruthy();
    await expect(readRaw()).resolves.toBeNull();
  });

  it("老检出那份是空数组时回落成品配置", async () => {
    await writeLegacy([]);
    await expect(loadModeContracts(root)).resolves.toEqual(configuredModeContracts());
  });

  it("坏 JSON 按「没有覆盖」处理，不把工坊打成 500", async () => {
    const file = path.join(root, MODE_CONTRACTS_REL_PATH);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "{ 这不是 JSON", "utf8");
    await expect(loadModeContracts(root)).resolves.toEqual(configuredModeContracts());
  });

  it("写不进去时报错并带上路径（不静默吞掉）", async () => {
    await fs.writeFile(path.join(root, "data"), "占位", "utf8");
    await expect(saveModeContracts([{ mode: "T2I", inputs: ["prompt"] }], root)).rejects.toThrow(
      /模式契约写入失败.*workshop-mode-contracts\.json/s,
    );
  });
});

describe("项目默认：现读磁盘，不必重启", () => {
  it("磁盘上那份就是成品配置（写完立刻生效，不需要重启进程）", async () => {
    const tweaked = { ...derivedModeContract("T2I"), required: ["prompt", "size"] };
    await writeProjectDefaults([tweaked]);

    const configured = await readConfiguredModeContracts(root);
    expect(configured).toEqual([tweaked]);
    const loaded = await loadModeContracts(root);
    expect(loaded).toEqual([tweaked]);
  });

  it("文件不在时回落编译进包的那份（桌包载荷里没有源码）", async () => {
    await expect(readConfiguredModeContracts(root)).resolves.toEqual(configuredModeContracts());
  });

  it("文件是坏 JSON / 不是数组时回落编译进包的那份", async () => {
    await writeProjectDefaults({ 这不是: "注册表" });
    await expect(readConfiguredModeContracts(root)).resolves.toEqual(configuredModeContracts());
  });

  it("三层一次读完：成品配置 / 本机覆盖 / 生效注册表", async () => {
    const configured = configuredModeContracts();
    const [t2i, i2i] = configuredModeContracts(["T2I", "I2I"]);
    if (!t2i || !i2i) {
      throw new Error("成品配置里没有 T2I / I2I");
    }
    const tweaked: ModeContract = { ...t2i, required: ["prompt", "size"] };
    const project = replacing(configured, tweaked);
    await writeProjectDefaults(project);
    await saveModeContracts(replacing(project, { ...i2i, required: ["prompt", "size"] }), root);
    const layers = await loadModeContractLayers(root);
    expect(layers.configured.find((c) => c.mode === "T2I")).toEqual(tweaked);
    expect(layers.override.map((c) => c.mode)).toEqual(["I2I"]);
    expect(layers.contracts.find((c) => c.mode === "T2I")).toEqual(tweaked);
    expect(layers.contracts.find((c) => c.mode === "I2I")?.required).toEqual(["prompt", "size"]);
  });
});

describe("模式级增 / 删 / 改名：两种保存形式都能往返", () => {
  it("新增模式 + 改中文展示名：本机覆盖与写回项目基线各读一次都在", async () => {
    await markDevCheckout();
    const configured = configuredModeContracts();
    const created = newModeContract({ category: "video", label: "自定义视频", mode: "X2V" });
    const renamed = replacing(configured, { ...configured[0]!, label: "自定义的文生图" });
    const next = [...renamed, created];

    await saveModeContracts(next, root);
    const local = await loadModeContracts(root);
    expect(local.find((c) => c.mode === "X2V")).toEqual(created);
    expect(local.find((c) => c.mode === "T2I")?.label).toBe("自定义的文生图");

    await saveModeContractDefaults(local, root);
    const project = await readConfiguredModeContracts(root);
    expect(project.find((c) => c.mode === "X2V")).toEqual(created);
    expect(project.find((c) => c.mode === "T2I")?.label).toBe("自定义的文生图");
    expect(project.length).toBe(configured.length + 1);
  });

  it("删除基线模式：本机覆盖记墓碑、生效清单移除；还原默认让它回来", async () => {
    const configured = configuredModeContracts();
    const next = configured.filter((c) => c.mode !== "T2I");
    await saveModeContracts(next, root);
    expect(parseOverrideFile(JSON.parse((await readRaw()) ?? "{}")).removedModes).toEqual(["T2I"]);
    expect((await loadModeContracts(root)).some((c) => c.mode === "T2I")).toBe(false);

    const restored = await resetModeContractOverride("T2I", root);
    expect(restored.effective).toEqual(configured.find((c) => c.mode === "T2I"));
    expect((await loadModeContracts(root)).some((c) => c.mode === "T2I")).toBe(true);
  });

  it("删除模式后写回项目基线：基线不再含它，墓碑随之清理", async () => {
    await markDevCheckout();
    const configured = configuredModeContracts();
    const next = configured.filter((c) => c.mode !== "I2I");
    await saveModeContracts(next, root);
    await saveModeContractDefaults(next, root);

    expect((await readConfiguredModeContracts(root)).some((c) => c.mode === "I2I")).toBe(false);
    expect((await loadModeContracts(root)).some((c) => c.mode === "I2I")).toBe(false);
    /* 基线里已经没有 I2I：墓碑不该留着挡住以后手动把它加回基线。 */
    expect(parseOverrideFile(JSON.parse((await readRaw()) ?? "{}")).removedModes).toEqual([]);
  });
});

describe("写回基线文件（保存到项目仓库的落盘半步）", () => {
  it("非开发检出大声失败：正式包没有可写的源码", async () => {
    await expect(saveModeContractDefaults([derivedModeContract("T2I")], root)).rejects.toThrow(
      /只在开发检出可用/,
    );
    await expect(
      fs.readFile(path.join(root, MODE_CONTRACT_DEFAULTS_REL_PATH), "utf8"),
    ).rejects.toThrow();
  });

  it("开发检出：写出的全文与「复制全文」同源，且按生效清单原样落盘", async () => {
    await markDevCheckout();
    const configured = configuredModeContracts();
    const [t2i, i2i] = configuredModeContracts(["T2I", "I2I"]);
    if (!t2i || !i2i) {
      throw new Error("成品配置里没有 T2I / I2I");
    }
    const effective = replacing(replacing(configured, { ...t2i, required: ["prompt", "size"] }), {
      ...i2i,
      required: undefined,
    });
    const { contracts, file, relPath } = await saveModeContractDefaults(effective, root);
    expect(relPath).toBe(MODE_CONTRACT_DEFAULTS_REL_PATH);
    expect(await fs.readFile(file, "utf8")).toBe(projectDefaultsJsonFile(effective));
    expect(contracts.length).toBe(configured.length);
    expect(contracts.find((c) => c.mode === "T2I")?.required).toEqual(["prompt", "size"]);
    await expect(readConfiguredModeContracts(root)).resolves.toEqual(contracts);
  });
});
