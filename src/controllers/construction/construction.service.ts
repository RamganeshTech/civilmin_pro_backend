/**
 * Building Studio service (Tamil Nadu first): saved designs, the analysis of a design (rules, structure, quantities),
 * IFC and DXF export, the engineer sign-off record and the extension bay.
 * Mount it once in the app:   app.use("/api/construction", ConstructionRoutes);
 *
 *   GET    /:organizationId/rule-packs                          the rule packs (data, sources, amendments, draft or verified)
 *   POST   /:organizationId/analyse                             { input, prices? } → full analysis (nothing is saved)
 *   POST   /:organizationId/schedule                           { input, prices?, options? } → labour and time estimate (activities, critical path, range); nothing is saved
 *   GET    /:organizationId/site-progress                       the site progress entries, the figures learned from them and the work items that can be logged
 *   POST   /:organizationId/site-progress                       { workKey, date, quantityDone, skilledWorkerDays, helperWorkerDays?, designId?, note? } log work done
 *   DELETE /:organizationId/site-progress/:entryId              remove an entry (owner and CTO)
 *   GET    /:organizationId/schedule/productivity               the productivity pack: each work item's output per crew-day, its source and whether it is set
 *   POST   /:organizationId/export/ifc                          { input, name? } → { fileName, mimeType, content }
 *   POST   /:organizationId/export/dxf                          same, as DXF
 *   GET    /:organizationId/designs                             saved designs (summary only)
 *   POST   /:organizationId/designs                             save a new design ({ name, input, projectId?, hubId? })
 *   GET    /:organizationId/designs/:designId                   one design
 *   PUT    /:organizationId/designs/:designId                   change a design (a sign-off then shows as out of date)
 *   DELETE /:organizationId/designs/:designId                   remove a design
 *   POST   /:organizationId/designs/:designId/sign-off          record the licensed engineer's sign-off
 *   DELETE /:organizationId/designs/:designId/sign-off          clear the sign-off
 *   GET    /:organizationId/extensions                          capabilities (contracts) and tools (adapters) with their stage
 *   POST   /:organizationId/extensions                          propose a tool
 *   POST   /:organizationId/extensions/run                      { capabilityId, input } → run the active tool of a capability
 *   POST   /:organizationId/extensions/rollback                 { capabilityId } → put the previous tool back
 *   POST   /:organizationId/extensions/:adapterId/promote       run the gates for the next stage; moves the tool only if all pass
 *   POST   /:organizationId/extensions/:adapterId/attest        a licensed engineer's attestation (safety-critical capabilities)
 *   POST   /:organizationId/extensions/:adapterId/reject        reject a tool ({ reason })
 *   DELETE /:organizationId/extensions/:adapterId               remove a tool that is not active
 *   GET    /:organizationId/rule-watch                          the watched pages, last look and recent changes
 *   POST   /:organizationId/rule-watch/check                    { sourceId? } look at the pages now (obeys robots.txt and a minimum time between looks)
 *   GET    /:organizationId/ai-render/status                    is an AI service connected, this month's spend and the limits
 *   GET    /:organizationId/designs/:designId/ai-renders         the AI renders made for a design (no pictures)
 *   POST   /:organizationId/designs/:designId/ai-renders         { guideImage (data URL), prompt, view } → makes one AI render (costs money)
 *   GET    /:organizationId/ai-renders/:renderId                 one render with both pictures
 *   DELETE /:organizationId/ai-renders/:renderId                 remove a render
 *   POST   /:organizationId/rule-watch/changes/:changeId/review { note? } an engineer marks a change as read
 *   POST   /:organizationId/mcp                                 MCP (JSON-RPC 2.0) for AI assistants; read-only tools: check, quantities, structure, hand-over, saved designs
 *
 * Everyone who designs reads and works on designs; only owner and CTO manage the extension bay.
 */
import { Router } from "express";
import type { Request, Response } from "express";
import mongoose, { Types } from "mongoose";
import { CONSTRUCTION_DESIGN_ROLES, EXTENSION_ADMIN_ROLES, MAXIMUM_DESIGNS_PER_ORGANISATION } from "./construction.constants.js";
import type { CapabilityId } from "./construction.constants.js";
import { analyseDesign } from "./construction.analysis.js";
import { buildDxf } from "./construction.dxf.js";
import { buildIfc } from "./construction.ifc.js";
import { CAPABILITY_CONTRACTS } from "./construction.extensions.js";
import type { Implementation } from "./construction.extensions.js";
import { DesignError } from "./construction.geometry.js";
import { AiRenderModel, ConstructionDesignModel, ExtensionAdapterModel, RuleWatchModel, SiteProgressModel } from "./construction.model.js";
import { LOGGABLE_WORK, MAXIMUM_PROGRESS_ENTRIES_PER_ORGANISATION, learnFromEntries, parseProgressPayload } from "./construction.siteprogress.js";
import type { SiteProgressEntry } from "./construction.siteprogress.js";
import { AiRenderError, MAXIMUM_GUIDE_IMAGE_BYTES, MAXIMUM_PROMPT_CHARACTERS, aiRenderNotReadyReason, checkBudget, composeRenderPrompt, parseImageDataUrl, readAiRenderConfig, renderWithOpenRouter, startOfIndianDay, startOfIndianMonth } from "./construction.airender.js";
import type { AiRenderConfig, ImageFetch } from "./construction.airender.js";
import { createHash } from "node:crypto";
import { FETCH_TIMEOUT_MILLISECONDS, RULE_WATCH_AGENT, WATCH_SOURCES, checkSource, markReviewed, recordOutcome } from "./construction.rulewatch.js";
import type { Fetcher, WatchState } from "./construction.rulewatch.js";
import { analyseWithRegistry } from "./construction.pipeline.js";
import { handleMcpMessage } from "./construction.mcp.js";
import { PRODUCTIVITY_PACK, estimateSchedule, parseScheduleOptions } from "./construction.schedule.js";
import type { McpDesignStore } from "./construction.mcp.js";
import { buildCivilMindHandoff } from "./construction.handoff.js";
import { CivilMindUnavailable, createHttpDataSource, readCivilMindConfig } from "./construction.civilmindClient.js";
import type { CivilMindAuth, CivilMindDataSource } from "./construction.civilmindClient.js";
import { CivilMindRejection, ratesFromMaterialItems } from "./construction.civilmindIntegration.js";
import { RegistryError, activeEntryFor, attestEntry, builtinHost, promoteEntry, proposeEntry, rejectEntry, removeEntry, rollbackCapability, startingEntries } from "./construction.registry.js";
import type { AdapterHost, RegistryEntry } from "./construction.registry.js";
import { listRulePacks } from "./construction.rulepacks.js";
import {
  SIGN_OFF_STATEMENT, isRecord, isValidObjectId, parseAnalysePayload, parseAttestationPayload, parseConstructionInput, parseDesignPayload, parseManifestPayload, parseSignOffPayload,
} from "./construction.validation.js";
import type { AdapterManifest, ConstructionDesign, ConstructionInput, DesignAnalysis, SignOff } from "./construction.types.js";
import { multiAuthRole } from "./construction.crmImports.js";
import type { RoleBasedRequest } from "./construction.crmImports.js";

