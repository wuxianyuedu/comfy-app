/** 应用内代码成片 MCP 执行器：把 MCP 工具调用转给应用内服务端函数。 */
import "server-only";

import type { CodeFilmExecutor } from "~/server/mcp/codefilm-executor";
import { resolveOwnerUserId } from "~/server/workshop/production-bridge";
import {
  cancelCodeFilmMachine,
  getCodeFilmMachineResult,
  getCodeFilmStatus,
  startCodeFilmRender,
} from "~/server/codefilm/machine-surface";

export function createAppCodeFilmExecutor(): CodeFilmExecutor {
  return {
    async startRender(input) {
      const userId = await resolveOwnerUserId(input.userId ?? null);
      return startCodeFilmRender({ ...input, userId });
    },
    async getStatus(input) {
      const userId = await resolveOwnerUserId(input.userId ?? null);
      return getCodeFilmStatus({ ...input, userId });
    },
    async cancel(input) {
      const userId = await resolveOwnerUserId(input.userId ?? null);
      return cancelCodeFilmMachine({ ...input, userId });
    },
    async getFilm(input) {
      const userId = await resolveOwnerUserId(input.userId ?? null);
      return getCodeFilmMachineResult({ ...input, userId });
    },
  };
}
