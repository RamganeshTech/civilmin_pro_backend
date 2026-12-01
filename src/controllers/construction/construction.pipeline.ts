/**
 * Runs the design analysis with the registry's active tools. The built-in analysis is always computed first; a promoted
 * plug-in then replaces its own part (rules, structure or quantities) and is named in `providers`. If a plug-in fails or
 * returns something unusable, the built-in answer stays and the failure is noted, so one bad tool never blanks the studio.
 */
import { analyseDesign } from "./construction.analysis.js";
import type { AdapterHost, RegistryEntry } from "./construction.registry.js";
import { providersOf } from "./construction.registry.js";
import type { ComplianceReport, ConstructionInput, DesignAnalysis, PriceInputs, QuantitiesAndCost, StructurePreDesign } from "./construction.types.js";


const looksLikeCompliance = (value: unknown): value is ComplianceReport => typeof value === "object" && value !== null && Array.isArray((value as ComplianceReport).results) && typeof (value as ComplianceReport).overall === "string";
const looksLikeStructure = (value: unknown): value is StructurePreDesign => typeof value === "object" && value !== null && typeof (value as StructurePreDesign).slab?.overallDepthMillimetres === "number" && typeof (value as StructurePreDesign).grid?.columnCount === "number";
const looksLikeQuantities = (value: unknown): value is QuantitiesAndCost => typeof value === "object" && value !== null && Array.isArray((value as QuantitiesAndCost).lines) && typeof (value as QuantitiesAndCost).total === "number";

export const analyseWithRegistry = async (input: ConstructionInput, prices: PriceInputs | null, entries: RegistryEntry[], host: AdapterHost): Promise<DesignAnalysis & { providerNotes: string[] }> => {
  const analysis = analyseDesign(input, prices);
  const notes: string[] = [];
  const providers = providersOf(entries);
  for (const provider of providers) {
    if (provider.isBuiltin) continue;
    const entry = entries.find((candidate) => candidate.adapterId === provider.adapterId);
    const implementation = entry ? host.resolve(entry.manifest) : null;
    if (!entry || !implementation) { notes.push(`${provider.name} is active but cannot run here; the built-in answer was used.`); continue; }
    try {
      const output = await implementation({ input, prices });
      if (provider.capabilityId === "rules.check" && looksLikeCompliance(output)) analysis.compliance = output;
      else if (provider.capabilityId === "structure.preDesign" && looksLikeStructure(output)) analysis.structure = output;
      else if (provider.capabilityId === "quantities.takeoff" && looksLikeQuantities(output)) analysis.quantities = output;
      else notes.push(`${provider.name} returned an unusable answer; the built-in answer was used.`);
    } catch (error) {
      notes.push(`${provider.name} failed (${error instanceof Error ? error.message : "unknown"}); the built-in answer was used.`);
    }
  }
  analysis.providers = providers;
  return { ...analysis, providerNotes: notes };
};
