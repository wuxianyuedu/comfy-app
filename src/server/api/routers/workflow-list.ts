import { workflowListAnime } from "./workflow-list-anime";
import { workflowAnimeProcedures } from "./workflow-anime";
import { workflowListList } from "./workflow-list-list";

export const workflowListProcedures = {
  ...workflowListAnime,
  ...workflowAnimeProcedures,
  ...workflowListList,
};
