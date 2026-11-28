/**
 * Registry operations on plain objects, shared by the database service and the standalone file, so the lifecycle
 * rules live in one place: propose, promote one step behind the gates, attest, reject, retire, roll back.
 */
import { CAPABILITY_IDS, MAXIMUM_ADAPTERS } from "./construction.constants.js";
import type { AdapterStage, CapabilityId } from "./construction.constants.js";
import { BUILTIN_IMPLEMENTATIONS, CAPABILITY_CONTRACTS, STARTING_ADAPTERS, evaluatePromotion } from "./construction.extensions.js";
import type { Implementation } from "./construction.extensions.js";
import type { AdapterManifest, CertificationReport, EngineerAttestation, StageChange } from "./construction.types.js";

export interface RegistryEntry {
  adapterId: string;
  manifest: AdapterManifest;
  stage: AdapterStage;
  isBuiltin: boolean;
  latestReport: CertificationReport | null;
  attestation: EngineerAttestation | null;
  history: StageChange[];
}

/** Finds the code to run for a tool. The built-in table is always available; others only if the host allows them. */
export interface AdapterHost { resolve(manifest: AdapterManifest): Implementation | null }
export const builtinHost: AdapterHost = { resolve: (manifest) => (manifest.runtime === "builtin" ? BUILTIN_IMPLEMENTATIONS[manifest.entry] ?? null : null) };

export class RegistryError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "RegistryError";
    this.statusCode = statusCode;
  }
}

export const startingEntries = (now = new Date()): RegistryEntry[] =>
  STARTING_ADAPTERS.map(({ manifest, stage }) => ({
    adapterId: manifest.adapterId, manifest, stage, isBuiltin: manifest.runtime === "builtin", latestReport: null, attestation: null,
    history: [{ fromStage: null, toStage: stage, changedAt: now, changedBy: "system", reason: stage === "active" ? "Built in" : "Added to the watchlist" }],
  }));

const find = (entries: RegistryEntry[], adapterId: string): RegistryEntry => {
  const entry = entries.find((candidate) => candidate.adapterId === adapterId);
  if (!entry) throw new RegistryError("That tool is not in the registry", 404);
  return entry;
};
const change = (entry: RegistryEntry, toStage: AdapterStage, actor: string, reason: string, now: Date): void => {
  entry.history.push({ fromStage: entry.stage, toStage, changedAt: now, changedBy: actor, reason });
  entry.stage = toStage;
};
export const activeEntryFor = (entries: RegistryEntry[], capabilityId: CapabilityId): RegistryEntry | null => entries.find((entry) => entry.manifest.capabilityId === capabilityId && entry.stage === "active") ?? null;

export const proposeEntry = (entries: RegistryEntry[], manifest: AdapterManifest, actor: string, now = new Date()): RegistryEntry => {
  if (entries.length >= MAXIMUM_ADAPTERS) throw new RegistryError("The registry is full; remove tools nobody uses");
  if (entries.some((entry) => entry.adapterId === manifest.adapterId)) throw new RegistryError("A tool with that id is already in the registry; change the id or the version", 409);
  const entry: RegistryEntry = { adapterId: manifest.adapterId, manifest, stage: "proposed", isBuiltin: false, latestReport: null, attestation: null, history: [{ fromStage: null, toStage: "proposed", changedAt: now, changedBy: actor, reason: "Proposed" }] };
  entries.push(entry);
  return entry;
};

export const attestEntry = (entries: RegistryEntry[], adapterId: string, attestation: Omit<EngineerAttestation, "attestedAt">, now = new Date()): RegistryEntry => {
  const entry = find(entries, adapterId);
  if (!CAPABILITY_CONTRACTS[entry.manifest.capabilityId].safetyCritical) throw new RegistryError("This capability does not need an engineer's attestation");
  entry.attestation = { ...attestation, attestedAt: now };
  return entry;
};

/** Runs the gates for the next stage; moves the tool only if every gate passes. The report is always kept. */
export const promoteEntry = async (entries: RegistryEntry[], adapterId: string, host: AdapterHost, actor: string, now = new Date()): Promise<{ entry: RegistryEntry; moved: boolean }> => {
  const entry = find(entries, adapterId);
  if (entry.isBuiltin) throw new RegistryError("Built-in tools are already active");
  if (entry.stage === "active" || entry.stage === "rejected" || entry.stage === "retired") throw new RegistryError(`A tool that is ${entry.stage} cannot be promoted`);
  const active = activeEntryFor(entries, entry.manifest.capabilityId);
  const outcome = await evaluatePromotion({
    manifest: entry.manifest, stage: entry.stage, attestation: entry.attestation, implementation: host.resolve(entry.manifest),
    activeImplementation: active ? host.resolve(active.manifest) : null, activeName: active ? `${active.manifest.name} ${active.manifest.version}` : "",
  });
  entry.latestReport = outcome.report;
  if (!outcome.allowed || !outcome.targetStage) return { entry, moved: false };
  if (outcome.targetStage === "active" && active) change(active, "retired", actor, `Replaced by ${entry.manifest.name} ${entry.manifest.version}`, now);
  change(entry, outcome.targetStage, actor, outcome.targetStage === "active" ? "Passed every gate" : `Passed the ${entry.stage} gates`, now);
  return { entry, moved: true };
};

export const rejectEntry = (entries: RegistryEntry[], adapterId: string, reason: string, actor: string, now = new Date()): RegistryEntry => {
  const entry = find(entries, adapterId);
  if (entry.isBuiltin) throw new RegistryError("Built-in tools cannot be rejected");
  if (entry.stage === "active") throw new RegistryError("Roll back to another tool before rejecting the active one");
  change(entry, "rejected", actor, reason || "Rejected", now);
  return entry;
};

/** Puts the most recently retired tool of a capability back in charge. One call, no redeploy. */
export const rollbackCapability = (entries: RegistryEntry[], capabilityId: CapabilityId, actor: string, now = new Date()): { restored: RegistryEntry; retired: RegistryEntry } => {
  if (!(CAPABILITY_IDS as readonly string[]).includes(capabilityId)) throw new RegistryError("Unknown capability");
  const current = activeEntryFor(entries, capabilityId);
  if (!current) throw new RegistryError("No tool is active for this capability", 409);
  const candidates = entries.filter((entry) => entry.manifest.capabilityId === capabilityId && entry.stage === "retired");
  const restored = candidates.sort((first, second) => lastChange(second) - lastChange(first))[0];
  if (!restored) throw new RegistryError("There is no earlier tool to roll back to", 409);
  change(current, "retired", actor, `Rolled back to ${restored.manifest.name} ${restored.manifest.version}`, now);
  change(restored, "active", actor, "Rolled back", now);
  return { restored, retired: current };
};
const lastChange = (entry: RegistryEntry): number => new Date(entry.history[entry.history.length - 1]?.changedAt ?? 0).getTime();

export const removeEntry = (entries: RegistryEntry[], adapterId: string): void => {
  const entry = find(entries, adapterId);
  if (entry.isBuiltin || entry.stage === "active") throw new RegistryError("Built-in and active tools cannot be removed");
  entries.splice(entries.indexOf(entry), 1);
};

export const providersOf = (entries: RegistryEntry[]): { capabilityId: CapabilityId; adapterId: string; name: string; version: string; isBuiltin: boolean }[] =>
  entries.filter((entry) => entry.stage === "active").map((entry) => ({ capabilityId: entry.manifest.capabilityId, adapterId: entry.adapterId, name: entry.manifest.name, version: entry.manifest.version, isBuiltin: entry.isBuiltin }));
