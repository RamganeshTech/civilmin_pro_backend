/**
 * The extension bay: how new open-source or third-party tools (IFC libraries, solvers, AI design helpers, clones that
 * appear on GitHub every week) enter the studio without touching it.
 *
 *   capability  = a contract the studio asks for (input, output, golden test cases). Fixed, owned by us.
 *   adapter     = a tool that claims to fulfil a capability (manifest: source, licence, checksum, runtime, permissions).
 *   stage       = proposed → sandbox → shadow → active. One step at a time, each step behind automatic gates.
 *
 * A candidate never replaces what works until it passes the licence, provenance, integrity, permission and golden-test
 * gates, matches the active adapter in a shadow run, and (for safety-critical capabilities) a licensed engineer has
 * attested to it. Rolling back is one call. Our tools stay proprietary because the contracts, golden cases, rule packs
 * and gates are ours; the adapters are replaceable parts.
 */
import {
  ADAPTER_PERMISSIONS, ADAPTER_RUNTIMES, LICENCES_CLEARED, LICENCES_NEEDING_REVIEW, LICENCE_UNKNOWN, SHADOW_TOLERANCE,
} from "./construction.constants.js";
import type { AdapterStage, CapabilityId } from "./construction.constants.js";
import { analyseDesign } from "./construction.analysis.js";
import { buildDxf } from "./construction.dxf.js";
import { buildIfc } from "./construction.ifc.js";
import { parseConstructionInput } from "./construction.validation.js";
import type { AdapterManifest, CertificationReport, ConstructionInput, EngineerAttestation, GateResult, PriceInputs, ShadowReport } from "./construction.types.js";

export type Implementation = (input: unknown) => unknown | Promise<unknown>;
export interface GoldenCase { caseId: string; description: string; input: unknown; expected: unknown; tolerance: number }
export interface CapabilityContract {
  capabilityId: CapabilityId;
  title: string;
  description: string;
  /** Safety-critical adapters need a licensed engineer's attestation before they can go active. */
  safetyCritical: boolean;
  inputSummary: string;
  outputSummary: string;
  /** Reduces a full output to the few facts the golden cases compare. */
  summarise: ((output: unknown) => unknown) | null;
  goldenCases: GoldenCase[];
}

/* ------------------------------------------------------------------ golden cases (hand-checked, see tests) */

const baseInput = (overrides: { plotWidth?: number; plotDepth?: number } = {}): ConstructionInput => ({
  jurisdiction: "TN",
  location: { city: "Chennai", district: "Chennai", planningAuthority: "cmda" },
  plot: { widthMetres: overrides.plotWidth ?? 12, depthMetres: overrides.plotDepth ?? 15, roadWidthMetres: 12, frontFacing: "S", areaType: "other" },
  building: { kind: "independentHouse", groundFloorUse: "habitable", upperFloors: 2, floorHeightMetres: 3, plinthHeightMetres: 0.6, parapetHeightMetres: 1, footprintWidthMetres: null, footprintDepthMetres: null, dwellingUnits: 1, bedroomsPerUnit: 3, elevationStyle: "contemporary" },
  structure: { targetGridMetres: 3.8, exposure: "moderate", soilType: "medium", soilBearingCapacityKnPerSquareMetre: 150, seismicZone: "III", basicWindSpeedMetresPerSecond: 50, concreteGrade: null, steelGrade: "Fe500D" },
  facade: [],
});
export const GOLDEN_INPUT_SMALL = baseInput();
export const GOLDEN_INPUT_LARGE = baseInput({ plotWidth: 20, plotDepth: 30 });
const wrap = (input: ConstructionInput): { input: ConstructionInput } => ({ input });

