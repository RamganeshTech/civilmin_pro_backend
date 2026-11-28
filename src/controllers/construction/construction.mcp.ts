/**
 * Model Context Protocol (MCP) front door for the Building Studio.
 *
 * Lets an AI assistant (Claude or another MCP client) call the studio's own checks in plain English. The assistant
 * never gets a back door: every tool below runs the same rule engine, structure pre-design and quantity code the screens
 * use, and the tools are READ-ONLY.
 *
 *   What an assistant CAN do:   check a design against the rule pack, read quantities, read the structure pre-design,
 *                               build a draft CivilMind hand-over, list or read saved designs.
 *   What it can NEVER do here:  save or change a design, record or clear an engineer's sign-off, change the extension
 *                               bay, run an AI render (it costs money), or call the rule watch. Those stay with people.
 *
 * Every answer says the result is a draft for engineer review, never "compliant".
 *
 * Transport: plain JSON-RPC 2.0 over one HTTP POST (no streaming), the simplest form of the protocol. The protocol
 * versions listed below are those this was written against; it has not been run against a live MCP client [Verify].
 */
import { analyseDesign } from "./construction.analysis.js";
import { buildCivilMindHandoff } from "./construction.handoff.js";
import { listRulePacks } from "./construction.rulepacks.js";
import { estimateSchedule, parseScheduleOptions } from "./construction.schedule.js";
import { parseConstructionInput } from "./construction.validation.js";
import type { ConstructionInput } from "./construction.types.js";

export const MCP_SERVER_NAME = "rams-building-studio-tn";
export const MCP_SERVER_VERSION = "0.1.0-draft";
export const MCP_SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const MCP_REVIEW_NOTICE = "Draft result from RAMS TECH CIRCLE / Build My Business Building Studio. It is a compliance check for a licensed engineer to review. It is not an approval and not a statement that the design is compliant. Rule data may still be marked draft.";

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** Where saved designs come from. The service supplies it; tests supply a fake. */
export interface McpDesignStore {
  list(): Promise<{ designId: string; name: string; updatedAt: string }[]>;
  get(designId: string): Promise<{ designId: string; name: string; input: ConstructionInput; signedForThisVersion: boolean } | null>;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonObject;
}

const DESIGN_INPUT_SCHEMA: JsonObject = {
  type: "object",
  description: "The design. Tamil Nadu only. Units are metres unless stated. Missing optional fields take the studio defaults.",
  required: ["plot", "building"],
  properties: {
    jurisdiction: { type: "string", enum: ["TN"] },
    location: { type: "object", properties: { city: { type: "string" }, district: { type: "string" }, planningAuthority: { type: "string", description: "For example cmda" } } },
    plot: { type: "object", required: ["widthMetres", "depthMetres", "roadWidthMetres"], properties: { widthMetres: { type: "number" }, depthMetres: { type: "number" }, roadWidthMetres: { type: "number" }, frontFacing: { type: "string", enum: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] }, areaType: { type: "string", description: "other, continuousBuilding or ews. Must be what the local body declared (Rule 30)." } } },
    building: { type: "object", properties: { kind: { type: "string", description: "independentHouse or apartment" }, groundFloorUse: { type: "string" }, upperFloors: { type: "integer", minimum: 0 }, floorHeightMetres: { type: "number" }, dwellingUnits: { type: "integer", minimum: 1 }, bedroomsPerUnit: { type: "integer", minimum: 1 } } },
    structure: { type: "object", properties: { soilBearingCapacityKnPerSquareMetre: { type: "number" }, seismicZone: { type: "string" }, concreteGrade: { type: ["string", "null"] }, steelGrade: { type: "string" } } },
  },
};

export const MCP_TOOLS: McpToolDefinition[] = [
  { name: "list_rule_packs", description: "List the rule packs the studio checks against, with version and whether the data is draft or engineer-verified.", inputSchema: { type: "object", properties: {} } },
  { name: "check_design", description: "Check a design against the Tamil Nadu rule pack. Returns each rule with what is required, what the design has, and the working. The overall answer is at most 'ready for engineer review'.", inputSchema: { type: "object", required: ["input"], properties: { input: DESIGN_INPUT_SCHEMA } } },
  { name: "design_quantities", description: "Quantity take-off and cost for a design, in Indian units and rupees. Rates marked 'sample' are placeholders, not a price book.", inputSchema: { type: "object", required: ["input"], properties: { input: DESIGN_INPUT_SCHEMA } } },
  { name: "structure_predesign", description: "IS 456 pre-design of slab, beam, columns and footings. A starting point for the structural engineer, not a structural design.", inputSchema: { type: "object", required: ["input"], properties: { input: DESIGN_INPUT_SCHEMA } } },
  { name: "time_estimate", description: "Labour and time estimate: worker-days, working days per activity, critical path and a low to high range. Work with no productivity figure is marked cost-derived (low confidence). A draft for engineer review, not a programme.", inputSchema: { type: "object", required: ["input"], properties: { input: DESIGN_INPUT_SCHEMA, options: { type: "object", description: "startDate (YYYY-MM-DD), workingDaysPerWeek (5, 6 or 7), defaultWorkers, workersByActivity, weatherAllowancePercentage, curingGapDays" } } } },
  { name: "civilmind_handoff", description: "Build the draft CivilMind Pro hand-over file for a design. Always marked as not approved unless an engineer has signed this exact version.", inputSchema: { type: "object", required: ["input"], properties: { input: DESIGN_INPUT_SCHEMA, name: { type: "string" } } } },
  { name: "list_saved_designs", description: "List the designs saved in this organisation (name and last change only).", inputSchema: { type: "object", properties: {} } },
  { name: "get_saved_design", description: "Read one saved design's input and whether an engineer has signed this exact version.", inputSchema: { type: "object", required: ["designId"], properties: { designId: { type: "string" } } } },
];

