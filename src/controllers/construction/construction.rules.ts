/**
 * The rule engine. It knows only the rule KINDS in construction.rulepack.types.ts; every number comes from the pack.
 * Each result shows the sum (required, provided, calculation) so an engineer can check it by hand.
 * The overall verdict is never "compliant": at best "ready for engineer review".
 */
import type { BuildingKind, ConcreteGrade, ExposureCondition, SeismicZone } from "./construction.constants.js";
import { CONCRETE_GRADES, MINIMUM_GRADE_BY_EXPOSURE } from "./construction.constants.js";
import type {
  Band, Condition, LimitRule, Measures, MinimumByBandRule, ParkingResidentialRule, RoomSizeRule, RuleDefinition, RulePack, SideSetbackRule, StairRule,
} from "./construction.rulepack.types.js";
import type { ComplianceReport, RoomPlan, RuleResult, RuleStatus, StairDesign } from "./construction.types.js";

/** Half a centimetre: drawings are not read finer than this. */
const TOLERANCE = 0.005;

export type RuleCategory = "35a" | "35b" | "highRise";
export interface RuleContext {
  measures: Measures;
  rooms: { floorName: string; room: RoomPlan }[];
  stair: StairDesign;
  buildingKind: BuildingKind;
  concreteGrade: ConcreteGrade;
  exposure: ExposureCondition;
  seismicZone: SeismicZone;
}

const metresText = (value: number): string => `${round(value, 2)} m`;
export const round = (value: number, places = 2): number => {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};
const readNumber = (measures: Measures, name: string): number => {
  const value = measures[name];
  return typeof value === "number" ? value : Number.NaN;
};

const compare = (left: number | string | boolean | undefined, operator: Condition["op"], right: number | string | boolean): boolean => {
  if (left === undefined) return false;
  switch (operator) {
    case "==": return left === right;
    case "!=": return left !== right;
    default: {
      if (typeof left !== "number" || typeof right !== "number") return false;
      if (operator === "<=") return left <= right + 1e-9;
      if (operator === ">=") return left >= right - 1e-9;
      if (operator === "<") return left < right;
      return left > right;
    }
  }
};
export const conditionsHold = (conditions: Condition[] | undefined, measures: Measures): boolean => (conditions ?? []).every((condition) => compare(measures[condition.measure], condition.op, condition.value));

// const pickBand = (bands: Band[], driver: number): { value: number; label: string } => {
//   for (let index = 0; index < bands.length; index += 1) {
//     const band = bands[index];
//     if (band.upTo === null || driver <= band.upTo + 1e-9) {
//       const lower = index === 0 ? null : bands[index - 1].upTo;
//       const label = band.upTo === null ? `above ${lower}` : lower === null ? `up to ${band.upTo}` : `above ${lower} up to ${band.upTo}`;
//       return { value: band.value, label };
//     }
//   }
//   const last = bands[bands.length - 1];
//   return { value: last.value, label: "above the last band" };
// };

const pickBand = (bands: Band[], driver: number): { value: number; label: string } => {
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    if (!band) continue;
    if (band.upTo === null || driver <= band.upTo + 1e-9) {
      const lower = index === 0 ? null : (bands[index - 1]?.upTo ?? null);
      const label = band.upTo === null ? `above ${lower}` : lower === null ? `up to ${band.upTo}` : `above ${lower} up to ${band.upTo}`;
      return { value: band.value, label };
    }
  }
  const last = bands[bands.length - 1];
  if (!last) throw new Error("pickBand: bands array is empty");
  return { value: last.value, label: "above the last band" };
};

/** Decides which part of the rules a building falls under, from the pack's own thresholds. */
// export const classifyBuilding = (pack: RulePack, input: { buildingHeightMetres: number; dwellingUnits: number; upperFloors: number; groundFloorUse: "habitable" | "stilt" }): { category: RuleCategory; label: string; reason: string } => {
//   const highRise = pack.parameters.highRiseHeightMetres;
//   if (input.buildingHeightMetres > highRise.value + 1e-9) {