const RULE_STATUS_SUMMARY = (output: unknown): unknown => {
  const report = output as { results?: { ruleId: string; status: string }[] };
  const statuses: Record<string, string> = {};
  for (const result of report.results ?? []) statuses[result.ruleId] = result.status;
  return { statuses };
};
const STRUCTURE_SUMMARY = (output: unknown): unknown => {
  const structure = output as { slab?: { overallDepthMillimetres: number }; beam?: { overallDepthMillimetres: number }; grid?: { columnCount: number }; concreteGrade?: string };
  return { slabDepthMillimetres: structure.slab?.overallDepthMillimetres, beamDepthMillimetres: structure.beam?.overallDepthMillimetres, columnCount: structure.grid?.columnCount, concreteGrade: structure.concreteGrade };
};
const QUANTITY_SUMMARY = (output: unknown): unknown => {
  const quantities = output as { builtUpAreaSquareFeet?: number; lines?: { item: string; quantity: number }[] };
  const slab = quantities.lines?.find((line) => line.item.startsWith("Slabs"));
  return { builtUpAreaSquareFeet: quantities.builtUpAreaSquareFeet, slabConcreteCubicMetres: slab?.quantity };
};
const IFC_SUMMARY = (output: unknown): unknown => {
  const text = typeof output === "string" ? output : (output as { content?: string }).content ?? "";
  const count = (name: string) => (text.match(new RegExp(`=${name}\\(`, "g")) ?? []).length;
  return { schemaIsIfc4: text.includes("FILE_SCHEMA(('IFC4'))"), columns: count("IFCCOLUMN"), beams: count("IFCBEAM"), slabs: count("IFCSLAB"), footings: count("IFCFOOTING"), walls: count("IFCWALL") };
};
const DXF_SUMMARY = (output: unknown): unknown => {
  const text = typeof output === "string" ? output : (output as { content?: string }).content ?? "";
  const plotLines = text.split("\n0\nLINE\n8\nPLOT\n").length - 1;
  return { plotOutlineLines: plotLines, endsCleanly: text.trimEnd().endsWith("EOF") };
};

