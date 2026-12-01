/**
 * Checks every payload the construction routes accept. Each parser returns { isValid: true, value } or
 * { isValid: false, errors } with errors written for the person who typed the data.
 */
import { Types } from "mongoose";
import {
  ADAPTER_PERMISSIONS, ADAPTER_RUNTIMES, AREA_TYPES, BUILDING_KINDS, CAPABILITY_IDS, COMPASS_DIRECTIONS, CONCRETE_GRADES, ELEVATION_STYLES, EXPOSURE_CONDITIONS,
  GROUND_FLOOR_USES, MAXIMUM_UPPER_FLOORS, PLANNING_AUTHORITIES, SEISMIC_ZONES, SOIL_TYPES, STEEL_GRADES, SUPPORTED_JURISDICTIONS,
} from "./construction.constants.js";
import { FACADE_COMPONENT_BY_ID, FACADE_COMPONENT_IDS, FACADE_SIDES, MAXIMUM_FACADE_PLACEMENTS } from "./construction.facadeCatalogue.js";
import type { FacadePlacementInput } from "./construction.facadeCatalogue.js";
import type { ConstructionInput, AdapterManifest, EngineerAttestation, PriceInputs } from "./construction.types.js";

type JsonRecord = Record<string, unknown>;
export type ParseResult<Value> = { isValid: true; value: Value } | { isValid: false; errors: string[] };

export const isRecord = (candidate: unknown): candidate is JsonRecord => typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
export const isValidObjectId = (candidate: unknown): candidate is string => typeof candidate === "string" && /^[0-9a-fA-F]{24}$/.test(candidate);
const readText = (value: unknown, maximumLength: number): string => (typeof value === "string" ? value.trim().slice(0, maximumLength) : "");
const isOneOf = <Option extends string>(options: readonly Option[], value: unknown): value is Option => typeof value === "string" && (options as readonly string[]).includes(value);
const readNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[,\s]/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Reads a number in range, or falls back (when given) if the field is empty; otherwise records an error. */
const readRanged = (container: JsonRecord, key: string, label: string, minimum: number, maximum: number, errors: string[], fallback?: number): number => {
  const raw = container[key];
  if ((raw === undefined || raw === null || raw === "") && fallback !== undefined) return fallback;
  const parsed = readNumber(raw);
  if (parsed === null || parsed < minimum || parsed > maximum) {
    errors.push(`${label} must be a number from ${minimum} to ${maximum}`);
    return fallback ?? minimum;
  }
  return parsed;
};
const readWhole = (container: JsonRecord, key: string, label: string, minimum: number, maximum: number, errors: string[], fallback?: number): number => {
  const value = readRanged(container, key, label, minimum, maximum, errors, fallback);
  if (!Number.isInteger(value)) {
    errors.push(`${label} must be a whole number`);
    return Math.round(value);
  }
  return value;
};
const readChoice = <Option extends string>(container: JsonRecord, key: string, label: string, options: readonly Option[], errors: string[], fallback: Option): Option => {
  const raw = container[key];
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (isOneOf(options, raw)) return raw;
  errors.push(`${label} must be one of: ${options.join(", ")}`);
  return fallback;
};
const readFootprint = (container: JsonRecord, key: string, label: string, errors: string[]): number | null => {
  const raw = container[key];
  if (raw === undefined || raw === null || raw === "") return null;
  return readRanged(container, key, label, 3, 100, errors);
};