export const classifyBuilding = (pack: RulePack, input: { buildingHeightMetres: number; dwellingUnits: number; upperFloors: number; groundFloorUse: "habitable" | "stilt" }): { category: RuleCategory; label: string; reason: string } => {
  const highRise = pack.parameters.highRiseHeightMetres;
  if (!highRise) throw new Error("Rule pack is missing the highRiseHeightMetres parameter");
  if (input.buildingHeightMetres > highRise.value + 1e-9) {

    return { category: "highRise", label: "High-rise (Rule 39)", reason: `Height ${metresText(input.buildingHeightMetres)} is above the high-rise limit of ${metresText(highRise.value)}.` };
  }
  // Rule 35(1)(a) as amended by G.O.(Ms) No. 69 of 11 Mar 2024: up to 16 dwellings and up to the small-building height (14 m). Above that, Rule 35(1)(b).
  const smallHeight = pack.parameters.smallBuildingHeightMetres?.value ?? highRise.value;
  if (input.dwellingUnits <= 16 && input.buildingHeightMetres <= smallHeight + 1e-9) return { category: "35a", label: "Non-high-rise, Rule 35(1)(a)", reason: `${input.dwellingUnits} dwelling(s) is within 16 and height ${metresText(input.buildingHeightMetres)} is within ${metresText(smallHeight)}; the floor limit for this height band is checked separately.` };
  return { category: "35b", label: "Non-high-rise, Rule 35(1)(b)", reason: input.dwellingUnits > 16 ? `More than 16 dwellings (${input.dwellingUnits}), but not high-rise.` : `Height ${metresText(input.buildingHeightMetres)} is above ${metresText(smallHeight)}, but not high-rise.` };
};

const base = (rule: RuleDefinition, status: RuleStatus, required: string, provided: string, calculation: string, note = ""): RuleResult => ({
  ruleId: rule.ruleId, title: rule.title, clause: rule.clause, topic: rule.topic, status, dataStatus: rule.dataStatus, required, provided, calculation, note: note || rule.note || "",
});

const evaluateBand = (rule: MinimumByBandRule, measures: Measures): RuleResult => {
  const driver = readNumber(measures, rule.driver);
  const provided = readNumber(measures, rule.measure);
  const { value, label } = pickBand(rule.bands, driver);
  const passed = provided + TOLERANCE >= value;
  return base(rule, passed ? "pass" : "fail", `at least ${metresText(value)}`, metresText(provided), `${rule.driverLabel} ${metresText(driver)} is ${label} → ${metresText(value)} required; ${rule.measureLabel.toLowerCase()} provided ${metresText(provided)}`);
};

const evaluateSides = (rule: SideSetbackRule, measures: Measures): RuleResult => {
  const height = readNumber(measures, "buildingHeightMetres");
  const width = readNumber(measures, "plotWidthMetres");
  const left = readNumber(measures, "leftSetbackMetres");
  const right = readNumber(measures, "rightSetbackMetres");
  const row = rule.rows.find((candidate) => (candidate.heightUpToMetres === null || height <= candidate.heightUpToMetres + 1e-9) && (candidate.plotWidthUpToMetres === null || width <= candidate.plotWidthUpToMetres + 1e-9));
  if (!row) return base(rule, "notChecked", "—", `left ${metresText(left)}, right ${metresText(right)}`, `No row of the side open-space table covers height ${metresText(height)} and plot width ${metresText(width)}.`);
  const passed = row.applyTo === "oneSide" ? Math.max(left, right) + TOLERANCE >= row.minimumMetres : Math.min(left, right) + TOLERANCE >= row.minimumMetres;
  const required = row.applyTo === "oneSide" ? `at least ${metresText(row.minimumMetres)} on one side` : `at least ${metresText(row.minimumMetres)} on each side`;
  return base(rule, passed ? "pass" : "fail", required, `left ${metresText(left)}, right ${metresText(right)}`,
    `height ${metresText(height)}, plot width ${metresText(width)} → ${required}; ${row.applyTo === "oneSide" ? `larger side ${metresText(Math.max(left, right))}` : `smaller side ${metresText(Math.min(left, right))}`}`);
};

const evaluateLimit = (rule: LimitRule, measures: Measures): RuleResult => {
  const provided = readNumber(measures, rule.measure);
  const unit = rule.unit ? ` ${rule.unit}` : "";
  const passed = rule.kind === "maximum" ? provided <= rule.limit + TOLERANCE : provided + TOLERANCE >= rule.limit;
  const wording = rule.kind === "maximum" ? "at most" : "at least";
  return base(rule, passed ? "pass" : "fail", `${wording} ${rule.limit}${unit}`, `${round(provided, 2)}${unit}`, `${rule.measureLabel} ${round(provided, 2)}${unit} ${rule.kind === "maximum" ? "≤" : "≥"} ${rule.limit}${unit}`);
};

