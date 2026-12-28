import fs, { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * `tests/ship/*` 与 `tests/ship.test.ts` 共享的头部常量（原 `tests/ship.test.ts` 的 FRESH_OK /
 * BUILD_ENVELOPE_AND_DATA）。拆文件时抽到这里，避免同一份夹具在多份里各留一份。
 */

export const FRESH_OK = JSON.stringify({
  code: 0,
  remoteChecked: true,
  remoteAgeMs: 1000,
  remoteDrifts: [],
  installDrift: null,
  envBroken: false,
});

export const BUILD_ENVELOPE_AND_DATA = {
  status: 200,
  trace: "00-abc-01",
  contentType: "application/json; charset=utf-8",
  data: {
    status: "success",
    pipelinesStatus: { "x-001": { status: "success" } },
  },
};

/**
 * 只装碎片的临时根 —— `ticketReading` 判的是「文件名里的号 + 首行段落」，两份都得上盘。
 * 落点用 `os.tmpdir()` 的真实 Windows 路径，不写 `/tmp`：那串在 MSYS 下能解析、到了
 * Windows 侧进程里是另一个地方，读不到文件会被当成「没有段落」。
 */
export function fragRoot(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ship-ticket-"));
  const dir = path.join(root, "changelog.d");
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), text);
  }
  return root;
}

/** 假执行者的一份结果（多组用例共用；后面的 `describe` 各自那份是局部收窄，不冲突）。 */
export type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
  /** 二进制档（`encoding: "buffer"`）的原字节 —— `git archive` 的 tar 流走这一路。 */
  stdoutBytes?: Buffer;
};

/** pollUntilTerminal 那一族用的假结果（比 FakeResult 少一个二进制档字段）。 */
export type StallFakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
};
