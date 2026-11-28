import type {
  AdapterPermission, AdapterRuntime, AdapterStage, AreaType, BuildingKind, CapabilityId, CompassDirection, ConcreteGrade, ElevationStyle, ExposureCondition,
  GroundFloorUse, Jurisdiction, PlanningAuthority, SeismicZone, SoilType, SteelGrade,
} from "./construction.constants.js";
import type { FacadeComponentId, FacadePlacementInput, FacadeSideName } from "./construction.facadeCatalogue.js";

/* ------------------------------------------------------------------ the design a person enters */

export interface SiteLocationInput { city: string; district: string; planningAuthority: PlanningAuthority }
/** Plot is a rectangle: x runs along the road frontage, y runs from the road side (0) to the rear boundary. */
export interface PlotInput { widthMetres: number; depthMetres: number; roadWidthMetres: number; frontFacing: CompassDirection; areaType: AreaType }
export interface BuildingInput {
  kind: BuildingKind;
  groundFloorUse: GroundFloorUse;
  /** Floors above the ground or stilt floor: "G + 2" has 2, "Stilt + 3" has 3. */
  upperFloors: number;
  floorHeightMetres: number;
  plinthHeightMetres: number;
  parapetHeightMetres: number;
  /** null = fill the buildable area. */
  footprintWidthMetres: number | null;
  footprintDepthMetres: number | null;
  dwellingUnits: number;
  bedroomsPerUnit: number;
  elevationStyle: ElevationStyle;
}
export interface StructureInput {
  targetGridMetres: number;
  exposure: ExposureCondition;
  soilType: SoilType;
  soilBearingCapacityKnPerSquareMetre: number;
  seismicZone: SeismicZone;
  basicWindSpeedMetresPerSecond: number;
  /** null = the lowest grade IS 456 allows for the exposure (or M25 for four storeys and more). */
  concreteGrade: ConcreteGrade | null;
  steelGrade: SteelGrade;
}
export interface ConstructionInput {
  jurisdiction: Jurisdiction;
  location: SiteLocationInput;
  plot: PlotInput;
  building: BuildingInput;
  structure: StructureInput;
  /** Facade components the client asked for. Empty = a plain elevation in the chosen style. Part of the design hash. */
  facade: FacadePlacementInput[];
}

/** CivilMind prices the screen passes in so the backend stays stateless; any missing rate falls back to the sample rate. */
export interface PriceInputs {
  rates: Record<string, number>;
  /** Labour figures for the local-versus-own-crew comparison. */
  labour: { travelAllowancePerWorkerPerDay: number; stayAllowancePerWorkerPerDay: number; stayBeyondKilometres: number; distanceKilometres: number } | null;
  sourceName: string;
}

/* ------------------------------------------------------------------ geometry */

export interface Rectangle { xMinMetres: number; yMinMetres: number; widthMetres: number; depthMetres: number }
export interface Envelope {
  plot: Rectangle;
  buildable: Rectangle;
  footprint: Rectangle;
  /** Distances the footprint keeps from each boundary. */
  setbacks: { frontMetres: number; rearMetres: number; leftMetres: number; rightMetres: number };
  /** What the rules ask for, so the screen can draw the setback lines. */
  required: { frontMetres: number; rearMetres: number; leftMetres: number; rightMetres: number };
}
export interface Level { name: string; elevationMetres: number; kind: "plinth" | "stilt" | "floor" | "terrace" | "parapet" }
export interface RoomPlan { roomId: string; name: string; kind: RoomKind; unitIndex: number; rectangle: Rectangle; areaSquareMetres: number; shortSideMetres: number; hasExternalWall: boolean }
export type RoomKind = "living" | "dining" | "kitchen" | "bedroom" | "bathroom" | "toilet" | "stair" | "lobby" | "parking" | "utility" | "lounge" | "study" | "balcony";
export interface WindowOpening { roomId: string; side: "front" | "rear" | "left" | "right"; centreMetres: number; widthMetres: number; sillMetres: number; heightMetres: number }
export interface DoorOpening { roomId: string; side: "front" | "rear" | "left" | "right" | "inside"; centreMetres: number; widthMetres: number; heightMetres: number }
export interface FloorPlan { floorIndex: number; name: string; rooms: RoomPlan[]; windows: WindowOpening[]; doors: DoorOpening[] }
export interface StairDesign {
  widthMetres: number; risersPerFloor: number; riserMillimetres: number; treadMillimetres: number; flightRunMetres: number;
  landingMetres: number; wellWidthMetres: number; wellLengthMetres: number;
}