const CORPORATION_LIKE = ["cmda", "corporation", "municipality"];
const evaluateParking = (rule: ParkingResidentialRule, measures: Measures): RuleResult => {
  const units = readNumber(measures, "dwellingUnits");
  const authority = String(measures.planningAuthority ?? "");
  const bands = CORPORATION_LIKE.includes(authority) ? rule.corporation : rule.panchayat;
  const areaPerUnit = readNumber(measures, "builtUpAreaSquareMetres") / Math.max(1, units);
  let cars = 0;
  let twoWheelers = 0;
  let working: string;
  if (areaPerUnit <= bands.noParkingUpTo) working = `${round(areaPerUnit, 1)} m² per dwelling is up to ${bands.noParkingUpTo} m²: no parking.`;
  else if (areaPerUnit <= bands.twoWheelerOnlyUpTo) { twoWheelers = units; working = `${round(areaPerUnit, 1)} m² per dwelling is above ${bands.noParkingUpTo} and up to ${bands.twoWheelerOnlyUpTo} m²: 1 two-wheeler space per dwelling × ${units} = ${twoWheelers}.`; }
  else if (areaPerUnit <= bands.halfCarUpTo) { cars = Math.ceil(units / 2); twoWheelers = units; working = `${round(areaPerUnit, 1)} m² per dwelling is above ${bands.twoWheelerOnlyUpTo} and up to ${bands.halfCarUpTo} m²: 1 car space per 2 dwellings = ${cars} and 1 two-wheeler per dwelling = ${twoWheelers}.`; }
  else { cars = Math.ceil((areaPerUnit * units) / bands.carPerSquareMetres); working = `${round(areaPerUnit, 1)} m² per dwelling is above ${bands.halfCarUpTo} m²: 1 car space per ${bands.carPerSquareMetres} m² → ${round(areaPerUnit * units, 1)} ÷ ${bands.carPerSquareMetres} = ${cars} (rounded up).`; }
  if (units > rule.visitorsFromUnits) {
    const visitors = Math.round(cars * rule.visitorPercentage / 100);
    working += ` Visitors: ${rule.visitorPercentage}% of ${cars} = ${visitors}.`;
    cars += visitors;
  }
  const plotArea = readNumber(measures, "plotWidthMetres") * readNumber(measures, "plotDepthMetres");
  if (units === 1 && plotArea <= 300) {
    const cappedCars = Math.min(cars, 2);
    const cappedTwoWheelers = Math.min(twoWheelers, 2);
    if (cappedCars !== cars || cappedTwoWheelers !== twoWheelers) working += ` G.O. 16 of 2020 caps a single house on a plot up to 300 m² at 2 cars and 2 two-wheelers: ${cars} → ${cappedCars} cars, ${twoWheelers} → ${cappedTwoWheelers} two-wheelers.`;
    cars = cappedCars;
    twoWheelers = cappedTwoWheelers;
  }
  const need = `${cars} car and ${twoWheelers} two-wheeler space${cars + twoWheelers === 1 ? "" : "s"}`;
  if (cars === 0 && twoWheelers === 0) return base(rule, "pass", "no parking space needed", "none needed", working);
  return base(rule, "info", need, "layout not checked", working, "The studio does not lay out parking yet. Show these spaces (and the driveway) on the plan; the stilt floor or open front space can take them. If the stilt is enclosed it counts in FSI.");
};

const evaluateRooms = (rule: RoomSizeRule, context: RuleContext): RuleResult => {
  const failures: string[] = [];
  let checked = 0;
  for (const { floorName, room } of context.rooms) {
    const minimum = rule.minimums[room.kind];
    if (!minimum) continue;
    checked += 1;
    const problems: string[] = [];
    if (room.areaSquareMetres + 0.005 < minimum.areaSquareMetres) problems.push(`area ${round(room.areaSquareMetres, 2)} m² < ${minimum.areaSquareMetres} m²`);
    if (room.shortSideMetres + 0.005 < minimum.widthMetres) problems.push(`width ${round(room.shortSideMetres, 2)} m < ${minimum.widthMetres} m`);
    if (problems.length > 0) failures.push(`${floorName} ${room.name}: ${problems.join(", ")}`);
  }
  if (checked === 0) return base(rule, "notChecked", "—", "no rooms", "The plan has no rooms to check.");
  return base(rule, failures.length === 0 ? "pass" : "fail", "each room at or above the minimum area and width", failures.length === 0 ? `${checked} rooms checked, all pass` : `${failures.length} of ${checked} rooms short`,
    failures.length === 0 ? `${checked} rooms checked against area and least width` : failures.slice(0, 6).join("; ") + (failures.length > 6 ? `; and ${failures.length - 6} more` : ""));
};

