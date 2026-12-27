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