/* ------------------------------------------------------------------ tool calls */

export interface ToolOutcome { isError: boolean; text: string }
const failure = (text: string): ToolOutcome => ({ isError: true, text });
const success = (payload: unknown): ToolOutcome => ({ isError: false, text: JSON.stringify({ notice: MCP_REVIEW_NOTICE, result: payload }, null, 2) });

const readDesign = (argumentsObject: JsonObject): { ok: true; input: ConstructionInput } | { ok: false; outcome: ToolOutcome } => {
  const parsed = parseConstructionInput(argumentsObject.input);
  return parsed.isValid ? { ok: true, input: parsed.value } : { ok: false, outcome: failure(`The design is not valid: ${parsed.errors.join("; ")}`) };
};

export const callMcpTool = async (name: string, argumentsValue: unknown, store: McpDesignStore): Promise<ToolOutcome> => {
  const argumentsObject = isObject(argumentsValue) ? argumentsValue : {};
  switch (name) {
    case "list_rule_packs":
      return success(listRulePacks().map((pack) => ({ packId: pack.packId, title: pack.title, version: pack.version, dataStatus: pack.dataStatus, verifiedBy: pack.verifiedBy, effectiveFrom: pack.effectiveFrom, summary: pack.summary })));
    case "check_design": {
      const design = readDesign(argumentsObject);
      if (!design.ok) return design.outcome;
      const analysis = analyseDesign(design.input);
      const { compliance } = analysis;
      return success({ designHash: analysis.designHash, packId: compliance.packId, packVersion: compliance.packVersion, packDataStatus: compliance.packDataStatus, overall: compliance.overall, overallMessage: compliance.overallMessage, counts: compliance.counts, results: compliance.results.map((result) => ({ ruleId: result.ruleId, title: result.title, clause: result.clause, status: result.status, dataStatus: result.dataStatus, required: result.required, provided: result.provided, calculation: result.calculation, note: result.note })) });
    }
    case "design_quantities": {
      const design = readDesign(argumentsObject);
      if (!design.ok) return design.outcome;
      const analysis = analyseDesign(design.input);
      return success({ designHash: analysis.designHash, quantities: analysis.quantities });
    }
    case "structure_predesign": {
      const design = readDesign(argumentsObject);
      if (!design.ok) return design.outcome;
      const analysis = analyseDesign(design.input);
      return success({ designHash: analysis.designHash, structure: analysis.structure });
    }
    case "time_estimate": {
      const design = readDesign(argumentsObject);
      if (!design.ok) return design.outcome;
      const options = parseScheduleOptions(argumentsObject.options);
      if (!options.isValid) return failure(`The options are not valid: ${options.errors.join("; ")}`);
      const analysis = analyseDesign(design.input);
      return success({ designHash: analysis.designHash, schedule: estimateSchedule(analysis, options.value) });
    }
    case "civilmind_handoff": {
      const design = readDesign(argumentsObject);
      if (!design.ok) return design.outcome;
      const analysis = analyseDesign(design.input);
      const label = typeof argumentsObject.name === "string" && argumentsObject.name.trim() ? argumentsObject.name.trim().slice(0, 120) : "Building design";
      return success(buildCivilMindHandoff(label, design.input, analysis, null));
    }
    case "list_saved_designs":
      return success(await store.list());
    case "get_saved_design": {
      const designId = typeof argumentsObject.designId === "string" ? argumentsObject.designId : "";
      if (!/^[0-9a-fA-F]{24}$/.test(designId)) return failure("designId must be a 24-character id from list_saved_designs.");
      const found = await store.get(designId);
      return found ? success(found) : failure("Design not found.");
    }
    default:
      return failure(`Unknown tool: ${name}`);
  }
};

/* ------------------------------------------------------------------ JSON-RPC */

export interface JsonRpcResponse { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } }
const rpcError = (id: string | number | null, code: number, message: string): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * Handles one JSON-RPC message. Returns null for a notification (the caller answers 202 with no body).
 * Batches are not supported; send one message per request.
 */
export const handleMcpMessage = async (message: unknown, store: McpDesignStore): Promise<JsonRpcResponse | null> => {
  if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(null, -32600, "Send one JSON-RPC 2.0 message per request.");
  const id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  const isNotification = !("id" in message);
  const params = isObject(message.params) ? message.params : {};
  if (isNotification) return null;
  switch (message.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (MCP_SUPPORTED_PROTOCOLS as readonly string[]).includes(asked) ? asked : MCP_SUPPORTED_PROTOCOLS[0];
      return { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION }, instructions: `${MCP_REVIEW_NOTICE} Tamil Nadu only. Tools are read-only: saving, sign-off and AI renders are done by people in the studio.` } };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      if (!MCP_TOOLS.some((tool) => tool.name === name)) return rpcError(id, -32602, `Unknown tool: ${name || "(none)"}`);
      try {
        const outcome = await callMcpTool(name, params.arguments, store);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: outcome.text }], isError: outcome.isError } };
      } catch {
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "The studio could not complete that check." }], isError: true } };
      }
    }
    default:
      return rpcError(id, -32601, `Method not supported: ${message.method}`);
  }
};