const evaluateStairs = (rule: StairRule, context: RuleContext): RuleResult => {
  const { stair, buildingKind } = context;
  const minimumWidth = rule.minimumWidthMetres[buildingKind];
  const problems: string[] = [];
  if (stair.riserMillimetres > rule.maximumRiserMillimetres + 0.5) problems.push(`riser ${stair.riserMillimetres} mm > ${rule.maximumRiserMillimetres} mm`);
  if (stair.treadMillimetres + 0.5 < rule.minimumTreadMillimetres) problems.push(`tread ${stair.treadMillimetres} mm < ${rule.minimumTreadMillimetres} mm`);
  if (stair.widthMetres + TOLERANCE < minimumWidth) problems.push(`width ${metresText(stair.widthMetres)} < ${metresText(minimumWidth)}`);
  return base(rule, problems.length === 0 ? "pass" : "fail", `riser ≤ ${rule.maximumRiserMillimetres} mm, tread ≥ ${rule.minimumTreadMillimetres} mm, width ≥ ${metresText(minimumWidth)}`,
    `riser ${stair.riserMillimetres} mm, tread ${stair.treadMillimetres} mm, width ${metresText(stair.widthMetres)}`,
    problems.length === 0 ? `${stair.risersPerFloor} risers per floor: ${stair.riserMillimetres} mm riser, ${stair.treadMillimetres} mm tread` : problems.join("; "));
};

const evaluateGrade = (rule: RuleDefinition, context: RuleContext): RuleResult => {
  const minimum = MINIMUM_GRADE_BY_EXPOSURE[context.exposure];
  const passed = CONCRETE_GRADES.indexOf(context.concreteGrade) >= CONCRETE_GRADES.indexOf(minimum);
  return base(rule, passed ? "pass" : "fail", `${minimum} or higher for ${context.exposure} exposure`, context.concreteGrade, `Table 5: ${context.exposure} exposure needs ${minimum}; the design uses ${context.concreteGrade}`);
};