export const CAPABILITY_CONTRACTS: Record<CapabilityId, CapabilityContract> = {
  "rules.check": {
    capabilityId: "rules.check", title: "Building-rule check", safetyCritical: true, summarise: RULE_STATUS_SUMMARY,
    description: "Checks a design against a state's building rules and returns each rule's verdict with its working.",
    inputSummary: "{ input: ConstructionInput }", outputSummary: "ComplianceReport",
    goldenCases: [
      { caseId: "small-g2", description: "12 × 15 m plot, G+2, 12 m road: front, side, rear and FSI pass", input: wrap(GOLDEN_INPUT_SMALL), tolerance: 0, expected: { statuses: { "tn.35.front": "pass", "tn.35a.side": "pass", "tn.35a.rear": "pass", "tn.35.fsi": "pass" } } },
      { caseId: "large-fsi", description: "20 × 30 m plot, G+2: 433.5 m² × 3 ÷ 600 m² = 2.17, so FSI fails", input: wrap(GOLDEN_INPUT_LARGE), tolerance: 0, expected: { statuses: { "tn.35.fsi": "fail" } } },
    ],
  },
  "structure.preDesign": {
    capabilityId: "structure.preDesign", title: "Structural pre-design", safetyCritical: true, summarise: STRUCTURE_SUMMARY,
    description: "Sizes slab, beam, column and footing for an RCC frame to IS 456 and reports the working.",
    inputSummary: "{ input: ConstructionInput }", outputSummary: "StructurePreDesign",
    goldenCases: [{ caseId: "small-g2", description: "9 × 10.5 m footprint: slab 3.5 m ÷ (26 × 1.2) = 112 mm + 36 → 150 mm; beam 4.5 m ÷ 12 = 375 mm; 3 × 4 = 12 columns", input: wrap(GOLDEN_INPUT_SMALL), tolerance: 0, expected: { slabDepthMillimetres: 150, beamDepthMillimetres: 375, columnCount: 12, concreteGrade: "M25" } }],
  },
  "quantities.takeoff": {
    capabilityId: "quantities.takeoff", title: "Quantity take-off and cost", safetyCritical: false, summarise: QUANTITY_SUMMARY,
    description: "Measures quantities from the model and prices them from a price book.",
    inputSummary: "{ input: ConstructionInput, prices?: PriceInputs }", outputSummary: "QuantitiesAndCost",
    goldenCases: [{ caseId: "small-g2", description: "283.5 m² × 10.7639 = 3,052 sqft; slabs 3 × 94.5 m² × 0.150 m = 42.53 m³", input: wrap(GOLDEN_INPUT_SMALL), tolerance: 0.001, expected: { builtUpAreaSquareFeet: 3052, slabConcreteCubicMetres: 42.53 } }],
  },
  "ifc.export": {
    capabilityId: "ifc.export", title: "IFC model export", safetyCritical: false, summarise: IFC_SUMMARY,
    description: "Writes the design as an IFC4 model for BIM tools.", inputSummary: "{ input: ConstructionInput }", outputSummary: "IFC STEP text",
    goldenCases: [{ caseId: "small-g2", description: "12 footings, 12 × (3 floors + 1 stub) = 48 columns, 17 beams × 3 levels = 51, 3 slabs, 12 walls", input: wrap(GOLDEN_INPUT_SMALL), tolerance: 0, expected: { schemaIsIfc4: true, columns: 48, beams: 51, slabs: 3, footings: 12, walls: 12 } }],
  },
  "drawing.dxf": {
    capabilityId: "drawing.dxf", title: "CAD plan export", safetyCritical: false, summarise: DXF_SUMMARY,
    description: "Writes floor plans as DXF for CAD tools.", inputSummary: "{ input: ConstructionInput }", outputSummary: "DXF text",
    goldenCases: [{ caseId: "small-g2", description: "3 floors × 4 plot-boundary lines = 12", input: wrap(GOLDEN_INPUT_SMALL), tolerance: 0, expected: { plotOutlineLines: 12, endsCleanly: true } }],
  },
  "structure.analyse": { capabilityId: "structure.analyse", title: "Structural analysis", safetyCritical: true, summarise: null, description: "Full frame analysis (static and response spectrum) from a solver. No adapter yet.", inputSummary: "model + loads", outputSummary: "member forces", goldenCases: [] },
  "ifc.import": { capabilityId: "ifc.import", title: "IFC model import", safetyCritical: false, summarise: null, description: "Reads an architect's IFC model into the studio. No adapter yet.", inputSummary: "IFC text", outputSummary: "elements and quantities", goldenCases: [] },
  "clash.detect": { capabilityId: "clash.detect", title: "Clash detection", safetyCritical: false, summarise: null, description: "Finds clashes between structure, services and architecture. No adapter yet.", inputSummary: "IFC models", outputSummary: "clash list", goldenCases: [] },
  "design.generate": { capabilityId: "design.generate", title: "AI design generation", safetyCritical: false, summarise: null, description: "Proposes layouts or elevations; every proposal still goes through rules.check. No adapter yet.", inputSummary: "brief + plot", outputSummary: "design options", goldenCases: [] },
  "energy.simulate": { capabilityId: "energy.simulate", title: "Energy and daylight simulation", safetyCritical: false, summarise: null, description: "Estimates energy use and daylight. No adapter yet.", inputSummary: "model + weather", outputSummary: "energy report", goldenCases: [] },
};

/* ------------------------------------------------------------------ built-in implementations */

const readDesignInput = (raw: unknown): { input: ConstructionInput; prices: PriceInputs | null } => {
  const record = (raw ?? {}) as { input?: unknown; prices?: PriceInputs | null };
  const parsed = parseConstructionInput(record.input);
  if (!parsed.isValid) throw new Error(`Invalid design input: ${parsed.errors.join("; ")}`);
  return { input: parsed.value, prices: record.prices ?? null };
};