interface ApiSuccess<Data> { ok: true; message: string; data: Data }
interface ApiError { ok: false; message: string; errors?: string[] }
type ConstructionResponse<Data> = Response<ApiSuccess<Data> | ApiError>;

const sendSuccess = <Data>(response: ConstructionResponse<Data>, statusCode: number, message: string, data: Data): void => { response.status(statusCode).json({ ok: true, message, data }); };

const sendError = (response: Response, statusCode: number, message: string, errors?: string[]): void => { response.status(statusCode).json(errors && errors.length > 0 ? { ok: false, message, errors } : { ok: false, message }); };

const handleUnexpectedError = (response: Response, error: unknown, operationName: string, failureMessage: string): void => {
  if (error instanceof DesignError) { sendError(response, 422, error.message); return; }
  if (error instanceof RegistryError) { sendError(response, error.statusCode, error.message); return; }
  if (error instanceof CivilMindRejection) { response.status(error.statusCode).json(error.toBody()); return; }
  if (error instanceof mongoose.Error.ValidationError) { sendError(response, 400, "The data is invalid", Object.entries(error.errors).map(([fieldPath, fieldError]) => `${fieldPath}: ${fieldError.message}`)); return; }
  if (isRecord(error) && error.code === 11000) { sendError(response, 409, "That name or id is already used in this organisation"); return; }
  console.error(`${operationName} failed`, error);
  sendError(response, 500, failureMessage);
};

const readParameter = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

const readIds = <Name extends string>(request: Request, response: Response, names: Name[]): ({ organizationId: string } & Record<Name, string>) | null => {
  const organizationId = readParameter(request.params.organizationId);
  if (!isValidObjectId(organizationId)) { sendError(response, 400, "Invalid organization ID"); return null; }
  const ids: Record<string, string> = { organizationId };
  for (const name of names) {
    const value = readParameter(request.params[name]);
    if (name === "adapterId" || name === "changeId" ? !value : !isValidObjectId(value)) { sendError(response, 400, `Invalid ${name.replace(/Id$/, "")} ID`); return null; }
    ids[name] = value as string;
  }
  return ids as { organizationId: string } & Record<Name, string>;
};

const actorOf = (request: Request): string => (request as RoleBasedRequest).user?.userId ?? "unknown";

/* ---------------------------------------------------------------- plug-in host */

/**
 * Where plug-ins that are not built in may run. Only https services whose host name is in CONSTRUCTION_EXTENSION_HOSTS
 * (comma separated) are called, so a tool cannot make the server reach into the company network.
 */
