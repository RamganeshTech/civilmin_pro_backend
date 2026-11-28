import type { Jurisdiction } from "./construction.constants.js";
import { TAMIL_NADU_RULE_PACK } from "./construction.rulepack.tn.js";
import type { RulePack } from "./construction.rulepack.types.js";

/** One entry per state. Adding Karnataka is a new pack file and one line here. */
const PACKS: Record<Jurisdiction, RulePack> = { TN: TAMIL_NADU_RULE_PACK };

export const rulePackFor = (jurisdiction: Jurisdiction): RulePack => PACKS[jurisdiction];
export const listRulePacks = (): RulePack[] => Object.values(PACKS);