export const BUILTIN_IMPLEMENTATIONS: Record<string, Implementation> = {
  "builtin.rules.check": (raw) => { const { input, prices } = readDesignInput(raw); return analyseDesign(input, prices).compliance; },
  "builtin.structure.preDesign": (raw) => { const { input, prices } = readDesignInput(raw); return analyseDesign(input, prices).structure; },
  "builtin.quantities.takeoff": (raw) => { const { input, prices } = readDesignInput(raw); return analyseDesign(input, prices).quantities; },
  "builtin.ifc.export": (raw) => { const { input, prices } = readDesignInput(raw); return buildIfc(input, analyseDesign(input, prices), "Golden case"); },
  "builtin.drawing.dxf": (raw) => { const { input, prices } = readDesignInput(raw); return buildDxf(analyseDesign(input, prices), "Golden case"); },
};

/* ------------------------------------------------------------------ comparison */

/** True when every field of `expected` is in `actual`; numbers may differ by a relative `tolerance`. */
export const matchesExpected = (expected: unknown, actual: unknown, tolerance: number, path = ""): string[] => {
  if (typeof expected === "number") {
    if (typeof actual !== "number" || !Number.isFinite(actual)) return [`${path || "value"}: expected ${expected}, got ${String(actual)}`];
    return Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)) + 1e-9 ? [] : [`${path || "value"}: expected ${expected}, got ${actual}`];
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return [`${path || "value"}: expected a list of ${expected.length}`];
    return expected.flatMap((item, index) => matchesExpected(item, actual[index], tolerance, `${path}[${index}]`));
  }
  if (expected !== null && typeof expected === "object") {
    if (actual === null || typeof actual !== "object") return [`${path || "value"}: expected an object`];
    return Object.entries(expected as Record<string, unknown>).flatMap(([key, value]) => matchesExpected(value, (actual as Record<string, unknown>)[key], tolerance, path ? `${path}.${key}` : key));
  }
  return expected === actual ? [] : [`${path || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
};

/** Largest relative difference between two summaries (0 = identical). Non-numbers count as 1 if they differ. */
export const maximumRelativeDifference = (first: unknown, second: unknown): number => {
  if (typeof first === "number" && typeof second === "number") {
    const scale = Math.max(Math.abs(first), Math.abs(second), 1e-9);
    return Math.abs(first - second) / scale;
  }
  if (Array.isArray(first) && Array.isArray(second)) {
    if (first.length !== second.length) return 1;
    return first.reduce<number>((largest, item, index) => Math.max(largest, maximumRelativeDifference(item, second[index])), 0);
  }
  if (first !== null && second !== null && typeof first === "object" && typeof second === "object") {
    const keys = new Set([...Object.keys(first as Record<string, unknown>), ...Object.keys(second as Record<string, unknown>)]);
    let largest = 0;
    keys.forEach((key) => { largest = Math.max(largest, maximumRelativeDifference((first as Record<string, unknown>)[key], (second as Record<string, unknown>)[key])); });
    return largest;
  }
  return first === second ? 0 : 1;
};

/* ------------------------------------------------------------------ gates */

const SHA256 = /^[0-9a-f]{64}$/i;
const REPOSITORY = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._~\-/]+$/;
const gate = (gateId: string, title: string, passed: boolean, detail: string): GateResult => ({ gateId, title, passed, detail });

export const licenceGate = (manifest: AdapterManifest): GateResult => {
  const licence = manifest.source.licence;
  if (manifest.runtime === "builtin") return gate("licence", "Licence", true, "Our own code.");
  if (licence === LICENCE_UNKNOWN || !licence) return gate("licence", "Licence", false, "Licence unknown. Read the repository's LICENSE file and record it before the tool is tried.");
  if ((LICENCES_CLEARED as readonly string[]).includes(licence)) {
    return manifest.source.licenceVerified ? gate("licence", "Licence", true, `${licence}, verified.`) : gate("licence", "Licence", false, `${licence} is acceptable, but someone must confirm it against the repository (tick "licence verified").`);
  }
  if ((LICENCES_NEEDING_REVIEW as readonly string[]).includes(licence)) {
    return gate("licence", "Licence", false, `${licence} needs a lawyer's review before use inside a product we sell; run it as a separate service only after that note is recorded.`);
  }
  return gate("licence", "Licence", false, `"${licence}" is not a recognised licence name. Use its SPDX identifier.`);
};
export const provenanceGate = (manifest: AdapterManifest): GateResult => {
  if (manifest.runtime === "builtin") return gate("provenance", "Source and version", true, "Built in.");
  const ok = REPOSITORY.test(manifest.source.repositoryUrl) && manifest.source.commitOrTag.trim().length >= 3;
  return gate("provenance", "Source and version", ok, ok ? `${manifest.source.repositoryUrl} @ ${manifest.source.commitOrTag}` : "Needs an https repository address and an exact commit or release tag (not 'main' or 'latest').");
};
export const integrityGate = (manifest: AdapterManifest): GateResult => {
  if (manifest.runtime === "builtin") return gate("integrity", "Checksum", true, "Built in.");
  if (manifest.runtime === "httpService") return gate("integrity", "Checksum", SHA256.test(manifest.checksumSha256), SHA256.test(manifest.checksumSha256) ? "Checksum of the deployed image or build recorded." : "Record the SHA-256 of the build or container image you deploy.");
  return gate("integrity", "Checksum", SHA256.test(manifest.checksumSha256), SHA256.test(manifest.checksumSha256) ? "File checksum recorded." : "Record the SHA-256 of the file the browser will load.");
};
export const permissionGate = (manifest: AdapterManifest): GateResult => {
  const unknown = manifest.permissions.filter((permission) => !(ADAPTER_PERMISSIONS as readonly string[]).includes(permission));
  if (unknown.length > 0) return gate("permissions", "Permissions", false, `Unknown permission: ${unknown.join(", ")}.`);
  if ((manifest.runtime === "webWorker" || manifest.runtime === "wasm") && manifest.permissions.includes("network")) return gate("permissions", "Permissions", false, "Browser-side tools must not ask for network access; run them as a service instead.");
  if (manifest.permissions.includes("fileWrite")) return gate("permissions", "Permissions", false, "Writing files is not allowed for a tool that only transforms designs.");
  return gate("permissions", "Permissions", true, manifest.permissions.length === 0 ? "None requested." : `Requests: ${manifest.permissions.join(", ")}.`);
};

