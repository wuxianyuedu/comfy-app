import { createTRPCRouter } from "~/server/api/trpc";
import { assetCreateProcedures } from "./asset-procedures-create";
import { assetListProcedures } from "./asset-procedures-list";
import { assetRegenerateProcedures } from "./asset-procedures-regenerate";

export { ASSET_CATEGORY_KEYS, ASSET_SCOPE_KEYS } from "./asset-shared";

export const assetRouter = createTRPCRouter({
  ...assetListProcedures,
  ...assetCreateProcedures,
  ...assetRegenerateProcedures,
});
