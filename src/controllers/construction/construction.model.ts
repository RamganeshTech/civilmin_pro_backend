import { FACADE_COMPONENT_IDS, FACADE_SIDES } from "./construction.facadeCatalogue.js";
import mongoose, { Schema } from "mongoose";
import {
  ADAPTER_PERMISSIONS, ADAPTER_RUNTIMES, ADAPTER_STAGES, AREA_TYPES, BUILDING_KINDS, CAPABILITY_IDS, COMPASS_DIRECTIONS, CONCRETE_GRADES, ELEVATION_STYLES, EXPOSURE_CONDITIONS,
  GROUND_FLOOR_USES, PLANNING_AUTHORITIES, SEISMIC_ZONES, SOIL_TYPES, STEEL_GRADES, SUPPORTED_JURISDICTIONS,
} from "./construction.constants.js";
import type { ConstructionDesign, ExtensionAdapter } from "./construction.types.js";

const withoutId = { _id: false } as const;
const text = (defaultValue: string, maximumLength = 200) => ({ type: String, trim: true, maxlength: maximumLength, default: defaultValue });

const InputSchema = new Schema(
  {
    jurisdiction: { type: String, enum: [...SUPPORTED_JURISDICTIONS], default: "TN" },
    location: { type: new Schema({ city: text("", 120), district: text("", 120), planningAuthority: { type: String, enum: [...PLANNING_AUTHORITIES], default: "dtcp" } }, withoutId), default: () => ({}) },
    plot: {
      type: new Schema({
        widthMetres: { type: Number, min: 3, max: 200, required: true }, depthMetres: { type: Number, min: 3, max: 300, required: true }, roadWidthMetres: { type: Number, min: 1.5, max: 100, required: true },
        frontFacing: { type: String, enum: [...COMPASS_DIRECTIONS], default: "E" }, areaType: { type: String, enum: [...AREA_TYPES], default: "other" },
      }, withoutId),
      required: true,
    },
    building: {
      type: new Schema({
        kind: { type: String, enum: [...BUILDING_KINDS], default: "independentHouse" }, groundFloorUse: { type: String, enum: [...GROUND_FLOOR_USES], default: "habitable" },
        upperFloors: { type: Number, min: 0, max: 5, default: 2 }, floorHeightMetres: { type: Number, min: 2.9, max: 4.5, default: 3 }, plinthHeightMetres: { type: Number, min: 0.15, max: 1.5, default: 0.6 },
        parapetHeightMetres: { type: Number, min: 0.6, max: 1.5, default: 1 }, footprintWidthMetres: { type: Number, min: 3, max: 100, default: null }, footprintDepthMetres: { type: Number, min: 3, max: 100, default: null },
        dwellingUnits: { type: Number, min: 1, max: 60, default: 1 }, bedroomsPerUnit: { type: Number, min: 1, max: 6, default: 2 }, elevationStyle: { type: String, enum: [...ELEVATION_STYLES], default: "contemporary" },
      }, withoutId),
      required: true,
    },
    facade: {
      type: [new Schema({
        componentId: { type: String, enum: [...FACADE_COMPONENT_IDS], required: true }, side: { type: String, enum: [...FACADE_SIDES], required: true },
        level: { type: Number, min: 0, max: 5, default: 0 }, centreMetres: { type: Number, min: -50, max: 300, default: 0 }, widthMetres: { type: Number, min: 0.3, max: 30, default: 2 },
        heightMetres: { type: Number, min: 0.3, max: 4.5, default: 1 }, finish: { type: String, maxlength: 40, default: "" },
      }, withoutId)],
      default: () => [],
    },
    structure: {
      type: new Schema({
        targetGridMetres: { type: Number, min: 2.5, max: 6.5, default: 3.8 }, exposure: { type: String, enum: [...EXPOSURE_CONDITIONS], default: "moderate" }, soilType: { type: String, enum: [...SOIL_TYPES], default: "medium" },
        soilBearingCapacityKnPerSquareMetre: { type: Number, min: 50, max: 800, default: 150 }, seismicZone: { type: String, enum: [...SEISMIC_ZONES], default: "III" },
        basicWindSpeedMetresPerSecond: { type: Number, min: 33, max: 55, default: 50 }, concreteGrade: { type: String, enum: [...CONCRETE_GRADES, null], default: null }, steelGrade: { type: String, enum: [...STEEL_GRADES], default: "Fe500D" },
      }, withoutId),
      default: () => ({}),
    },
  },
  withoutId
);

const SignOffSchema = new Schema(
  {
    engineerName: { type: String, required: true, maxlength: 120 }, registrationNumber: { type: String, required: true, maxlength: 60 }, registrationBody: { type: String, required: true, maxlength: 120 },
    statement: { type: String, required: true, maxlength: 600 }, designHash: { type: String, required: true, maxlength: 40 }, signedAt: { type: Date, default: Date.now }, recordedBy: { type: String, default: "" },
  },
  withoutId
);

/** Saved on every save so lists can show cost and verdict without recomputing every design. */
const SnapshotSchema = new Schema(
  {
    designHash: text("", 40), packVersion: text("", 40), floorsLabel: text("", 20), builtUpAreaSquareFeet: { type: Number, default: 0 }, totalCost: { type: Number, default: 0 },
    overall: { type: String, enum: ["hasFailures", "needsReview", "readyForEngineerReview", ""], default: "" },
  },
  withoutId
);

const DesignSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "OrganizationModel", required: true },
    projectId: { type: Schema.Types.ObjectId, ref: "ProjectModel", default: null },
    name: { type: String, trim: true, required: true, maxlength: 120 },
    input: { type: InputSchema, required: true },
    snapshot: { type: SnapshotSchema, default: () => ({}) },
    signOff: { type: SignOffSchema, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "UserModel", default: null },
  },
  { timestamps: true }
);
DesignSchema.index({ organizationId: 1, updatedAt: -1 });

const ManifestSchema = new Schema(
  {
    adapterId: { type: String, required: true, maxlength: 80 }, name: { type: String, required: true, maxlength: 120 }, capabilityId: { type: String, enum: [...CAPABILITY_IDS], required: true },
    version: text("0.0.0", 40), runtime: { type: String, enum: [...ADAPTER_RUNTIMES], required: true }, entry: text("", 300), checksumSha256: text("", 64), description: text("", 600),
    permissions: { type: [{ type: String, enum: [...ADAPTER_PERMISSIONS] }], default: [] },
    source: { type: new Schema({ repositoryUrl: text("", 300), commitOrTag: text("", 80), licence: text("unknown", 40), licenceVerified: { type: Boolean, default: false }, note: text("", 400) }, withoutId), required: true },
  },
  withoutId
);
const GateSchema = new Schema({ gateId: String, title: String, passed: Boolean, detail: String }, withoutId);
const ReportSchema = new Schema(
  {
    ranAt: Date, stage: { type: String, enum: [...ADAPTER_STAGES] }, gates: { type: [GateSchema], default: [] }, goldenPassed: Number, goldenTotal: Number,
    shadow: { type: new Schema({ comparedAgainst: String, cases: Number, matched: Number, differed: Number, maximumRelativeDifference: Number, withinTolerance: Boolean, notes: [String] }, withoutId), default: null },
  },
  withoutId
);
const AdapterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "OrganizationModel", required: true },
    manifest: { type: ManifestSchema, required: true },
    stage: { type: String, enum: [...ADAPTER_STAGES], default: "proposed" },
    isBuiltin: { type: Boolean, default: false },
    latestReport: { type: ReportSchema, default: null },
    attestation: { type: new Schema({ engineerName: String, registrationNumber: String, statement: String, attestedAt: Date }, withoutId), default: null },
    history: { type: [new Schema({ fromStage: { type: String, default: null }, toStage: String, changedAt: Date, changedBy: String, reason: String }, withoutId)], default: [] },
  },
  { timestamps: true }
);
AdapterSchema.index({ organizationId: 1, "manifest.adapterId": 1 }, { unique: true });

export type ConstructionDesignDocument = ConstructionDesign & { snapshot: { designHash: string; packVersion: string; floorsLabel: string; builtUpAreaSquareFeet: number; totalCost: number; overall: string } };
export const ConstructionDesignModel = mongoose.model<ConstructionDesignDocument>("ConstructionDesignModel", DesignSchema);
export const ExtensionAdapterModel = mongoose.model<ExtensionAdapter>("ConstructionExtensionAdapterModel", AdapterSchema);

/** One document per organisation and watched page: the last good snapshot and the recent changes. See construction.rulewatch.ts. */
const RuleWatchSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, index: true },
    sourceId: { type: String, required: true, trim: true, maxlength: 80 },
    latest: { type: Schema.Types.Mixed, default: null },
    changes: { type: [Schema.Types.Mixed], default: [] },
  },
  { timestamps: true },
);
RuleWatchSchema.index({ organizationId: 1, sourceId: 1 }, { unique: true });
export const RuleWatchModel = mongoose.model("ConstructionRuleWatchModel", RuleWatchSchema);

/** One AI photo render: the guide picture sent, the picture received, and what it was expected to cost. Failed tries are kept at cost 0. */
const AiRenderSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, index: true },
    designId: { type: Schema.Types.ObjectId, required: true, index: true },
    designHash: { type: String, default: "" },
    view: { type: String, default: "", maxlength: 40 },
    prompt: { type: String, default: "", maxlength: 3000 },
    provider: { type: String, default: "" },
    model: { type: String, default: "" },
    estimatedCostInr: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["done", "failed"], required: true },
    errorMessage: { type: String, default: "", maxlength: 400 },
    guideImage: { type: String, default: "" },
    resultImage: { type: String, default: "" },
    createdBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);
AiRenderSchema.index({ organizationId: 1, createdAt: -1 });
export const AiRenderModel = mongoose.model("ConstructionAiRenderModel", AiRenderSchema);

/** One site progress entry: work finished, by how many skilled and helper worker-days. The company's own productivity is learned from these. */
const SiteProgressSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, index: true },
    designId: { type: Schema.Types.ObjectId, default: null, index: true },
    workKey: { type: String, required: true, maxlength: 80 },
    date: { type: String, required: true, maxlength: 10 },
    quantityDone: { type: Number, required: true, min: 0 },
    unit: { type: String, default: "", maxlength: 20 },
    skilledWorkerDays: { type: Number, required: true, min: 0 },
    helperWorkerDays: { type: Number, default: 0, min: 0 },
    note: { type: String, default: "", maxlength: 300 },
    recordedBy: { type: String, default: "" },
  },
  { timestamps: true },
);
SiteProgressSchema.index({ organizationId: 1, workKey: 1, date: -1 });
export const SiteProgressModel = mongoose.model("ConstructionSiteProgressModel", SiteProgressSchema);