export const runGoldenCases = async (contract: CapabilityContract, implementation: Implementation): Promise<{ gate: GateResult; passed: number; total: number }> => {
  if (contract.goldenCases.length === 0 || !contract.summarise) return { gate: gate("contract", "Golden test cases", false, "This capability has no golden cases yet, so nothing can be certified. Add hand-checked cases first."), passed: 0, total: 0 };
  let passed = 0;
  const problems: string[] = [];
  for (const goldenCase of contract.goldenCases) {
    try {
      const output = await implementation(goldenCase.input);
      const differences = matchesExpected(goldenCase.expected, contract.summarise(output), goldenCase.tolerance);
      if (differences.length === 0) passed += 1;
      else problems.push(`${goldenCase.caseId}: ${differences.slice(0, 3).join("; ")}`);
    } catch (error) {
      problems.push(`${goldenCase.caseId}: ${error instanceof Error ? error.message : "failed to run"}`);
    }
  }
  const total = contract.goldenCases.length;
  return { gate: gate("contract", "Golden test cases", passed === total, passed === total ? `${passed} of ${total} cases match the hand-checked answers.` : `${passed} of ${total} cases match. ${problems.join(" | ")}`), passed, total };
};

export const runShadow = async (contract: CapabilityContract, candidate: Implementation, active: Implementation, activeName: string, extraInputs: unknown[] = []): Promise<{ gate: GateResult; report: ShadowReport }> => {
  const inputs = [...contract.goldenCases.map((goldenCase) => goldenCase.input), ...extraInputs];
  let matched = 0;
  let largest = 0;
  const notes: string[] = [];
  for (const input of inputs) {
    try {
      const [first, second] = await Promise.all([candidate(input), active(input)]);
      const difference = contract.summarise ? maximumRelativeDifference(contract.summarise(first), contract.summarise(second)) : maximumRelativeDifference(first, second);
      largest = Math.max(largest, difference);
      if (difference <= SHADOW_TOLERANCE) matched += 1;
      else notes.push(`Differs by ${(difference * 100).toFixed(1)}% on one input.`);
    } catch (error) {
      largest = 1;
      notes.push(error instanceof Error ? error.message : "A run failed.");
    }
  }
  const report: ShadowReport = { comparedAgainst: activeName, cases: inputs.length, matched, differed: inputs.length - matched, maximumRelativeDifference: Math.round(largest * 10000) / 10000, withinTolerance: matched === inputs.length, notes };
  return { gate: gate("shadow", "Shadow run against the active tool", report.withinTolerance, report.withinTolerance ? `Agrees with ${activeName} on ${matched} of ${inputs.length} inputs (within ${SHADOW_TOLERANCE * 100}%).` : `Disagrees with ${activeName} on ${report.differed} of ${inputs.length} inputs (largest ${(largest * 100).toFixed(1)}%). ${notes.slice(0, 2).join(" ")}`), report };
};