const parseFacade = (raw: unknown, errors: string[]): FacadePlacementInput[] => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push("Facade components must be a list");
    return [];
  }
  if (raw.length > MAXIMUM_FACADE_PLACEMENTS) errors.push(`A design can carry up to ${MAXIMUM_FACADE_PLACEMENTS} facade components`);
  const result: FacadePlacementInput[] = [];
  raw.slice(0, MAXIMUM_FACADE_PLACEMENTS).forEach((item, index) => {
    const where = `Facade item ${index + 1}`;
    if (!isRecord(item) || !isOneOf(FACADE_COMPONENT_IDS, item.componentId)) {
      errors.push(`${where}: choose one of ${FACADE_COMPONENT_IDS.join(", ")}`);
      return;
    }
    // const spec = FACADE_COMPONENT_BY_ID[item.componentId];
    // const label = `${where} (${spec.label})`;
    // const side = readChoice(item, "side", `${label} side`, FACADE_SIDES, errors, spec.sides[0]);
    // if (!spec.sides.includes(side)) errors.push(`${label} can only go on the ${spec.sides.join(" or ")} facade`);

    const spec = FACADE_COMPONENT_BY_ID[item.componentId];
    const label = `${where} (${spec.label})`;
    const defaultSide = spec.sides[0];
    if (!defaultSide) {
      errors.push(`${label}: no valid facade side is configured for this component`);
      return;
    }
    const side = readChoice(item, "side", `${label} side`, FACADE_SIDES, errors, defaultSide);
    if (!spec.sides.includes(side)) errors.push(`${label} can only go on the ${spec.sides.join(" or ")} facade`);

    const finishRaw = item.finish;
    const known = spec.finishes.some((option) => option.key === finishRaw);
    if (finishRaw !== undefined && finishRaw !== null && finishRaw !== "" && !known) errors.push(`${label} finish must be one of: ${spec.finishes.map((option) => option.key).join(", ")}`);
    result.push({
      componentId: spec.id, side,
      level: readWhole(item, "level", `${label} floor`, 0, MAXIMUM_UPPER_FLOORS, errors, 0),
      centreMetres: readRanged(item, "centreMetres", `${label} position (m)`, -50, 300, errors, 0),
      widthMetres: readRanged(item, "widthMetres", `${label} width (m)`, spec.minimumWidthMetres, spec.maximumWidthMetres, errors, spec.defaultWidthMetres),
      heightMetres: readRanged(item, "heightMetres", `${label} height (m)`, spec.minimumHeightMetres, spec.maximumHeightMetres, errors, spec.defaultHeightMetres),
      // finish: known ? String(finishRaw) : spec.finishes[0].key,
      finish: known ? String(finishRaw) : (spec.finishes[0]?.key ?? ""),
    });
  });
  return result;
};

export const parseConstructionInput = (body: unknown): ParseResult<ConstructionInput> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the design as JSON"] };
  const errors: string[] = [];
  const location = isRecord(body.location) ? body.location : {};
  const plot = isRecord(body.plot) ? body.plot : {};
  const building = isRecord(body.building) ? body.building : {};
  const structure = isRecord(body.structure) ? body.structure : {};
  if (!isRecord(body.plot)) errors.push("Enter the plot size and road width");
  if (!isRecord(body.building)) errors.push("Enter the building details");

  const concreteRaw = structure.concreteGrade;
  const concreteGrade = concreteRaw === undefined || concreteRaw === null || concreteRaw === "" ? null : isOneOf(CONCRETE_GRADES, concreteRaw) ? concreteRaw : null;
  if (concreteRaw !== undefined && concreteRaw !== null && concreteRaw !== "" && concreteGrade === null) errors.push(`Concrete grade must be one of: ${CONCRETE_GRADES.join(", ")}, or empty`);

  const value: ConstructionInput = {
    jurisdiction: readChoice(body, "jurisdiction", "State", SUPPORTED_JURISDICTIONS, errors, "TN"),
    location: { city: readText(location.city, 120), district: readText(location.district, 120), planningAuthority: readChoice(location, "planningAuthority", "Planning authority", PLANNING_AUTHORITIES, errors, "dtcp") },
    plot: {
      widthMetres: readRanged(plot, "widthMetres", "Plot width (m)", 3, 200, errors),
      depthMetres: readRanged(plot, "depthMetres", "Plot depth (m)", 3, 300, errors),
      roadWidthMetres: readRanged(plot, "roadWidthMetres", "Road width (m)", 1.5, 100, errors),
      frontFacing: readChoice(plot, "frontFacing", "Front facing", COMPASS_DIRECTIONS, errors, "E"),
      areaType: readChoice(plot, "areaType", "Area type", AREA_TYPES, errors, "other"),
    },
    building: {
      kind: readChoice(building, "kind", "Building kind", BUILDING_KINDS, errors, "independentHouse"),
      groundFloorUse: readChoice(building, "groundFloorUse", "Ground floor use", GROUND_FLOOR_USES, errors, "habitable"),
      upperFloors: readWhole(building, "upperFloors", "Floors above ground", 0, MAXIMUM_UPPER_FLOORS, errors, 2),
      floorHeightMetres: readRanged(building, "floorHeightMetres", "Floor-to-floor height (m)", 2.9, 4.5, errors, 3),
      plinthHeightMetres: readRanged(building, "plinthHeightMetres", "Plinth height (m)", 0.15, 1.5, errors, 0.6),
      parapetHeightMetres: readRanged(building, "parapetHeightMetres", "Parapet height (m)", 0.6, 1.5, errors, 1),
      footprintWidthMetres: readFootprint(building, "footprintWidthMetres", "Building width (m)", errors),
      footprintDepthMetres: readFootprint(building, "footprintDepthMetres", "Building depth (m)", errors),
      dwellingUnits: readWhole(building, "dwellingUnits", "Dwelling units", 1, 60, errors, 1),
      bedroomsPerUnit: readWhole(building, "bedroomsPerUnit", "Bedrooms per unit", 1, 6, errors, 2),
      elevationStyle: readChoice(building, "elevationStyle", "Elevation style", ELEVATION_STYLES, errors, "contemporary"),
    },
    structure: {
      targetGridMetres: readRanged(structure, "targetGridMetres", "Column grid (m)", 2.5, 6.5, errors, 3.8),
      exposure: readChoice(structure, "exposure", "Exposure", EXPOSURE_CONDITIONS, errors, "moderate"),
      soilType: readChoice(structure, "soilType", "Soil type", SOIL_TYPES, errors, "medium"),
      soilBearingCapacityKnPerSquareMetre: readRanged(structure, "soilBearingCapacityKnPerSquareMetre", "Safe bearing capacity (kN/m²)", 50, 800, errors, 150),
      seismicZone: readChoice(structure, "seismicZone", "Seismic zone", SEISMIC_ZONES, errors, "III"),
      basicWindSpeedMetresPerSecond: readRanged(structure, "basicWindSpeedMetresPerSecond", "Basic wind speed (m/s)", 33, 55, errors, 50),
      concreteGrade,
      steelGrade: readChoice(structure, "steelGrade", "Steel grade", STEEL_GRADES, errors, "Fe500D"),
    },
    facade: parseFacade(body.facade, errors),
  };
  if (value.building.kind === "apartment" && value.building.groundFloorUse === "stilt" && value.building.upperFloors < 1) errors.push("A stilt apartment needs at least one floor above the stilt");
  if (value.building.kind === "independentHouse" && value.building.dwellingUnits > 4) errors.push("An independent house has up to 4 dwelling units; use 'apartment' for more");
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, value };
};

