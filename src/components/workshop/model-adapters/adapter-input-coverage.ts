import type { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";
import { expandContractInputs } from "~/lib/workshop/model-mode-contract";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { hasInputType } from "./AdapterMappingRows";

type ModeContractsArg = ReturnType<typeof useModeContracts>;

function isRequiredMissing(
  entry: ReturnType<typeof expandContractInputs>[number],
  inputs: RemoteModeAdapter["inputs"],
): boolean {
  return (
    entry.required &&
    entry.types.length > 0 &&
    !entry.types.some((type) => hasInputType(inputs, type))
  );
}

/** 该适配器是否缺了当前模式契约里必填的输入类型。 */
export function hasMissingRequiredInput(
  adapter: RemoteModeAdapter,
  modeContracts: ModeContractsArg,
): boolean {
  const contract = effectiveModeContract(
    adapter.mode,
    modeContracts.contracts,
    modeContracts.configured,
  ).contract;
  return expandContractInputs(contract).some((entry) => isRequiredMissing(entry, adapter.inputs));
}