/* ------------------------------------------------------------------ facade components */

export interface ResolvedFacadePlacement {
  placementId: string; componentId: FacadeComponentId; label: string; side: FacadeSideName; level: number; levelName: string; anchor: "storey" | "terrace" | "parapet" | "ground";
  centreMetres: number; widthMetres: number; heightMetres: number; leftMetres: number; rightMetres: number; bottomMetres: number; topMetres: number;
  projectionMetres: number; finish: string; finishLabel: string; colour: string; quantity: number; rateKey: string; isCantilever: boolean;
}
export interface FacadeCheck { checkId: string; placementId: string | null; severity: "fail" | "warn" | "info"; message: string }
export interface FacadeReport {
  placements: ResolvedFacadePlacement[];
  checks: FacadeCheck[];
  counts: { fail: number; warn: number; info: number };
  facadeWidthMetres: Record<FacadeSideName, number>;
  notice: string;
}

/* ------------------------------------------------------------------ rules */

export type RuleStatus = "pass" | "fail" | "warn" | "info" | "notChecked";
/** draft = read from public sources, not yet confirmed by a licensed engineer; engineerVerified = confirmed against the gazette. */
export type RuleDataStatus = "draft" | "engineerVerified";
export interface RuleResult {
  ruleId: string;
  title: string;
  clause: string;
  topic: RuleTopic;
  status: RuleStatus;
  dataStatus: RuleDataStatus;
  /** What the rule asks for and what the design has, as text, so the sum can be read and checked. */
  required: string;
  provided: string;
  calculation: string;
  note: string;
}
export type RuleTopic = "classification" | "setbacks" | "density" | "height" | "rooms" | "stairs" | "structure" | "services" | "access";
export interface ComplianceReport {
  packId: string;
  packVersion: string;
  packDataStatus: RuleDataStatus;
  categoryLabel: string;
  results: RuleResult[];
  counts: { pass: number; fail: number; warn: number; info: number; notChecked: number };
  /** Never "compliant": at most "ready for engineer review". */
  overall: "hasFailures" | "needsReview" | "readyForEngineerReview";
  overallMessage: string;
}

/* ------------------------------------------------------------------ structure */

export interface StructurePreDesign {
  preliminaryNotice: string;
  concreteGrade: ConcreteGrade;
  steelGrade: SteelGrade;
  coverMillimetres: { slabAndBeam: number; column: number };
  grid: { columnsAlongWidth: number; columnsAlongDepth: number; spacingWidthMetres: number; spacingDepthMetres: number; columnCount: number; positions: { xMetres: number; yMetres: number }[] };
  slab: { shortSpanMetres: number; longSpanMetres: number; isTwoWay: boolean; basicSpanToDepth: number; modificationFactor: number; effectiveDepthMillimetres: number; overallDepthMillimetres: number; calculation: string };
  beam: { spanMetres: number; widthMillimetres: number; overallDepthMillimetres: number; calculation: string };
  column: { factoredLoadKilonewtons: number; sideMillimetres: number; widthMillimetres: number; depthMillimetres: number; steelPercentage: number; barsText: string; calculation: string };
  footing: { serviceLoadKilonewtons: number; sideMillimetres: number; depthMillimetres: number; calculation: string };
  loads: { slabDeadKnPerSquareMetre: number; finishesKnPerSquareMetre: number; liveKnPerSquareMetre: number; wallLineLoadKnPerMetre: number; floorFactoredKnPerSquareMetre: number; calculation: string };
  seismic: { zoneFactor: number; fundamentalPeriodSeconds: number; spectralAcceleration: number; horizontalCoefficient: number; seismicWeightKilonewtons: number; baseShearKilonewtons: number; storeyForces: { level: string; weightKilonewtons: number; heightMetres: number; forceKilonewtons: number }[]; calculation: string };
  wind: { designSpeedMetresPerSecond: number; pressureKnPerSquareMetre: number; calculation: string };
  steelKilogramsPerSquareFoot: number;
  remarks: string[];
}

/* ------------------------------------------------------------------ quantities and cost */