type FetchReply = { ok: boolean; status: number; json(): Promise<unknown> };
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<FetchReply>;
const allowedHosts = (): string[] => (typeof process !== "undefined" ? (process.env.CONSTRUCTION_EXTENSION_HOSTS ?? "") : "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
const httpImplementation = (manifest: AdapterManifest): Implementation | null => {
  let url: URL;
  try { url = new URL(manifest.entry); } catch { return null; }
  if (url.protocol !== "https:" || !allowedHosts().includes(url.hostname.toLowerCase())) return null;
  const fetchFunction = (globalThis as unknown as { fetch?: FetchLike }).fetch;
  if (!fetchFunction) return null;
  return async (input) => {
    const reply = await Promise.race([
      fetchFunction(`${url.origin}${url.pathname.replace(/\/$/, "")}/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ capabilityId: manifest.capabilityId, version: manifest.version, input }) }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The tool took longer than 20 seconds")), 20000)),
    ]);
    if (!reply.ok) throw new Error(`The tool answered ${reply.status}`);
    return reply.json();
  };
};
export const serverHost: AdapterHost = { resolve: (manifest) => (manifest.runtime === "httpService" ? httpImplementation(manifest) : builtinHost.resolve(manifest)) };

/* ---------------------------------------------------------------- registry persistence */

const toEntry = (document: { manifest: AdapterManifest; stage: RegistryEntry["stage"]; isBuiltin: boolean; latestReport: RegistryEntry["latestReport"]; attestation: RegistryEntry["attestation"]; history: RegistryEntry["history"] }): RegistryEntry => ({
  adapterId: document.manifest.adapterId, manifest: JSON.parse(JSON.stringify(document.manifest)) as AdapterManifest, stage: document.stage, isBuiltin: document.isBuiltin,
  latestReport: document.latestReport ? (JSON.parse(JSON.stringify(document.latestReport)) as RegistryEntry["latestReport"]) : null,
  attestation: document.attestation ? (JSON.parse(JSON.stringify(document.attestation)) as RegistryEntry["attestation"]) : null,
  history: JSON.parse(JSON.stringify(document.history)) as RegistryEntry["history"],
});
/** The first time an organisation opens the bay, the built-in tools and the watchlist are added for it. */
const loadEntries = async (organizationId: string): Promise<RegistryEntry[]> => {
  let documents = await ExtensionAdapterModel.find({ organizationId });
  if (documents.length === 0) {
    await ExtensionAdapterModel.insertMany(startingEntries().map((entry) => ({ organizationId, manifest: entry.manifest, stage: entry.stage, isBuiltin: entry.isBuiltin, latestReport: null, attestation: null, history: entry.history })));
    documents = await ExtensionAdapterModel.find({ organizationId });
  }
  return documents.map(toEntry);
};
const saveEntries = async (organizationId: string, entries: RegistryEntry[]): Promise<void> => {
  await ExtensionAdapterModel.bulkWrite(entries.map((entry) => ({
    updateOne: { filter: { organizationId, "manifest.adapterId": entry.adapterId }, update: { $set: { manifest: entry.manifest, stage: entry.stage, isBuiltin: entry.isBuiltin, latestReport: entry.latestReport, attestation: entry.attestation, history: entry.history } }, upsert: true },
  })));
};

/* ---------------------------------------------------------------- views */

const toDesignView = (document: ConstructionDesign & { snapshot?: unknown }) => {
  const plain = JSON.parse(JSON.stringify(document)) as Record<string, unknown> & { signOff: { designHash: string } | null; snapshot?: { designHash?: string } };
  return { ...plain, isSignOffCurrent: Boolean(plain.signOff && plain.snapshot?.designHash && plain.signOff.designHash === plain.snapshot.designHash) };
};
const snapshotOf = (analysis: DesignAnalysis) => ({ designHash: analysis.designHash, packVersion: analysis.compliance.packVersion, floorsLabel: analysis.summary.floorsLabel, builtUpAreaSquareFeet: analysis.summary.builtUpAreaSquareFeet, totalCost: analysis.quantities.total, overall: analysis.compliance.overall });
const fileNameFor = (name: string, extension: string): string => `${name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "building-design"}.${extension}`;

/* ---------------------------------------------------------------- analysis and export */

/* ---------------------------------------------------------------- CivilMind data (rates and projects) */

const configuredSource = (): CivilMindDataSource | null => {
  const config = readCivilMindConfig(typeof process !== "undefined" ? process.env : {});
  return config ? createHttpDataSource(config) : null;
};
let civilMindSource: CivilMindDataSource | null = configuredSource();
/** Lets the CivilMind backend read its own database instead of calling its API: hand in an object that fits CivilMindDataSource. */
export const setCivilMindDataSource = (source: CivilMindDataSource | null): void => { civilMindSource = source; };
const authOf = (request: Request): CivilMindAuth => ({
  ...(typeof request.headers.authorization === "string" ? { authorization: request.headers.authorization } : {}),
  ...(typeof request.headers.cookie === "string" ? { cookie: request.headers.cookie } : {}),
});

/** GET /:organizationId/civilmind/rates : the studio's price inputs from CivilMind's material items, and which of the 42 keys still use sample rates. */
export const civilMindRates = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    if (!civilMindSource) { sendSuccess(response, 200, "Rates", { isConnected: false, notice: "CivilMind is not connected (CIVILMIND_API_BASE_URL is not set). Sample rates are used.", prices: null, fromCivilMind: [], keptSample: [] }); return; }
    const report = ratesFromMaterialItems(await civilMindSource.materialItems(ids.organizationId, authOf(request)));
    sendSuccess(response, 200, "Rates", { isConnected: true, notice: `${report.fromCivilMind.length} of 42 rates come from CivilMind; the rest use labelled sample rates.`, prices: report.fromCivilMind.length > 0 ? report.prices : null, fromCivilMind: report.fromCivilMind, keptSample: report.keptSample });
  } catch (error) {
    if (error instanceof CivilMindUnavailable) { sendSuccess(response, 200, "Rates", { isConnected: false, notice: `${error.message}. Sample rates are used.`, prices: null, fromCivilMind: [], keptSample: [] }); return; }
    handleUnexpectedError(response, error, "civilMindRates", "Could not read the rates");
  }
};

/** GET /:organizationId/civilmind/projects : the project list for the drop-down. */
export const civilMindProjects = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    if (!civilMindSource) { sendSuccess(response, 200, "Projects", { isConnected: false, projects: [] }); return; }
    sendSuccess(response, 200, "Projects", { isConnected: true, projects: await civilMindSource.projects(ids.organizationId, authOf(request)) });
  } catch (error) {
    if (error instanceof CivilMindUnavailable) { sendSuccess(response, 200, "Projects", { isConnected: false, projects: [] }); return; }
    handleUnexpectedError(response, error, "civilMindProjects", "Could not read the projects");
  }
};

export const listPacks = (_request: Request, response: ConstructionResponse<unknown>): void => { sendSuccess(response, 200, "Rule packs", listRulePacks()); };

export const analyse = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const parsed = parseAnalysePayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The design is not valid", parsed.errors); return; }
    const entries = await loadEntries(ids.organizationId);
    sendSuccess(response, 200, "Analysis", await analyseWithRegistry(parsed.value.input, parsed.value.prices, entries, serverHost));
  } catch (error) {
    handleUnexpectedError(response, error, "analyse", "Could not analyse the design");
  }
};

/** MCP front door. Read-only: an assistant can check and read, never save, sign off or spend money. */
export const mcpEndpoint = async (request: Request, response: Response): Promise<void> => {
  try {
    const organizationId = String(request.params.organizationId ?? "");
    if (!isValidObjectId(organizationId)) { response.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid organisation" } }); return; }
    const store: McpDesignStore = {
      list: async () => (await ConstructionDesignModel.find({ organizationId }).sort({ updatedAt: -1 }).limit(200)).map((design) => ({ designId: String(design._id), name: design.name, updatedAt: new Date(design.updatedAt as Date).toISOString() })),
      get: async (designId) => {
        const design = await ConstructionDesignModel.findOne({ _id: designId, organizationId });
        if (!design) return null;
        const view = toDesignView(design) as { isSignOffCurrent: boolean };
        return { designId: String(design._id), name: design.name, input: design.input as ConstructionInput, signedForThisVersion: view.isSignOffCurrent };
      },
    };
    const reply = await handleMcpMessage(request.body, store);
    if (reply === null) { response.status(202).end(); return; }
    response.status(200).json(reply);
  } catch (error) {
    handleUnexpectedError(response as ConstructionResponse<unknown>, error, "mcp", "Could not answer the MCP request");
  }
};

const toProgressEntry = (document: { _id: unknown; designId?: unknown; workKey: string; date: string; quantityDone: number; unit?: string; skilledWorkerDays: number; helperWorkerDays?: number; note?: string; recordedBy?: string; createdAt?: unknown }): SiteProgressEntry => ({
  entryId: String(document._id), designId: document.designId ? String(document.designId) : null, workKey: document.workKey, date: document.date, quantityDone: document.quantityDone, unit: document.unit ?? "",
  skilledWorkerDays: document.skilledWorkerDays, helperWorkerDays: document.helperWorkerDays ?? 0, note: document.note ?? "", recordedBy: document.recordedBy ?? "", createdAt: document.createdAt ? new Date(document.createdAt as string | Date).toISOString() : "",
});
const loadProgress = async (organizationId: string): Promise<SiteProgressEntry[]> => (await SiteProgressModel.find({ organizationId }).sort({ date: -1, createdAt: -1 }).limit(MAXIMUM_PROGRESS_ENTRIES_PER_ORGANISATION)).map(toProgressEntry);

export const listSiteProgress = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const entries = await loadProgress(ids.organizationId);
    sendSuccess(response, 200, "Site progress", { entries: entries.slice(0, 500), figures: learnFromEntries(entries).figures, work: LOGGABLE_WORK(), totalEntries: entries.length });
  } catch (error) {
    handleUnexpectedError(response, error, "listSiteProgress", "Could not load the site progress");
  }
};

export const addSiteProgress = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const parsed = parseProgressPayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The entry is not valid", parsed.errors); return; }
    if ((await SiteProgressModel.countDocuments({ organizationId: ids.organizationId })) >= MAXIMUM_PROGRESS_ENTRIES_PER_ORGANISATION) { sendError(response, 409, `Up to ${MAXIMUM_PROGRESS_ENTRIES_PER_ORGANISATION} entries can be kept. Export and remove old ones first.`); return; }
    if (parsed.value.designId && !(await ConstructionDesignModel.exists({ _id: parsed.value.designId, organizationId: ids.organizationId }))) { sendError(response, 404, "Design not found"); return; }
    const created = await SiteProgressModel.create({ ...parsed.value, organizationId: ids.organizationId, recordedBy: actorOf(request) });
    sendSuccess(response, 201, "Entry recorded", toProgressEntry(created));
  } catch (error) {
    handleUnexpectedError(response, error, "addSiteProgress", "Could not record the entry");
  }
};

export const deleteSiteProgress = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["entryId"]);
    if (!ids) return;
    const removed = await SiteProgressModel.findOneAndDelete({ _id: ids.entryId, organizationId: ids.organizationId });
    if (!removed) { sendError(response, 404, "Entry not found"); return; }
    sendSuccess(response, 200, "Entry removed", { entryId: String(removed._id) });
  } catch (error) {
    handleUnexpectedError(response, error, "deleteSiteProgress", "Could not remove the entry");
  }
};

export const scheduleEstimate = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const parsed = parseAnalysePayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The design is not valid", parsed.errors); return; }
    const options = parseScheduleOptions(isRecord(request.body) ? request.body.options : undefined);
    if (!options.isValid) { sendError(response, 400, "The schedule options are not valid", options.errors); return; }
    const entries = await loadEntries(ids.organizationId);
    const analysis = await analyseWithRegistry(parsed.value.input, parsed.value.prices, entries, serverHost);
    const learned = learnFromEntries(await loadProgress(ids.organizationId));
    const explicitKeys = new Set(options.value.overrides.map((override) => override.workKey));
    const merged = { ...options.value, overrides: [...options.value.overrides, ...learned.overrides.filter((override) => !explicitKeys.has(override.workKey))] };
    sendSuccess(response, 200, "Labour and time estimate", { designHash: analysis.designHash, schedule: estimateSchedule(analysis, merged), siteFigures: learned.figures.filter((figure) => figure.isUsed).map((figure) => figure.workKey) });
  } catch (error) {
    handleUnexpectedError(response, error, "scheduleEstimate", "Could not estimate the labour and time");
  }
};
export const productivityPack = (_request: Request, response: ConstructionResponse<unknown>): void => { sendSuccess(response, 200, "Productivity pack", PRODUCTIVITY_PACK); };

export type ExportKind = "ifc" | "dxf" | "civilmind";
const exportFile = (kind: ExportKind, input: ConstructionInput, name: string, signOff: SignOff | null = null) => {
  const analysis = analyseDesign(input);
  if (kind === "civilmind") return { fileName: `${fileNameFor(name, "json").replace(/\.json$/, "")}-civilmind-handoff.json`, mimeType: "application/json", content: JSON.stringify(buildCivilMindHandoff(name, input, analysis, signOff), null, 2) };
  const content = kind === "ifc" ? buildIfc(input, analysis, name) : buildDxf(analysis, name);
  return { fileName: fileNameFor(name, kind), mimeType: kind === "ifc" ? "application/x-step" : "image/vnd.dxf", content };
};
const exportStateless = (kind: ExportKind) => async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const body: unknown = request.body;
    const parsed = parseConstructionInput(isRecord(body) ? body.input : undefined);
    if (!parsed.isValid) { sendError(response, 400, "The design is not valid", parsed.errors); return; }
    const name = isRecord(body) && typeof body.name === "string" && body.name.trim() ? body.name.trim() : "Building design";
    sendSuccess(response, 200, `${kind.toUpperCase()} file`, exportFile(kind, parsed.value, name));
  } catch (error) {
    handleUnexpectedError(response, error, "exportStateless", "Could not make the file");
  }
};

/* ---------------------------------------------------------------- designs */

export const listDesigns = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const designs = await ConstructionDesignModel.find({ organizationId: ids.organizationId }).sort({ updatedAt: -1 }).limit(500);
    sendSuccess(response, 200, "Designs", designs.map(toDesignView));
  } catch (error) {
    handleUnexpectedError(response, error, "listDesigns", "Could not load the designs");
  }
};

export const getDesign = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const design = await ConstructionDesignModel.findOne({ _id: ids.designId, organizationId: ids.organizationId });
    if (!design) { sendError(response, 404, "Design not found"); return; }
    sendSuccess(response, 200, "Design", toDesignView(design));
  } catch (error) {
    handleUnexpectedError(response, error, "getDesign", "Could not load the design");
  }
};

export const createDesign = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const parsed = parseDesignPayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The design is not valid", parsed.errors); return; }
    if ((await ConstructionDesignModel.countDocuments({ organizationId: ids.organizationId })) >= MAXIMUM_DESIGNS_PER_ORGANISATION) { sendError(response, 409, "Too many designs; delete old ones first"); return; }
    const analysis = analyseDesign(parsed.value.input);
    const created = await ConstructionDesignModel.create({
      organizationId: new Types.ObjectId(ids.organizationId), name: parsed.value.name, input: parsed.value.input, snapshot: snapshotOf(analysis),
      projectId: parsed.value.projectId ? new Types.ObjectId(parsed.value.projectId) : null,
      signOff: null, createdBy: isValidObjectId(actorOf(request)) ? new Types.ObjectId(actorOf(request)) : null,
    });
    sendSuccess(response, 201, "Design saved", toDesignView(created));
  } catch (error) {
    handleUnexpectedError(response, error, "createDesign", "Could not save the design");
  }
};

export const updateDesign = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const parsed = parseDesignPayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The design is not valid", parsed.errors); return; }
    const analysis = analyseDesign(parsed.value.input);
    const updated = await ConstructionDesignModel.findOneAndUpdate(
      { _id: ids.designId, organizationId: ids.organizationId },
      { $set: { name: parsed.value.name, input: parsed.value.input, snapshot: snapshotOf(analysis), projectId: parsed.value.projectId ? new Types.ObjectId(parsed.value.projectId) : null } },
      { new: true, runValidators: true }
    );
    if (!updated) { sendError(response, 404, "Design not found"); return; }
    sendSuccess(response, 200, "Design saved", toDesignView(updated));
  } catch (error) {
    handleUnexpectedError(response, error, "updateDesign", "Could not save the design");
  }
};

export const deleteDesign = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const result = await ConstructionDesignModel.deleteOne({ _id: ids.designId, organizationId: ids.organizationId });
    if (result.deletedCount === 0) { sendError(response, 404, "Design not found"); return; }
    sendSuccess(response, 200, "Design removed", { designId: ids.designId });
  } catch (error) {
    handleUnexpectedError(response, error, "deleteDesign", "Could not remove the design");
  }
};

export const exportDesign = (kind: ExportKind) => async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const design = await ConstructionDesignModel.findOne({ _id: ids.designId, organizationId: ids.organizationId });
    if (!design) { sendError(response, 404, "Design not found"); return; }
    sendSuccess(response, 200, `${kind.toUpperCase()} file`, exportFile(kind, design.input, design.name, design.signOff));
  } catch (error) {
    handleUnexpectedError(response, error, "exportDesign", "Could not make the file");
  }
};

export const signOffDesign = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const parsed = parseSignOffPayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The sign-off is not valid", parsed.errors); return; }
    const design = await ConstructionDesignModel.findOne({ _id: ids.designId, organizationId: ids.organizationId });
    if (!design) { sendError(response, 404, "Design not found"); return; }
    const analysis = analyseDesign(design.input);
    if (analysis.compliance.overall === "hasFailures") { sendError(response, 409, `${analysis.compliance.counts.fail} check(s) fail. Fix them before an engineer signs.`); return; }
    design.signOff = { ...parsed.value, statement: SIGN_OFF_STATEMENT, designHash: analysis.designHash, signedAt: new Date(), recordedBy: actorOf(request) };
    design.snapshot = snapshotOf(analysis);
    await (design as unknown as { save(): Promise<unknown> }).save();
    sendSuccess(response, 200, "Sign-off recorded", toDesignView(design));
  } catch (error) {
    handleUnexpectedError(response, error, "signOffDesign", "Could not record the sign-off");
  }
};

export const clearSignOff = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const updated = await ConstructionDesignModel.findOneAndUpdate({ _id: ids.designId, organizationId: ids.organizationId }, { $set: { signOff: null } }, { new: true });
    if (!updated) { sendError(response, 404, "Design not found"); return; }
    sendSuccess(response, 200, "Sign-off cleared", toDesignView(updated));
  } catch (error) {
    handleUnexpectedError(response, error, "clearSignOff", "Could not clear the sign-off");
  }
};

/* ---------------------------------------------------------------- extension bay */

const contractsView = () => Object.values(CAPABILITY_CONTRACTS).map((contract) => ({
  capabilityId: contract.capabilityId, title: contract.title, description: contract.description, safetyCritical: contract.safetyCritical, inputSummary: contract.inputSummary, outputSummary: contract.outputSummary,
  goldenCases: contract.goldenCases.map((goldenCase) => ({ caseId: goldenCase.caseId, description: goldenCase.description })),
}));

export const listExtensions = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    sendSuccess(response, 200, "Extension bay", { contracts: contractsView(), adapters: await loadEntries(ids.organizationId) });
  } catch (error) {
    handleUnexpectedError(response, error, "listExtensions", "Could not load the extension bay");
  }
};

export const proposeExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const parsed = parseManifestPayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The tool is not valid", parsed.errors); return; }
    const entries = await loadEntries(ids.organizationId);
    const entry = proposeEntry(entries, parsed.value, actorOf(request));
    await saveEntries(ids.organizationId, [entry]);
    sendSuccess(response, 201, "Tool proposed", entry);
  } catch (error) {
    handleUnexpectedError(response, error, "proposeExtension", "Could not add the tool");
  }
};

export const promoteExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["adapterId"]);
    if (!ids) return;
    const entries = await loadEntries(ids.organizationId);
    const outcome = await promoteEntry(entries, ids.adapterId, serverHost, actorOf(request));
    await saveEntries(ids.organizationId, entries);
    sendSuccess(response, 200, outcome.moved ? `Moved to ${outcome.entry.stage}` : "Not moved: some gates did not pass", { moved: outcome.moved, entry: outcome.entry });
  } catch (error) {
    handleUnexpectedError(response, error, "promoteExtension", "Could not run the gates");
  }
};

export const attestExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["adapterId"]);
    if (!ids) return;
    const parsed = parseAttestationPayload(request.body);
    if (!parsed.isValid) { sendError(response, 400, "The attestation is not valid", parsed.errors); return; }
    const entries = await loadEntries(ids.organizationId);
    const entry = attestEntry(entries, ids.adapterId, parsed.value);
    await saveEntries(ids.organizationId, [entry]);
    sendSuccess(response, 200, "Attestation recorded", entry);
  } catch (error) {
    handleUnexpectedError(response, error, "attestExtension", "Could not record the attestation");
  }
};

export const rejectExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["adapterId"]);
    if (!ids) return;
    const reason = isRecord(request.body) && typeof request.body.reason === "string" ? request.body.reason.trim().slice(0, 300) : "";
    const entries = await loadEntries(ids.organizationId);
    const entry = rejectEntry(entries, ids.adapterId, reason, actorOf(request));
    await saveEntries(ids.organizationId, [entry]);
    sendSuccess(response, 200, "Tool rejected", entry);
  } catch (error) {
    handleUnexpectedError(response, error, "rejectExtension", "Could not reject the tool");
  }
};

export const rollbackExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const capabilityId = isRecord(request.body) && typeof request.body.capabilityId === "string" ? request.body.capabilityId : "";
    const entries = await loadEntries(ids.organizationId);
    const outcome = rollbackCapability(entries, capabilityId as CapabilityId, actorOf(request));
    await saveEntries(ids.organizationId, [outcome.restored, outcome.retired]);
    sendSuccess(response, 200, `${outcome.restored.manifest.name} is active again`, { restored: outcome.restored, retired: outcome.retired });
  } catch (error) {
    handleUnexpectedError(response, error, "rollbackExtension", "Could not roll back");
  }
};

export const deleteExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["adapterId"]);
    if (!ids) return;
    const entries = await loadEntries(ids.organizationId);
    removeEntry(entries, ids.adapterId);
    await ExtensionAdapterModel.deleteOne({ organizationId: ids.organizationId, "manifest.adapterId": ids.adapterId });
    sendSuccess(response, 200, "Tool removed", { adapterId: ids.adapterId });
  } catch (error) {
    handleUnexpectedError(response, error, "deleteExtension", "Could not remove the tool");
  }
};

export const runExtension = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const body: unknown = request.body;
    const capabilityId = isRecord(body) && typeof body.capabilityId === "string" ? body.capabilityId : "";
    if (!(capabilityId in CAPABILITY_CONTRACTS)) { sendError(response, 400, "Unknown capability"); return; }
    const entries = await loadEntries(ids.organizationId);
    const active = activeEntryFor(entries, capabilityId as CapabilityId);
    const implementation = active ? serverHost.resolve(active.manifest) : null;
    if (!active || !implementation) { sendError(response, 409, "No runnable tool is active for that capability"); return; }
    sendSuccess(response, 200, `Ran ${active.manifest.name}`, { adapterId: active.adapterId, output: await implementation(isRecord(body) ? body.input : undefined) });
  } catch (error) {
    handleUnexpectedError(response, error, "runExtension", "The tool failed");
  }
};


/* ---------------------------------------------------------------- rule watch */

/** The real network call: obeys the size cap and the timeout, and identifies itself honestly. */
const networkFetcher: Fetcher = async (url, options) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMilliseconds || FETCH_TIMEOUT_MILLISECONDS);
  try {
    const reply = await fetch(url, { signal: controller.signal, redirect: "follow", headers: { "User-Agent": `${RULE_WATCH_AGENT}/1.0`, Accept: options.wantText ? "text/html,text/plain;q=0.9,*/*;q=0.5" : "*/*" } });
    const hash = createHash("sha256");
    const chunks: Buffer[] = [];
    let total = 0;
    if (reply.body) {
      const reader = reply.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > options.maximumBytes) { controller.abort(); throw new Error("the file is larger than the allowed size"); }
        hash.update(value);
        if (options.wantText) chunks.push(Buffer.from(value));
      }
    }
    return { status: reply.status, contentType: reply.headers.get("content-type") ?? "", text: options.wantText ? Buffer.concat(chunks).toString("utf8") : null, sha256: hash.digest("hex"), byteLength: total };
  } finally {
    clearTimeout(timer);
  }
};

const loadWatchStates = async (organizationId: string): Promise<Map<string, WatchState>> => {
  const documents = await RuleWatchModel.find({ organizationId }).lean();
  return new Map(documents.map((document) => [document.sourceId, { sourceId: document.sourceId, latest: (document.latest ?? null) as WatchState["latest"], changes: (document.changes ?? []) as WatchState["changes"] }]));
};
const saveWatchState = async (organizationId: string, state: WatchState): Promise<void> => {
  await RuleWatchModel.updateOne({ organizationId, sourceId: state.sourceId }, { $set: { latest: state.latest, changes: state.changes } }, { upsert: true });
};
const watchView = (states: Map<string, WatchState>) => ({
  notice: "The studio only tells you that a page changed. It never edits a rule. A licensed engineer reads the new order and, if it matters, updates the rule pack by hand.",
  sources: WATCH_SOURCES.map((source) => {
    const state = states.get(source.sourceId) ?? null;
    const last = state?.latest ? Date.parse(state.latest.checkedAt) : Number.NaN;
    return { ...source, latest: state?.latest ? { ...state.latest, links: state.latest.links.length } : null, changes: state?.changes ?? [], nextCheckAllowedAt: Number.isFinite(last) ? new Date(last + source.minimumHoursBetweenChecks * 3_600_000).toISOString() : null };
  }),
});

const pause = (milliseconds: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, milliseconds); });

/** Looks at the chosen pages one after another with a pause between them. */
export const runRuleWatch = async (organizationId: string, sourceId: string | null, fetcher: Fetcher = networkFetcher, pauseMilliseconds = 2000): Promise<Map<string, WatchState>> => {
  const states = await loadWatchStates(organizationId);
  const chosen = WATCH_SOURCES.filter((source) => !sourceId || source.sourceId === sourceId);
  for (const [index, source] of chosen.entries()) {
    if (index > 0) await pause(pauseMilliseconds);
    const outcome = await checkSource(source, states.get(source.sourceId) ?? null, fetcher, new Date());
    const next = recordOutcome(states.get(source.sourceId) ?? null, source.sourceId, outcome);
    if (!outcome.skipped) { states.set(source.sourceId, next); await saveWatchState(organizationId, next); }
  }
  return states;
};

/**
 * Optional: call once at server start to check every organisation's watch list on a timer. The developer decides the
 * interval and where organisation ids come from; the per-page minimum interval still applies.
 *   startRuleWatchSchedule(24, async () => (await Organization.find({}, "_id")).map((organization) => String(organization._id)));
 */
export const startRuleWatchSchedule = (everyHours: number, organisationIds: () => Promise<string[]>): NodeJS.Timeout => {
  const timer = setInterval(() => {
    void organisationIds().then(async (ids) => { for (const id of ids) await runRuleWatch(id, null); }).catch((error) => { console.error("scheduled rule watch failed", error); });
  }, Math.max(1, everyHours) * 3_600_000);
  timer.unref();
  return timer;
};

export const getRuleWatch = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    sendSuccess(response, 200, "Rule watch", watchView(await loadWatchStates(ids.organizationId)));
  } catch (error) {
    handleUnexpectedError(response, error, "getRuleWatch", "Could not load the rule watch");
  }
};

export const checkRuleWatch = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    const body: unknown = request.body;
    const sourceId = isRecord(body) && typeof body.sourceId === "string" ? body.sourceId : null;
    if (sourceId !== null && !WATCH_SOURCES.some((source) => source.sourceId === sourceId)) { sendError(response, 400, "That page is not on the watch list"); return; }
    sendSuccess(response, 200, "Checked", watchView(await runRuleWatch(ids.organizationId, sourceId)));
  } catch (error) {
    handleUnexpectedError(response, error, "checkRuleWatch", "Could not check the pages");
  }
};

export const reviewRuleWatchChange = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["changeId"]);
    if (!ids) return;
    const body: unknown = request.body;
    const note = isRecord(body) && typeof body.note === "string" ? body.note : "";
    const states = await loadWatchStates(ids.organizationId);
    for (const state of states.values()) {
      const updated = markReviewed(state, ids.changeId, actorOf(request), note, new Date());
      if (updated) { await saveWatchState(ids.organizationId, updated); states.set(state.sourceId, updated); sendSuccess(response, 200, "Marked as read", watchView(states)); return; }
    }
    sendError(response, 404, "Change not found");
  } catch (error) {
    handleUnexpectedError(response, error, "reviewRuleWatchChange", "Could not mark the change");
  }
};


/* ---------------------------------------------------------------- AI photo render */

const networkImageFetch: ImageFetch = async (url, init) => {
  const reply = await fetch(url, init);
  return { ok: reply.ok, status: reply.status, json: () => reply.json() as Promise<unknown>, text: () => reply.text() };
};

interface AiRenderRow { _id: Types.ObjectId; designId: Types.ObjectId; designHash: string; view: string; prompt: string; provider: string; model: string; estimatedCostInr: number; status: "done" | "failed"; errorMessage: string; guideImage?: string; resultImage?: string; createdAt: Date }
const aiRenderView = (row: AiRenderRow, withImages: boolean) => ({
  renderId: String(row._id), designId: String(row.designId), designHash: row.designHash, view: row.view, prompt: row.prompt, provider: row.provider, model: row.model, estimatedCostInr: row.estimatedCostInr,
  status: row.status, errorMessage: row.errorMessage, createdAt: row.createdAt.toISOString(),
  ...(withImages ? { guideImage: row.guideImage ?? "", resultImage: row.resultImage ?? "" } : {}),
});

const aiRenderUsage = async (organizationId: string, config: AiRenderConfig, now: Date) => {
  const [monthRows, rendersToday] = await Promise.all([
    AiRenderModel.aggregate<{ total: number; count: number }>([{ $match: { organizationId: new Types.ObjectId(organizationId), status: "done", createdAt: { $gte: startOfIndianMonth(now) } } }, { $group: { _id: null, total: { $sum: "$estimatedCostInr" }, count: { $sum: 1 } } }]),
    AiRenderModel.countDocuments({ organizationId, status: "done", createdAt: { $gte: startOfIndianDay(now) } }),
  ]);
  const spent = monthRows[0]?.total ?? 0;
  return { spentThisMonthInr: Math.round(spent * 100) / 100, rendersThisMonth: monthRows[0]?.count ?? 0, rendersToday, config };
};

const aiStatusView = (usage: Awaited<ReturnType<typeof aiRenderUsage>>) => {
  const { config } = usage;
  const reason = aiRenderNotReadyReason(config);
  return {
    isReady: reason === null, notReadyReason: reason, providerId: config.providerId, model: reason === null ? config.model : "",
    estimatedCostPerImageInr: config.estimatedCostPerImageInr, monthlyCapInr: config.monthlyCapInr, dailyLimit: config.dailyLimit,
    spentThisMonthInr: usage.spentThisMonthInr, rendersThisMonth: usage.rendersThisMonth, rendersToday: usage.rendersToday,
    notice: "The picture is an AI impression, not a drawing. It can move windows, change floor heights or add details. The plan, elevations and rule check remain the record. Costs shown are estimates from the configured price; the provider's bill is the real figure.",
  };
};

export const getAiRenderStatus = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, []);
    if (!ids) return;
    sendSuccess(response, 200, "AI render status", aiStatusView(await aiRenderUsage(ids.organizationId, readAiRenderConfig(process.env), new Date())));
  } catch (error) {
    handleUnexpectedError(response, error, "getAiRenderStatus", "Could not load the AI render status");
  }
};

export const listAiRenders = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const rows = await AiRenderModel.find({ organizationId: ids.organizationId, designId: ids.designId }).select("-guideImage -resultImage").sort({ createdAt: -1 }).limit(60).lean();
    sendSuccess(response, 200, "AI renders", rows.map((row) => aiRenderView(row as unknown as AiRenderRow, false)));
  } catch (error) {
    handleUnexpectedError(response, error, "listAiRenders", "Could not load the AI renders");
  }
};

/** Makes one AI render. The send function is injectable for tests. */
export const createAiRenderWith = (send: ImageFetch, environment: Record<string, string | undefined>) => async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["designId"]);
    if (!ids) return;
    const config = readAiRenderConfig(environment);
    const notReady = aiRenderNotReadyReason(config);
    if (notReady) { sendError(response, 503, notReady); return; }
    const body: unknown = request.body;
    if (!isRecord(body)) { sendError(response, 400, "The request is not valid"); return; }
    const guide = parseImageDataUrl(body.guideImage, MAXIMUM_GUIDE_IMAGE_BYTES);
    if (!guide.ok) { sendError(response, 400, guide.reason); return; }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (prompt.length < 20 || prompt.length > MAXIMUM_PROMPT_CHARACTERS) { sendError(response, 400, `The description must be 20 to ${MAXIMUM_PROMPT_CHARACTERS} characters.`); return; }
    const view = typeof body.view === "string" ? body.view.slice(0, 40) : "";
    const design = await ConstructionDesignModel.findOne({ _id: ids.designId, organizationId: ids.organizationId });
    if (!design) { sendError(response, 404, "Design not found. Save the design first."); return; }
    const now = new Date();
    const usage = await aiRenderUsage(ids.organizationId, config, now);
    const decision = checkBudget(config, usage.spentThisMonthInr, usage.rendersToday);
    if (!decision.allowed) { sendError(response, 429, decision.reason); return; }
    const designHash = design.snapshot?.designHash ?? "";
    const actor = isValidObjectId(actorOf(request)) ? new Types.ObjectId(actorOf(request)) : null;
    const guideImage = `data:${guide.mimeType};base64,${guide.base64}`;
    try {
      const resultImage = await renderWithOpenRouter(config, guideImage, composeRenderPrompt(prompt), send);
      const created = await AiRenderModel.create({ organizationId: ids.organizationId, designId: ids.designId, designHash, view, prompt, provider: config.providerId, model: config.model, estimatedCostInr: config.estimatedCostPerImageInr, status: "done", guideImage, resultImage, createdBy: actor });
      sendSuccess(response, 201, "AI render ready", { render: aiRenderView(created.toObject() as unknown as AiRenderRow, true), status: aiStatusView(await aiRenderUsage(ids.organizationId, config, new Date())) });
    } catch (error) {
      if (error instanceof AiRenderError) {
        await AiRenderModel.create({ organizationId: ids.organizationId, designId: ids.designId, designHash, view, prompt, provider: config.providerId, model: config.model, estimatedCostInr: 0, status: "failed", errorMessage: error.message.slice(0, 400), createdBy: actor });
        sendError(response, error.statusCode, error.message);
        return;
      }
      throw error;
    }
  } catch (error) {
    handleUnexpectedError(response, error, "createAiRender", "Could not make the AI render");
  }
};
export const createAiRender = createAiRenderWith(networkImageFetch, process.env);

export const getAiRender = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["renderId"]);
    if (!ids) return;
    const row = await AiRenderModel.findOne({ _id: ids.renderId, organizationId: ids.organizationId }).lean();
    if (!row) { sendError(response, 404, "AI render not found"); return; }
    sendSuccess(response, 200, "AI render", aiRenderView(row as unknown as AiRenderRow, true));
  } catch (error) {
    handleUnexpectedError(response, error, "getAiRender", "Could not load the AI render");
  }
};

export const deleteAiRender = async (request: Request, response: ConstructionResponse<unknown>): Promise<void> => {
  try {
    const ids = readIds(request, response, ["renderId"]);
    if (!ids) return;
    const removed = await AiRenderModel.findOneAndDelete({ _id: ids.renderId, organizationId: ids.organizationId });
    if (!removed) { sendError(response, 404, "AI render not found"); return; }
    sendSuccess(response, 200, "AI render removed", { renderId: ids.renderId });
  } catch (error) {
    handleUnexpectedError(response, error, "deleteAiRender", "Could not remove the AI render");
  }
};

/* ---------------------------------------------------------------- routes */

const designRoles = multiAuthRole(...CONSTRUCTION_DESIGN_ROLES);
const adminRoles = multiAuthRole(...EXTENSION_ADMIN_ROLES);

export const ConstructionRoutes = Router();
ConstructionRoutes.get("/:organizationId/rule-packs", designRoles, listPacks);
ConstructionRoutes.get("/:organizationId/civilmind/rates", designRoles, civilMindRates);
ConstructionRoutes.get("/:organizationId/civilmind/projects", designRoles, civilMindProjects);
ConstructionRoutes.post("/:organizationId/mcp", designRoles, mcpEndpoint);
ConstructionRoutes.post("/:organizationId/schedule", designRoles, scheduleEstimate);
ConstructionRoutes.get("/:organizationId/schedule/productivity", designRoles, productivityPack);
ConstructionRoutes.get("/:organizationId/site-progress", designRoles, listSiteProgress);
ConstructionRoutes.post("/:organizationId/site-progress", designRoles, addSiteProgress);
ConstructionRoutes.delete("/:organizationId/site-progress/:entryId", adminRoles, deleteSiteProgress);
ConstructionRoutes.get("/:organizationId/mcp", designRoles, (_request, response) => { response.status(405).set("Allow", "POST").json({ message: "Send MCP messages with POST." }); });
ConstructionRoutes.post("/:organizationId/analyse", designRoles, analyse);
ConstructionRoutes.post("/:organizationId/export/ifc", designRoles, exportStateless("ifc"));
ConstructionRoutes.post("/:organizationId/export/dxf", designRoles, exportStateless("dxf"));
ConstructionRoutes.post("/:organizationId/export/civilmind", designRoles, exportStateless("civilmind"));
ConstructionRoutes.get("/:organizationId/designs", designRoles, listDesigns);
ConstructionRoutes.post("/:organizationId/designs", designRoles, createDesign);
ConstructionRoutes.get("/:organizationId/designs/:designId", designRoles, getDesign);
ConstructionRoutes.put("/:organizationId/designs/:designId", designRoles, updateDesign);
ConstructionRoutes.delete("/:organizationId/designs/:designId", designRoles, deleteDesign);
ConstructionRoutes.get("/:organizationId/designs/:designId/export/ifc", designRoles, exportDesign("ifc"));
ConstructionRoutes.get("/:organizationId/designs/:designId/export/dxf", designRoles, exportDesign("dxf"));
ConstructionRoutes.get("/:organizationId/designs/:designId/export/civilmind", designRoles, exportDesign("civilmind"));
ConstructionRoutes.post("/:organizationId/designs/:designId/sign-off", designRoles, signOffDesign);
ConstructionRoutes.delete("/:organizationId/designs/:designId/sign-off", designRoles, clearSignOff);
ConstructionRoutes.get("/:organizationId/ai-render/status", designRoles, getAiRenderStatus);
ConstructionRoutes.get("/:organizationId/designs/:designId/ai-renders", designRoles, listAiRenders);
ConstructionRoutes.post("/:organizationId/designs/:designId/ai-renders", designRoles, createAiRender);
ConstructionRoutes.get("/:organizationId/ai-renders/:renderId", designRoles, getAiRender);
ConstructionRoutes.delete("/:organizationId/ai-renders/:renderId", adminRoles, deleteAiRender);
ConstructionRoutes.get("/:organizationId/rule-watch", designRoles, getRuleWatch);
ConstructionRoutes.post("/:organizationId/rule-watch/check", adminRoles, checkRuleWatch);
ConstructionRoutes.post("/:organizationId/rule-watch/changes/:changeId/review", adminRoles, reviewRuleWatchChange);
ConstructionRoutes.get("/:organizationId/extensions", designRoles, listExtensions);
ConstructionRoutes.post("/:organizationId/extensions", adminRoles, proposeExtension);
// "run" and "rollback" before "/:adapterId" so they are never read as a tool id.
ConstructionRoutes.post("/:organizationId/extensions/run", designRoles, runExtension);
ConstructionRoutes.post("/:organizationId/extensions/rollback", adminRoles, rollbackExtension);
ConstructionRoutes.post("/:organizationId/extensions/:adapterId/promote", adminRoles, promoteExtension);
ConstructionRoutes.post("/:organizationId/extensions/:adapterId/attest", adminRoles, attestExtension);
ConstructionRoutes.post("/:organizationId/extensions/:adapterId/reject", adminRoles, rejectExtension);
ConstructionRoutes.delete("/:organizationId/extensions/:adapterId", adminRoles, deleteExtension);

export default ConstructionRoutes;
