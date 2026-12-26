/** Next 侧 Render Farm 仓储单例（纯 Node 工厂 + 应用 db；host 用工厂自行接线）。 */
import "server-only";

import { db } from "~/lib/db";
import { createRenderFarmRepo } from "./repository-render-farm";

export const renderFarmRepository = createRenderFarmRepo(db);