export interface QuantityLine {
  lineId: string;
  group: "Earthwork and foundation" | "Frame (RCC)" | "Masonry and plaster" | "Finishes" | "Openings" | "Services and external";
  item: string;
  quantity: number;
  unit: string;
  rateKey: string;
  rate: number;
  rateSource: "civilmind" | "sample";
  amount: number;
  labourShare: number;
  basis: string;
}
export interface MaterialRequirement { materialKey: string; name: string; quantity: number; unit: string; basis: string }
export interface CrewComparison {
  manDays: number; labourCost: number; averageWagePerDay: number;
  localCrewCost: number; ownCrewCost: number; ownCrewExtraPerManDay: number; difference: number; recommendation: "local" | "own"; calculation: string;
  durationMonths: number; crewSize: number;
}
export interface QuantitiesAndCost {
  lines: QuantityLine[];
  subtotal: number; contingencyPercentage: number; contingency: number; total: number;
  builtUpAreaSquareFeet: number; costPerSquareFoot: number;
  materials: MaterialRequirement[];
  crew: CrewComparison;
  rateNotice: string;
}

/* ------------------------------------------------------------------ the full analysis */

export interface DesignSummary {
  plotAreaSquareMetres: number; plotAreaSquareFeet: number;
  footprintAreaSquareMetres: number; floorsLabel: string; storeys: number; buildingHeightMetres: number;
  builtUpAreaSquareMetres: number; builtUpAreaSquareFeet: number; floorAreaRatio: number; plotCoveragePercentage: number;
  stiltAreaSquareMetres: number;
}
export interface DesignAnalysis {
  summary: DesignSummary;
  envelope: Envelope;
  levels: Level[];
  floors: FloorPlan[];
  stair: StairDesign;
  compliance: ComplianceReport;
  structure: StructurePreDesign;
  quantities: QuantitiesAndCost;
  facade: FacadeReport;
  designHash: string;
  /** Which tool produced each part. The built-in tools unless a plug-in has been promoted. */
  providers: { capabilityId: string; adapterId: string; name: string; version: string; isBuiltin: boolean }[];
}

/* ------------------------------------------------------------------ the saved design */

export interface SignOff {
  engineerName: string;
  registrationNumber: string;
  registrationBody: string;
  statement: string;
  designHash: string;
  signedAt: Date;
  recordedBy: string;
}
export interface ConstructionDesign {
  _id: { toString(): string };
  organizationId: { toString(): string };
  projectId: { toString(): string } | null;
  name: string;
  input: ConstructionInput;
  signOff: SignOff | null;
  createdBy: { toString(): string } | null;
  createdAt: Date;
  updatedAt: Date;
}

/* ------------------------------------------------------------------ extension bay */

export interface AdapterSource { repositoryUrl: string; commitOrTag: string; licence: string; licenceVerified: boolean; note: string }
export interface AdapterManifest {
  adapterId: string;
  name: string;
  capabilityId: CapabilityId;
  version: string;
  runtime: AdapterRuntime;
  /** For httpService: the base URL; for webWorker or wasm: the file; for builtin: the key in the built-in table. */
  entry: string;
  source: AdapterSource;
  checksumSha256: string;
  permissions: AdapterPermission[];
  description: string;
}
export interface GateResult { gateId: string; title: string; passed: boolean; detail: string }
export interface CertificationReport { ranAt: Date; stage: AdapterStage; gates: GateResult[]; goldenPassed: number; goldenTotal: number; shadow: ShadowReport | null }
export interface ShadowReport { comparedAgainst: string; cases: number; matched: number; differed: number; maximumRelativeDifference: number; withinTolerance: boolean; notes: string[] }
export interface StageChange { fromStage: AdapterStage | null; toStage: AdapterStage; changedAt: Date; changedBy: string; reason: string }
export interface EngineerAttestation { engineerName: string; registrationNumber: string; statement: string; attestedAt: Date }
export interface ExtensionAdapter {
  _id: { toString(): string };
  organizationId: { toString(): string };
  manifest: AdapterManifest;
  stage: AdapterStage;
  isBuiltin: boolean;
  latestReport: CertificationReport | null;
  attestation: EngineerAttestation | null;
  history: StageChange[];
  createdAt: Date;
  updatedAt: Date;
}

export type { Jurisdiction };