export const evaluateRulePack = (pack: RulePack, context: RuleContext, categoryLabel: string): ComplianceReport => {
  const results: RuleResult[] = [];
  for (const rule of pack.rules) {
    if (!conditionsHold(rule.appliesWhen, context.measures)) continue;
    switch (rule.kind) {
      case "classification":
        results.push(base(rule, "info", categoryLabel, categoryLabel, String(context.measures.categoryReason ?? "")));
        break;
      // case "highRise": {
      //   const height = readNumber(context.measures, "buildingHeightMetres");
      //   const parameter = pack.parameters[rule.parameter];
      //   const pending = parameter.pendingValue;
      //   let status: RuleStatus = "info";
      //   let calculation = `Height ${metresText(height)} is below the limit of ${metresText(parameter.value)}.`;
      //   if (height > parameter.value + 1e-9) {
      //     status = "notChecked";
      //     calculation = `Height ${metresText(height)} is above ${metresText(parameter.value)}: high-rise rules apply and are not loaded.`;
      //   } else if (pending !== null && pending > parameter.value && height > parameter.value - 1.5) {
      //     calculation += ` Close to the limit: ${parameter.pendingReference} moves it to ${metresText(pending)}.`;
      //   }
      //   results.push(base(rule, status, `below ${metresText(parameter.value)}${pending !== null ? ` (reported ${metresText(pending)})` : ""}`, metresText(height), calculation));
      //   break;
      // }

      case "highRise": {
        const height = readNumber(context.measures, "buildingHeightMetres");
        const parameter = pack.parameters[rule.parameter];
        if (!parameter) {
          results.push(base(rule, "notChecked", rule.parameter, "not checked", `Rule pack is missing the "${rule.parameter}" parameter.`));
          break;
        }
        const pending = parameter.pendingValue;
        let status: RuleStatus = "info";
        let calculation = `Height ${metresText(height)} is below the limit of ${metresText(parameter.value)}.`;
        if (height > parameter.value + 1e-9) {
          status = "notChecked";
          calculation = `Height ${metresText(height)} is above ${metresText(parameter.value)}: high-rise rules apply and are not loaded.`;
        } else if (pending !== null && pending > parameter.value && height > parameter.value - 1.5) {
          calculation += ` Close to the limit: ${parameter.pendingReference} moves it to ${metresText(pending)}.`;
        }
        results.push(base(rule, status, `below ${metresText(parameter.value)}${pending !== null ? ` (reported ${metresText(pending)})` : ""}`, metresText(height), calculation));
        break;
      }
      case "minimumByBand": results.push(evaluateBand(rule, context.measures)); break;
      case "sideSetbacks": results.push(evaluateSides(rule, context.measures)); break;
      case "maximum":
      case "minimum": results.push(evaluateLimit(rule, context.measures)); break;
      case "roomSizes": results.push(evaluateRooms(rule, context)); break;
      case "stairs": results.push(evaluateStairs(rule, context)); break;
      case "parkingResidential": results.push(evaluateParking(rule, context.measures)); break;
      case "concreteGrade": results.push(evaluateGrade(rule, context)); break;
      case "seismicDetailing": {
        const demanding = context.seismicZone !== "II";
        results.push(base(rule, "info", demanding ? "ductile detailing to IS 13920" : "check IS 13920 for the building's importance", `zone ${context.seismicZone}`, `Seismic zone ${context.seismicZone}: ${demanding ? "the engineer must detail columns, beams and joints for ductility" : "lower hazard, but detail as the engineer decides"}.`));
        break;
      }
      case "dataMissing": results.push(base(rule, "notChecked", rule.whatIsNeeded, "not checked", "Rule data is not in the pack yet.")); break;
      case "manualConfirm": results.push(base(rule, "info", rule.instruction, "needs a person", "")); break;
      default: break;
    }
  }
  const counts = { pass: 0, fail: 0, warn: 0, info: 0, notChecked: 0 };
  for (const result of results) counts[result.status] += 1;
  let overall: ComplianceReport["overall"];
  let overallMessage: string;
  if (counts.fail > 0) {
    overall = "hasFailures";
    overallMessage = `${counts.fail} check${counts.fail === 1 ? "" : "s"} fail. Change the design before sending it to an engineer.`;
  } else if (counts.warn > 0) {
    overall = "needsReview";
    overallMessage = `${counts.warn} warning${counts.warn === 1 ? "" : "s"} to review before an engineer sees it.`;
  } else {
    overall = "readyForEngineerReview";
    overallMessage = `No loaded check fails (${counts.pass} pass). Ready for engineer review; ${counts.notChecked} item${counts.notChecked === 1 ? "" : "s"} still need data or a person. This is not an approval.`;
  }
  return { packId: pack.packId, packVersion: pack.version, packDataStatus: pack.dataStatus, categoryLabel, results, counts, overall, overallMessage };
};

export interface RequiredOpenSpaces { frontMetres: number; rearMetres: number; leftMetres: number; rightMetres: number }

/**
 * The open space each boundary needs, read from the same pack tables the checks use, so the buildable area drawn on the
 * plan can never disagree with the rule results. "One side only" rules are placed on the left, leaving the right free.
 */
export const requiredOpenSpaces = (pack: RulePack, measures: Measures): RequiredOpenSpaces => {
  const required: RequiredOpenSpaces = { frontMetres: 0, rearMetres: 0, leftMetres: 0, rightMetres: 0 };
  for (const rule of pack.rules) {
    if (!conditionsHold(rule.appliesWhen, measures)) continue;
    if (rule.kind === "minimumByBand") {
      const value = pickBand(rule.bands, readNumber(measures, rule.driver)).value;
      if (rule.measure === "frontSetbackMetres") required.frontMetres = Math.max(required.frontMetres, value);
      else if (rule.measure === "rearSetbackMetres") required.rearMetres = Math.max(required.rearMetres, value);
      else if (rule.measure === "minimumSideSetbackMetres") {
        required.leftMetres = Math.max(required.leftMetres, value);
        required.rightMetres = Math.max(required.rightMetres, value);
      }
    } else if (rule.kind === "sideSetbacks") {
      const height = readNumber(measures, "buildingHeightMetres");
      const width = readNumber(measures, "plotWidthMetres");
      const row = rule.rows.find((candidate) => (candidate.heightUpToMetres === null || height <= candidate.heightUpToMetres + 1e-9) && (candidate.plotWidthUpToMetres === null || width <= candidate.plotWidthUpToMetres + 1e-9));
      if (row) {
        required.leftMetres = Math.max(required.leftMetres, row.minimumMetres);
        if (row.applyTo === "bothSides") required.rightMetres = Math.max(required.rightMetres, row.minimumMetres);
      }
    }
  }
  return required;
};