const RATE_KEY = /^[A-Za-z][A-Za-z0-9._-]{1,119}$/;
export const parsePriceInputs = (body: unknown): ParseResult<PriceInputs | null> => {
  if (body === undefined || body === null) return { isValid: true, value: null };
  if (!isRecord(body)) return { isValid: false, errors: ["Send the prices as JSON"] };
  const errors: string[] = [];
  const rates: Record<string, number> = {};
  if (isRecord(body.rates)) {
    for (const [key, raw] of Object.entries(body.rates)) {
      const parsed = readNumber(raw);
      if (!RATE_KEY.test(key) || parsed === null || parsed < 0 || parsed > 1e9) {
        errors.push(`Rate "${key}" is not valid`);
        continue;
      }
      rates[key] = parsed;
    }
  }
  let labour: PriceInputs["labour"] = null;
  if (isRecord(body.labour)) {
    labour = {
      travelAllowancePerWorkerPerDay: readRanged(body.labour, "travelAllowancePerWorkerPerDay", "Travel allowance", 0, 5000, errors, 250),
      stayAllowancePerWorkerPerDay: readRanged(body.labour, "stayAllowancePerWorkerPerDay", "Stay allowance", 0, 10000, errors, 600),
      stayBeyondKilometres: readRanged(body.labour, "stayBeyondKilometres", "Stay beyond (km)", 0, 2000, errors, 120),
      distanceKilometres: readRanged(body.labour, "distanceKilometres", "Distance from the supply point (km)", 0, 5000, errors, 0),
    };
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, value: { rates, labour, sourceName: readText(body.sourceName, 120) } };
};

export interface AnalysePayload { input: ConstructionInput; prices: PriceInputs | null }
export const parseAnalysePayload = (body: unknown): ParseResult<AnalysePayload> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the request as JSON"] };
  const input = parseConstructionInput(body.input);
  if (!input.isValid) return input;
  const prices = parsePriceInputs(body.prices);
  if (!prices.isValid) return prices;
  return { isValid: true, value: { input: input.value, prices: prices.value } };
};