export const attestationGate = (contract: CapabilityContract, attestation: EngineerAttestation | null): GateResult => {
  if (!contract.safetyCritical) return gate("engineer", "Licensed engineer's attestation", true, "Not required for this capability.");
  return attestation ? gate("engineer", "Licensed engineer's attestation", true, `${attestation.engineerName}, registration ${attestation.registrationNumber}.`) : gate("engineer", "Licensed engineer's attestation", false, "Safety-critical capability: a licensed structural engineer must attest that the golden cases and a shadow run were reviewed.");
};

export const NEXT_STAGE: Partial<Record<AdapterStage, AdapterStage>> = { proposed: "sandbox", sandbox: "shadow", shadow: "active" };

export interface PromotionContext {
  manifest: AdapterManifest;
  stage: AdapterStage;
  attestation: EngineerAttestation | null;
  implementation: Implementation | null;
  activeImplementation: Implementation | null;
  activeName: string;
  host?: string;
}

/** Runs the gates for the step after the current stage and says whether the step is allowed. Never changes anything itself. */
export const evaluatePromotion = async (context: PromotionContext): Promise<{ targetStage: AdapterStage | null; allowed: boolean; report: CertificationReport }> => {
  const target = NEXT_STAGE[context.stage] ?? null;
  const contract = CAPABILITY_CONTRACTS[context.manifest.capabilityId];
  const gates: GateResult[] = [licenceGate(context.manifest), provenanceGate(context.manifest), integrityGate(context.manifest), permissionGate(context.manifest)];
  let goldenPassed = 0;
  let goldenTotal = 0;
  let shadow: ShadowReport | null = null;
  if (target === "shadow" || target === "active") {
    if (!context.implementation) gates.push(gate("contract", "Golden test cases", false, "The tool cannot be run from here (not built in, or its host is not on the allowed list), so it cannot be tested."));
    else {
      const golden = await runGoldenCases(contract, context.implementation);
      gates.push(golden.gate);
      goldenPassed = golden.passed;
      goldenTotal = golden.total;
    }
  }
  if (target === "active") {
    if (context.implementation && context.activeImplementation) {
      const result = await runShadow(contract, context.implementation, context.activeImplementation, context.activeName);
      gates.push(result.gate);
      shadow = result.report;
    } else if (context.implementation) {
      gates.push(gate("shadow", "Shadow run against the active tool", true, "No tool is active for this capability yet, so there is nothing to compare with."));
    }
    gates.push(attestationGate(contract, context.attestation));
  }
  const allowed = target !== null && gates.every((entry) => entry.passed);
  return { targetStage: target, allowed, report: { ranAt: new Date(), stage: target ?? context.stage, gates, goldenPassed, goldenTotal, shadow } };
};

