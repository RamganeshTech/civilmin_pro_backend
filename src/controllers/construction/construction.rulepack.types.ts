import type { BuildingKind } from "./construction.constants.js";
import type { RoomKind, RuleDataStatus, RuleTopic } from "./construction.types.js";

/**
 * A rule pack is DATA: one file per state holds its tables, thresholds, clause numbers, source links, amendments and
 * whether a licensed engineer has verified it. The engine (construction.rules.ts) only knows the rule KINDS below, so
 * a new gazette amendment or a new state is an edit to one data file, never to the engine.
 */
export type MeasureValue = number | string | boolean;
export type Measures = Record<string, MeasureValue>;
export interface Condition { measure: string; op: "<=" | ">=" | "<" | ">" | "==" | "!="; value: MeasureValue }
/** Bands are ascending with an inclusive upper bound; upTo null means "no upper limit". */
export interface Band { upTo: number | null; value: number }
export interface SideRow { heightUpToMetres: number | null; plotWidthUpToMetres: number | null; minimumMetres: number; applyTo: "oneSide" | "bothSides" }

interface RuleBase {
  ruleId: string;
  title: string;
  clause: string;
  topic: RuleTopic;
  dataStatus: RuleDataStatus;
  appliesWhen?: Condition[];
  note?: string;
}
export interface MinimumByBandRule extends RuleBase { kind: "minimumByBand"; driver: string; driverLabel: string; measure: string; measureLabel: string; bands: Band[] }
export interface SideSetbackRule extends RuleBase { kind: "sideSetbacks"; rows: SideRow[] }
export interface LimitRule extends RuleBase { kind: "maximum" | "minimum"; measure: string; measureLabel: string; unit: string; limit: number }
export interface HighRiseRule extends RuleBase { kind: "highRise"; parameter: string }
export interface ClassificationRule extends RuleBase { kind: "classification" }
export interface RoomSizeRule extends RuleBase { kind: "roomSizes"; minimums: Partial<Record<RoomKind, { areaSquareMetres: number; widthMetres: number }>> }
export interface StairRule extends RuleBase { kind: "stairs"; maximumRiserMillimetres: number; minimumTreadMillimetres: number; minimumWidthMetres: Record<BuildingKind, number> }
export interface ConcreteGradeRule extends RuleBase { kind: "concreteGrade" }
export interface SeismicDetailingRule extends RuleBase { kind: "seismicDetailing" }
export interface DataMissingRule extends RuleBase { kind: "dataMissing"; whatIsNeeded: string }
/** Residential parking from Annexure IV Part I(1): spaces by dwelling floor area, with a visitor allowance. */
export interface ParkingResidentialRule extends RuleBase {
  kind: "parkingResidential";
  /** Corporation and municipal areas, then panchayat areas: floor-area limits (m²) between the bands. */
  corporation: { noParkingUpTo: number; twoWheelerOnlyUpTo: number; halfCarUpTo: number; carPerSquareMetres: number };
  panchayat: { noParkingUpTo: number; twoWheelerOnlyUpTo: number; halfCarUpTo: number; carPerSquareMetres: number };
  visitorPercentage: number;
  visitorsFromUnits: number;
}
export interface ManualConfirmRule extends RuleBase { kind: "manualConfirm"; instruction: string }

export type RuleDefinition =
  | MinimumByBandRule | SideSetbackRule | LimitRule | HighRiseRule | ClassificationRule | RoomSizeRule | StairRule
  | ConcreteGradeRule | SeismicDetailingRule | DataMissingRule | ManualConfirmRule | ParkingResidentialRule;

export interface PackSource { title: string; url: string; accessed: string; note: string }
export interface PackAmendment { reference: string; date: string; status: "applied" | "reportedNotVerified"; summary: string }
export interface PackParameter { value: number; pendingValue: number | null; pendingReference: string }

export interface RulePack {
  packId: string;
  jurisdiction: "TN";
  title: string;
  version: string;
  effectiveFrom: string;
  /** engineerVerified only after a licensed engineer has checked every table against the gazette. */
  dataStatus: RuleDataStatus;
  verifiedBy: string | null;
  summary: string;
  sources: PackSource[];
  amendments: PackAmendment[];
  parameters: Record<string, PackParameter>;
  rules: RuleDefinition[];
}