export interface DesignPayload { name: string; input: ConstructionInput; projectId: string | null }
export const parseDesignPayload = (body: unknown): ParseResult<DesignPayload> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the design as JSON"] };
  const errors: string[] = [];
  const name = readText(body.name, 120);
  if (!name) errors.push("Give the design a name");
  const input = parseConstructionInput(body.input);
  if (!input.isValid) errors.push(...input.errors);
  const projectId = isValidObjectId(body.projectId) ? body.projectId : null;
  if (errors.length > 0 || !input.isValid) return { isValid: false, errors };
  return { isValid: true, value: { name, input: input.value, projectId } };
};

export interface SignOffPayload { engineerName: string; registrationNumber: string; registrationBody: string }
export const parseSignOffPayload = (body: unknown): ParseResult<SignOffPayload> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the sign-off as JSON"] };
  const errors: string[] = [];
  const engineerName = readText(body.engineerName, 120);
  const registrationNumber = readText(body.registrationNumber, 60);
  const registrationBody = readText(body.registrationBody, 120);
  if (engineerName.length < 2) errors.push("Enter the engineer's name");
  if (registrationNumber.length < 2) errors.push("Enter the engineer's registration number");
  if (registrationBody.length < 2) errors.push("Enter who issued the registration (council, corporation or authority)");
  if (body.statementAccepted !== true) errors.push("The engineer must accept the statement");
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, value: { engineerName, registrationNumber, registrationBody } };
};

export const SIGN_OFF_STATEMENT = "I have reviewed this design, its working and the rule results as they stand. I accept responsibility for what I sign, and I will sign the drawings separately. This record is not an approval by the authority.";

/* ------------------------------------------------------------------ extension bay */

export const parseManifestPayload = (body: unknown): ParseResult<AdapterManifest> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the tool as JSON"] };
  const errors: string[] = [];
  const source = isRecord(body.source) ? body.source : {};
  const adapterId = readText(body.adapterId, 80).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(adapterId)) errors.push("Tool id: 3 to 80 small letters, digits, dot, dash");
  const name = readText(body.name, 120);
  if (!name) errors.push("Give the tool a name");
  if (!isOneOf(CAPABILITY_IDS, body.capabilityId)) errors.push(`Capability must be one of: ${CAPABILITY_IDS.join(", ")}`);
  if (!isOneOf(ADAPTER_RUNTIMES, body.runtime) || body.runtime === "builtin") errors.push("Runtime must be webWorker, wasm or httpService");
  const permissions = Array.isArray(body.permissions) ? body.permissions.filter((item): item is string => typeof item === "string") : [];
  const badPermission = permissions.find((permission) => !isOneOf(ADAPTER_PERMISSIONS, permission));
  if (badPermission) errors.push(`Unknown permission "${badPermission}"`);
  if (errors.length > 0 || !isOneOf(CAPABILITY_IDS, body.capabilityId) || !isOneOf(ADAPTER_RUNTIMES, body.runtime)) return { isValid: false, errors };
  return {
    isValid: true,
    value: {
      adapterId, name, capabilityId: body.capabilityId, runtime: body.runtime, version: readText(body.version, 40) || "0.0.0", entry: readText(body.entry, 300),
      checksumSha256: readText(body.checksumSha256, 64), description: readText(body.description, 600),
      permissions: permissions.filter((permission): permission is AdapterManifest["permissions"][number] => isOneOf(ADAPTER_PERMISSIONS, permission)),
      source: { repositoryUrl: readText(source.repositoryUrl, 300), commitOrTag: readText(source.commitOrTag, 80), licence: readText(source.licence, 40) || "unknown", licenceVerified: source.licenceVerified === true, note: readText(source.note, 400) },
    },
  };
};

export const parseAttestationPayload = (body: unknown): ParseResult<Omit<EngineerAttestation, "attestedAt">> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the attestation as JSON"] };
  const errors: string[] = [];
  const engineerName = readText(body.engineerName, 120);
  const registrationNumber = readText(body.registrationNumber, 60);
  if (engineerName.length < 2) errors.push("Enter the engineer's name");
  if (registrationNumber.length < 2) errors.push("Enter the engineer's registration number");
  if (body.statementAccepted !== true) errors.push("The engineer must accept the statement");
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, value: { engineerName, registrationNumber, statement: "I reviewed the golden cases and the shadow run for this tool and accept it for use in checks that I will still review." } };
};

export const toObjectId = (value: string): Types.ObjectId => new Types.ObjectId(value);