/* ------------------------------------------------------------------ starting registry */

const builtin = (adapterId: string, capabilityId: CapabilityId, name: string, entry: string, description: string): AdapterManifest => ({
  adapterId, name, capabilityId, version: "1.0.0", runtime: "builtin", entry, checksumSha256: "", permissions: [], description,
  source: { repositoryUrl: "", commitOrTag: "", licence: "proprietary", licenceVerified: true, note: "Written in-house (RAMS TECH CIRCLE OPC PVT. LTD.)." },
});
/** Watchlist tools: real projects worth trying. Their licences are NOT recorded here on purpose; someone must read each LICENSE file. */
const watch = (adapterId: string, capabilityId: CapabilityId, name: string, repositoryUrl: string, runtime: AdapterManifest["runtime"], description: string): AdapterManifest => ({
  adapterId, name, capabilityId, version: "0.0.0", runtime, entry: "", checksumSha256: "", permissions: [], description,
  source: { repositoryUrl, commitOrTag: "", licence: LICENCE_UNKNOWN, licenceVerified: false, note: "Watchlist: not tried yet. Read the LICENSE and pick an exact release first." },
});

export const STARTING_ADAPTERS: { manifest: AdapterManifest; stage: AdapterStage }[] = [
  { stage: "active", manifest: builtin("builtin-rules-tn", "rules.check", "Tamil Nadu rule engine", "builtin.rules.check", "Rule pack engine with TNCDBR 2019 data (draft).") },
  { stage: "active", manifest: builtin("builtin-structure-is456", "structure.preDesign", "IS 456 pre-design", "builtin.structure.preDesign", "Slab, beam, column, footing, seismic and wind pre-sizing.") },
  { stage: "active", manifest: builtin("builtin-quantities", "quantities.takeoff", "Quantity take-off", "builtin.quantities.takeoff", "Quantities, rated from CivilMind material rates.") },
  { stage: "active", manifest: builtin("builtin-ifc4", "ifc.export", "IFC4 writer", "builtin.ifc.export", "Hand-written IFC4 exporter (frame, walls, slabs, footings, rooms).") },
  { stage: "active", manifest: builtin("builtin-dxf", "drawing.dxf", "DXF plan writer", "builtin.drawing.dxf", "Floor plans as DXF, millimetres.") },
  { stage: "proposed", manifest: watch("watch-ifcopenshell", "ifc.import", "IfcOpenShell", "https://github.com/IfcOpenShell/IfcOpenShell", "httpService", "Open IFC toolkit: reading and checking architects' IFC models, quantity take-off from them.") },
  { stage: "proposed", manifest: watch("watch-web-ifc", "ifc.import", "web-ifc (That Open Company)", "https://github.com/ThatOpen/engine_web-ifc", "wasm", "IFC reader that runs in the browser as WebAssembly.") },
  { stage: "proposed", manifest: watch("watch-opensees", "structure.analyse", "OpenSees", "https://github.com/OpenSees/OpenSees", "httpService", "Structural and earthquake analysis framework, to run as a separate service.") },
  { stage: "proposed", manifest: watch("watch-speckle", "clash.detect", "Speckle", "https://github.com/specklesystems/speckle-server", "httpService", "Data exchange between BIM tools; a possible base for clash checks.") },
];

export const RUNTIME_LIST = ADAPTER_RUNTIMES;
