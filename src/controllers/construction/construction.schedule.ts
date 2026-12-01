/**
 * Labour and time estimate engine.
 *
 *   quantity ÷ output per crew-day × crew workers = worker-days     (from a productivity pack: data, with a source per row)
 *   worker-days ÷ workers on the activity         = working days    (rounded up to a whole day)
 *   activities in construction order               = critical path, finish date, low and high range
 *
 * Honest limits, built in:
 *  - A work item with no productivity figure is NOT guessed from memory. It falls back to the labour part of its cost
 *    divided by the wage (the same rough figure the cost sheet already uses) and is marked "costDerived", low confidence.
 *  - The pack ships with every row "notSet" except two company figures taken from CivilMind's Cost Calculator.
 *    Standard figures (IS 7272 Part 1 is the North Zone edition; the South Zone part is still to be confirmed) and the
 *    site's own Labour Ledger actuals are entered as data, row by row, each with its source.
 *  - Values marked "assumption" (curing gap, spread, workers) are adjustable inputs, listed in every result.
 *  - Output is a draft for engineer review, not a programme to hold a contractor to.
 */
import type { DesignAnalysis, QuantityLine } from "./construction.types.js";
import { isRecord } from "./construction.validation.js";
import type { ParseResult } from "./construction.validation.js";

export type ProductivityStatus = "notSet" | "companyFigure" | "standard" | "calibrated";
export interface ProductivityRow {
  workKey: string;
  description: string;
  unit: string;
  /** Quantity one crew finishes in a day; null = not set. */
  outputPerCrewDay: number | null;
  /** Workers in that crew (a mason and a helper = 2). */
  crewWorkers: number;
  trades: Record<string, number>;
  /** The range the source gives; the expected figure is its middle. Absent = use the default spread for the status. */
  outputLow?: number;
  outputHigh?: number;
  status: ProductivityStatus;
  source: string;
}

const rounded = (value: number, places = 1): number => { const factor = 10 ** places; return Math.round(value * factor) / factor; };

const NOT_SET_SOURCE = "Not set. Enter from IS 7272 (South Zone part, to be confirmed), CPWD analysis of rates, or the Labour Ledger.";
const notSet = (workKey: string, description: string, unit: string): ProductivityRow => ({ workKey, description, unit, outputPerCrewDay: null, crewWorkers: 2, trades: {}, status: "notSet", source: NOT_SET_SOURCE });

const FORMULA_ENGINE = "CivilMind Formula Engine LAB-02 and LAB-03 (output per skilled worker-day; helpers by trade ratio). The file calls these budgeting ranges from rate-analysis practice, not a code table [Verify]; replace with SiteOps actuals.";
/** A row from the Formula Engine's output table: output is per SKILLED worker-day, helpers are added by ratio. */
const fromTable = (workKey: string, description: string, unit: string, low: number, high: number, skilledTrade: string, helperRatio: number, note = ""): ProductivityRow => ({
  workKey, description, unit, outputPerCrewDay: rounded((low + high) / 2, 3), outputLow: low, outputHigh: high, crewWorkers: 1 + helperRatio,
  trades: helperRatio > 0 ? { [skilledTrade]: 1, helper: helperRatio } : { [skilledTrade]: 1 }, status: "companyFigure", source: `${FORMULA_ENGINE}${note ? ` ${note}` : ""}`,
});
/** Several passes by the same crew (fixing then striking, coats of paint): crew-days per unit add up. */
const combinedOutput = (outputs: number[], coats = 1): number => 1 / outputs.reduce((sum, output) => sum + coats / output, 0);

export const PRODUCTIVITY_PACK: ProductivityRow[] = [
  { workKey: "civil.flooring.cementMortar25", description: "Cement mortar flooring or screed, 25 mm", unit: "sq ft", outputPerCrewDay: 350, crewWorkers: 2, trades: { mason: 1, helper: 1 }, status: "companyFigure", source: "CivilMind Cost Calculator, Rate Card services 33, 35, 37 (VL Productivity). A company figure, not a standard." },
  { workKey: "civil.flooring.cementMortar40", description: "Cement mortar flooring or screed, 40 mm", unit: "sq ft", outputPerCrewDay: 300, crewWorkers: 2, trades: { mason: 1, helper: 1 }, status: "companyFigure", source: "CivilMind Cost Calculator, Rate Card services 34, 36 (VL Productivity). A company figure, not a standard." },
  fromTable("civil.excavation", "Excavation, manual, soft soil", "m³", 2.5, 3.0, "mazdoor", 0, "Manual work; a JCB would change this completely."),
  fromTable("civil.pcc", "PCC, mix and lay", "m³", 1.5, 2.0, "mason", 4),
  fromTable("civil.concrete.M25", "RCC, manual mix, place and compact", "m³", 1.0, 1.3, "mason", 8),
  fromTable("civil.steel", "Bar bending and binding", "kg", 100, 150, "bar bender", 1),
  {
    ...fromTable("civil.shuttering", "Shuttering, fixing and striking", "m²", 5.54, 7.14, "carpenter", 1, "Fixing (8 to 10) and striking (18 to 25) added together by crew-days."),
    outputPerCrewDay: rounded(combinedOutput([9, 21.5]), 3), outputLow: rounded(combinedOutput([8, 18]), 3), outputHigh: rounded(combinedOutput([10, 25]), 3),
  },
  fromTable("civil.brickwork", "Brickwork 230 mm", "m³", 1.0, 1.25, "mason", 2),
  fromTable("civil.plaster.internal", "Plaster 12 mm internal", "m²", 8, 10, "mason", 1.5),
  fromTable("civil.plaster.external", "Plaster 15 mm external", "m²", 6, 8, "mason", 1.5),
  fromTable("civil.flooring.vitrified", "Floor tiling 600 × 600", "m²", 8, 12, "mason", 1),
  {
    ...fromTable("civil.paint.internal", "Internal painting: 1 coat putty, 1 primer, 2 emulsion", "m²", 7.57, 8.91, "painter", 0.5, "Assumes 1 coat of putty, 1 of primer and 2 of emulsion; the file gives output per coat."),
    outputPerCrewDay: rounded(combinedOutput([22.5, 42.5, 37.5, 37.5]), 3), outputLow: rounded(combinedOutput([20, 40, 35, 35]), 3), outputHigh: rounded(combinedOutput([25, 45, 40, 40]), 3),
  },
  {
    ...fromTable("civil.waterproofing", "Waterproofing, membrane, 2 coats", "m²", 30, 40, "applicator", 1, "File gives 60 to 80 m² per coat; two coats assumed."),
  },
  notSet("civil.flooring.stair", "Stair finish", "m²"),
  notSet("civil.paint.external", "External painting", "m²"),
  notSet("civil.plumbing", "Plumbing and sanitary (the file counts per toilet; the studio counts m²)", "m²"),
  notSet("civil.electrical", "Electrical (the file counts points; the studio counts m²)", "m²"),
];

/* ------------------------------------------------------------------ options */

/** A figure supplied by the caller or learned from site records. crewWorkers may be fractional (1 mason plus 1.5 helpers = 2.5). */
export interface ProductivityOverride { workKey: string; outputPerCrewDay: number; crewWorkers: number; source: string; outputLow?: number; outputHigh?: number }
/** CivilMind Formula Engine TIME-01: monsoon efficiency 0.70 to 0.80 (the expected case uses the middle, 0.75). Chennai's north-east monsoon is October to December. */
export const MONSOON_EFFICIENCY = { worst: 0.7, expected: 0.75, best: 0.8 } as const;
export const MONSOON_MONTHS: readonly number[] = [10, 11, 12];

/**
 * Monsoon seasons by district (Q15, 2 Nov 2026): October to December for all of Tamil Nadu, with a way to give districts their own
 * season. TODO(CivilMind team, Q15): when the team lists which districts get a different season (for example the south-west
 * monsoon, June to September, in the western districts), add a season here with those districts; nothing else needs to change.
 */
export interface MonsoonSeason { seasonId: string; label: string; months: readonly number[]; districts: "all" | readonly string[] }
export const MONSOON_SEASONS: readonly MonsoonSeason[] = [
  { seasonId: "northEast", label: "North-east monsoon (October to December)", months: [10, 11, 12], districts: "all" },
];
/** The monsoon months that apply to one district: every season that covers it, in calendar order. An empty district name gets the all-district seasons. */
export const monsoonMonthsFor = (district: string, seasons: readonly MonsoonSeason[] = MONSOON_SEASONS): number[] => {
  const wanted = district.trim().toLowerCase();
  const months = new Set<number>();
  for (const season of seasons) {
    if (season.districts === "all" || season.districts.some((name) => name.trim().toLowerCase() === wanted)) season.months.forEach((month) => months.add(month));
  }
  return [...months].sort((first, second) => first - second);
};
export interface ScheduleOptions {
  startDate: string | null;
  workingDaysPerWeek: 5 | 6 | 7;
  /** Workers on every activity unless set below; null = the crew size the cost sheet derived. */
  defaultWorkers: number | null;
  workersByActivity: Record<string, number>;
  /** Extra time on weather-exposed work (excavation, frame, masonry, waterproofing, septic), in percent. */
  weatherAllowancePercentage: number;
  /** Days between casting a slab and starting the floor above (props, curing). An assumption: confirm with the engineer (IS 456 stripping times). */
  curingGapDays: number;
  /** Slow weather-exposed work that falls in the monsoon months. Needs a start date to know which days those are. */
  applyMonsoon: boolean;
  /** Calendar months (1 to 12) treated as monsoon. null = October to December. Use monsoonMonthsFor(district) to fill it for one district. */
  monsoonMonths: readonly number[] | null;
  overrides: ProductivityOverride[];
}
export const DEFAULT_SCHEDULE_OPTIONS: ScheduleOptions = { startDate: null, workingDaysPerWeek: 6, defaultWorkers: null, workersByActivity: {}, weatherAllowancePercentage: 0, curingGapDays: 7, applyMonsoon: true, monsoonMonths: null, overrides: [] };

/** Plus or minus spread on worker-days, by how the figure was found. All assumptions. */
export const SPREAD_BY_METHOD = { calibrated: 0.1, standard: 0.15, companyFigure: 0.2, costDerived: 0.3 } as const;

const numberIn = (value: unknown, minimum: number, maximum: number): number | null => (typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum ? value : null);

export const parseScheduleOptions = (body: unknown): ParseResult<ScheduleOptions> => {
  if (body === undefined || body === null) return { isValid: true, value: { ...DEFAULT_SCHEDULE_OPTIONS } };
  if (!isRecord(body)) return { isValid: false, errors: ["Options must be an object"] };
  const errors: string[] = [];
  const options: ScheduleOptions = { ...DEFAULT_SCHEDULE_OPTIONS, workersByActivity: {}, overrides: [] };
  if (body.startDate !== undefined && body.startDate !== null && body.startDate !== "") {
    if (typeof body.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) && !Number.isNaN(new Date(`${body.startDate}T00:00:00Z`).getTime())) options.startDate = body.startDate;
    else errors.push("Start date must be YYYY-MM-DD");
  }
  if (body.workingDaysPerWeek !== undefined) { if (body.workingDaysPerWeek === 5 || body.workingDaysPerWeek === 6 || body.workingDaysPerWeek === 7) options.workingDaysPerWeek = body.workingDaysPerWeek; else errors.push("Working days per week must be 5, 6 or 7"); }
  if (body.defaultWorkers !== undefined && body.defaultWorkers !== null) { const workers = numberIn(body.defaultWorkers, 1, 300); if (workers !== null && Number.isInteger(workers)) options.defaultWorkers = workers; else errors.push("Workers must be a whole number from 1 to 300"); }
  if (body.applyMonsoon !== undefined) { if (typeof body.applyMonsoon === "boolean") options.applyMonsoon = body.applyMonsoon; else errors.push("applyMonsoon must be true or false"); }
  if (body.monsoonMonths !== undefined && body.monsoonMonths !== null) {
    const months = Array.isArray(body.monsoonMonths) ? body.monsoonMonths : null;
    if (months && months.length <= 12 && months.every((month) => typeof month === "number" && Number.isInteger(month) && month >= 1 && month <= 12)) options.monsoonMonths = [...new Set(months as number[])].sort((first, second) => first - second);
    else errors.push("Monsoon months must be whole month numbers from 1 to 12");
  }
  if (body.weatherAllowancePercentage !== undefined) { const value = numberIn(body.weatherAllowancePercentage, 0, 50); if (value !== null) options.weatherAllowancePercentage = value; else errors.push("Weather allowance must be 0 to 50 percent"); }
  if (body.curingGapDays !== undefined) { const value = numberIn(body.curingGapDays, 0, 28); if (value !== null && Number.isInteger(value)) options.curingGapDays = value; else errors.push("Curing gap must be 0 to 28 whole days"); }
  if (isRecord(body.workersByActivity)) {
    for (const [activityId, workers] of Object.entries(body.workersByActivity)) {
      const value = numberIn(workers, 1, 300);
      if (value !== null && Number.isInteger(value)) options.workersByActivity[activityId] = value; else errors.push(`Workers for ${activityId} must be a whole number from 1 to 300`);
    }
  }
  if (Array.isArray(body.overrides)) {
    if (body.overrides.length > 60) errors.push("At most 60 productivity figures per request");
    for (const raw of body.overrides.slice(0, 60)) {
      if (!isRecord(raw) || typeof raw.workKey !== "string") { errors.push("Each productivity figure needs a workKey"); continue; }
      const output = numberIn(raw.outputPerCrewDay, 0.0001, 1_000_000);
      const crew = numberIn(raw.crewWorkers, 1, 20);
      const outputLow = raw.outputLow === undefined ? null : numberIn(raw.outputLow, 0.0001, 1_000_000);
      const outputHigh = raw.outputHigh === undefined ? null : numberIn(raw.outputHigh, 0.0001, 1_000_000);
      const source = typeof raw.source === "string" ? raw.source.trim().slice(0, 200) : "";
      if (output === null || crew === null || !source || (raw.outputLow !== undefined && outputLow === null) || (raw.outputHigh !== undefined && outputHigh === null)) { errors.push(`Figure for ${raw.workKey}: output above 0, crew 1 to 20 workers (a fraction is fine), and a source are all needed`); continue; }
      options.overrides.push({ workKey: raw.workKey.slice(0, 80), outputPerCrewDay: output, crewWorkers: crew, source, ...(outputLow !== null ? { outputLow } : {}), ...(outputHigh !== null ? { outputHigh } : {}) });
    }
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, value: options };
};

/** Average of actual site records: quantity done over crew-days taken. Needs at least two usable records. */
export const calibrateFromActuals = (workKey: string, crewWorkers: number, actuals: { quantity: number; crewDays: number }[], sourceLabel: string): ProductivityOverride | null => {
  const usable = actuals.filter((record) => record.quantity > 0 && record.crewDays > 0);
  if (usable.length < 2) return null;
  const totalQuantity = usable.reduce((sum, record) => sum + record.quantity, 0);
  const totalCrewDays = usable.reduce((sum, record) => sum + record.crewDays, 0);
  return { workKey, outputPerCrewDay: Math.round((totalQuantity / totalCrewDays) * 100) / 100, crewWorkers, source: `${sourceLabel}: ${usable.length} records, ${Math.round(totalQuantity * 100) / 100} units in ${Math.round(totalCrewDays * 100) / 100} crew-days` };
};

/* ------------------------------------------------------------------ the engine */

export type LabourMethod = "calibrated" | "standard" | "companyFigure" | "costDerived";
export interface ScheduleActivity {
  activityId: string;
  name: string;
  lineIds: string[];
  workerDays: number;
  method: LabourMethod;
  workers: number;
  durationDays: number;
  lowDays: number;
  highDays: number;
  startDay: number;
  finishDay: number;
  /** Working days of this activity (expected case) that fall in the monsoon months and run at reduced efficiency. */
  monsoonDays: number;
  isCritical: boolean;
  predecessors: string[];
  basis: string;
}
export interface ScheduleResult {
  activities: ScheduleActivity[];
  totalWorkingDays: number;
  lowWorkingDays: number;
  highWorkingDays: number;
  calendarWeeks: number;
  startDate: string | null;
  finishDate: string | null;
  criticalPath: string[];
  totalWorkerDays: number;
  tradeDays: Record<string, number>;
  coverage: { productivityPercentage: number; costDerivedPercentage: number; rowsNotSet: string[] };
  assumptions: string[];
  notices: string[];
  calculation: string;
}

const starts = (...prefixes: string[]) => (line: QuantityLine): boolean => prefixes.some((prefix) => line.item.startsWith(prefix));

const addWorkingDays = (startIso: string, workingDays: number, perWeek: 5 | 6 | 7): string => {
  const date = new Date(`${startIso}T00:00:00Z`);
  let remaining = Math.max(0, Math.round(workingDays));
  const isOff = (value: Date): boolean => (perWeek === 6 && value.getUTCDay() === 0) || (perWeek === 5 && (value.getUTCDay() === 0 || value.getUTCDay() === 6));
  while (isOff(date)) date.setUTCDate(date.getUTCDate() + 1);
  while (remaining > 0) { date.setUTCDate(date.getUTCDate() + 1); if (!isOff(date)) remaining -= 1; }
  return date.toISOString().slice(0, 10);
};

interface Node { id: string; name: string; lines: { line: QuantityLine; fraction: number }[]; weather: boolean; predecessors: { id: string; lagDays: number }[] }

export const estimateSchedule = (analysis: DesignAnalysis, options: ScheduleOptions = DEFAULT_SCHEDULE_OPTIONS): ScheduleResult => {
  const { lines, crew } = analysis.quantities;
  const storeys = Math.max(1, analysis.summary.storeys);
  const notices: string[] = [];
  const claimed = new Set<string>();
  const take = (matcher: (line: QuantityLine) => boolean): QuantityLine[] => { const found = lines.filter((line) => !claimed.has(line.lineId) && matcher(line)); found.forEach((line) => claimed.add(line.lineId)); return found; };

  const excavation = take(starts("Excavation"));
  const pccFootings = take(starts("PCC", "Footings"));
  const septic = take(starts("Septic"));
  const frame = take(starts("Columns", "Beams", "Slabs", "Staircase", "Reinforcement", "Centering"));
  const masonry = take(starts("Brickwork"));
  const waterproofing = take(starts("Terrace waterproofing"));
  const services = take(starts("Plumbing", "Electrical"));
  const openings = take((line) => line.group === "Openings");
  const plaster = take(starts("Internal plaster", "External plaster"));
  const flooring = take(starts("Floor tiles", "Stair finish"));
  const railing = take(starts("Stair railing"));
  const painting = take(starts("Internal painting", "External painting"));
  const other = lines.filter((line) => !claimed.has(line.lineId));
  if (other.length > 0) {
    const facadeLines = other.filter((line) => line.item.startsWith("Facade:"));
    const rest = other.filter((line) => !line.item.startsWith("Facade:"));
    const names = [...rest.map((line) => line.item), ...(facadeLines.length > 0 ? [`${facadeLines.length} facade line${facadeLines.length === 1 ? "" : "s"}`] : [])];
    notices.push(`Placed in "Other work" at the end: ${names.join(", ")}.`);
  }

  const whole = (list: QuantityLine[]) => list.map((line) => ({ line, fraction: 1 }));
  const nodes: Node[] = [];
  const add = (node: Node): void => { if (node.lines.length > 0) nodes.push(node); };
  add({ id: "excavation", name: "Excavation", lines: whole(excavation), weather: true, predecessors: [] });
  add({ id: "foundation", name: "PCC and footings", lines: whole(pccFootings), weather: true, predecessors: [{ id: "excavation", lagDays: 0 }] });
  add({ id: "septic", name: "Septic tank and sump", lines: whole(septic), weather: true, predecessors: [{ id: "excavation", lagDays: 0 }] });
  let previous = nodes.some((node) => node.id === "foundation") ? "foundation" : nodes.some((node) => node.id === "excavation") ? "excavation" : null;
  const frameIds: string[] = [];
  for (let storey = 1; storey <= storeys && frame.length > 0; storey += 1) {
    const id = `frame-${storey}`;
    add({ id, name: storey === 1 ? "Frame, ground floor" : `Frame, floor ${storey - 1}`, lines: frame.map((line) => ({ line, fraction: 1 / storeys })), weather: true, predecessors: previous ? [{ id: previous, lagDays: previous.startsWith("frame-") ? options.curingGapDays : 0 }] : [] });
    frameIds.push(id); previous = id;
  }
  const lastFrame = frameIds[frameIds.length - 1] ?? previous;
  const afterFrame = lastFrame ? [{ id: lastFrame, lagDays: frameIds.length > 0 ? options.curingGapDays : 0 }] : [];
  add({ id: "masonry", name: "Brickwork", lines: whole(masonry), weather: true, predecessors: afterFrame });
  add({ id: "waterproofing", name: "Terrace waterproofing", lines: whole(waterproofing), weather: true, predecessors: afterFrame });
  const hasMasonry = masonry.length > 0;
  const afterMasonry = hasMasonry ? [{ id: "masonry", lagDays: 0 }] : afterFrame;
  add({ id: "services", name: "Plumbing and electrical, concealed", lines: whole(services), weather: false, predecessors: afterMasonry });
  add({ id: "openings", name: "Door and window frames", lines: whole(openings), weather: false, predecessors: afterMasonry });
  const beforePlaster = ["services", "openings"].filter((id) => nodes.some((node) => node.id === id)).map((id) => ({ id, lagDays: 0 }));
  add({ id: "plaster", name: "Plastering", lines: whole(plaster), weather: false, predecessors: beforePlaster.length > 0 ? beforePlaster : afterMasonry });
  const lastIdSoFar = (): { id: string; lagDays: number }[] => { const last = nodes[nodes.length - 1]; return last ? [{ id: last.id, lagDays: 0 }] : []; };
  add({ id: "flooring", name: "Flooring and stair finish", lines: whole(flooring), weather: false, predecessors: nodes.some((node) => node.id === "plaster") ? [{ id: "plaster", lagDays: 0 }] : lastIdSoFar() });
  const afterFlooring = nodes.some((node) => node.id === "flooring") ? [{ id: "flooring", lagDays: 0 }] : lastIdSoFar();
  add({ id: "railing", name: "Stair railing", lines: whole(railing), weather: false, predecessors: afterFlooring });
  add({ id: "painting", name: "Painting", lines: whole(painting), weather: false, predecessors: afterFlooring });
  const finishers = ["painting", "railing", "waterproofing"].filter((id) => nodes.some((node) => node.id === id)).map((id) => ({ id, lagDays: 0 }));
  add({ id: "other", name: "Other work", lines: whole(other), weather: false, predecessors: finishers.length > 0 ? finishers : lastIdSoFar() });

  /* worker-days per node */
  const rowFor = (workKey: string): ProductivityRow | null => {
    const override = options.overrides.find((candidate) => candidate.workKey === workKey);
    if (override) return { workKey, description: workKey, unit: "", outputPerCrewDay: override.outputPerCrewDay, crewWorkers: override.crewWorkers, trades: {}, ...(override.outputLow ? { outputLow: override.outputLow } : {}), ...(override.outputHigh ? { outputHigh: override.outputHigh } : {}), status: "calibrated", source: override.source };
    return PRODUCTIVITY_PACK.find((row) => row.workKey === workKey && row.outputPerCrewDay !== null) ?? null;
  };
  const wage = Math.max(1, crew.averageWagePerDay);
  const rowsNotSet = new Set<string>();
  const tradeDays: Record<string, number> = {};
  let productivityWorkerDays = 0; let costDerivedWorkerDays = 0;
  const defaultWorkers = options.defaultWorkers ?? Math.max(1, crew.crewSize);

  const costed = nodes.map((node) => {
    let workerDays = 0; let lowWorkerDays = 0; let highWorkerDays = 0; const methods = new Set<LabourMethod>(); const basis: string[] = [];
    for (const { line, fraction } of node.lines) {
      const row = rowFor(line.rateKey);
      let lineWorkerDays: number; let lineLow: number; let lineHigh: number; let method: LabourMethod;
      if (row && row.outputPerCrewDay) {
        method = row.status === "notSet" ? "costDerived" : row.status;
        lineWorkerDays = (line.quantity * fraction) / row.outputPerCrewDay * row.crewWorkers;
        lineLow = row.outputHigh ? (line.quantity * fraction) / row.outputHigh * row.crewWorkers : lineWorkerDays * (1 - SPREAD_BY_METHOD[method]);
        lineHigh = row.outputLow ? (line.quantity * fraction) / row.outputLow * row.crewWorkers : lineWorkerDays * (1 + SPREAD_BY_METHOD[method]);
        productivityWorkerDays += lineWorkerDays;
        for (const [trade, count] of Object.entries(row.trades)) tradeDays[trade] = (tradeDays[trade] ?? 0) + (line.quantity * fraction) / row.outputPerCrewDay * count;
        basis.push(`${line.item}: ${rounded(line.quantity * fraction, 2)} ${line.unit} ÷ ${row.outputPerCrewDay} per crew-day × ${row.crewWorkers} workers = ${rounded(lineWorkerDays)} worker-days (${row.source})`);
      } else {
        method = "costDerived";
        lineWorkerDays = (line.amount * line.labourShare * fraction) / wage;
        lineLow = lineWorkerDays * (1 - SPREAD_BY_METHOD.costDerived); lineHigh = lineWorkerDays * (1 + SPREAD_BY_METHOD.costDerived);
        costDerivedWorkerDays += lineWorkerDays;
        rowsNotSet.add(line.rateKey);
        basis.push(`${line.item}: ₹${Math.round(line.amount * line.labourShare * fraction).toLocaleString("en-IN")} labour ÷ ₹${Math.round(wage)} a day = ${rounded(lineWorkerDays)} worker-days (cost-derived, low confidence)`);
      }
      workerDays += lineWorkerDays; lowWorkerDays += lineLow; highWorkerDays += lineHigh; methods.add(method);
    }
    const order: LabourMethod[] = ["costDerived", "companyFigure", "standard", "calibrated"];
    const weakest = order.find((method) => methods.has(method)) ?? "costDerived";
    return { node, workerDays, lowWorkerDays, highWorkerDays, method: weakest, basis: basis.join("; ") };
  });

  const weatherFactor = 1 + options.weatherAllowancePercentage / 100;
  const monsoonOn = options.applyMonsoon && options.startDate !== null;
  const monsoonMonths = options.monsoonMonths ?? MONSOON_MONTHS;
  const workingDates: string[] = [];
  // const dateOfWorkingDay = (index: number): string => {
  //   if (workingDates.length === 0 && options.startDate) { workingDates.push(addWorkingDays(options.startDate, 0, options.workingDaysPerWeek)); }
  //   while (workingDates.length <= index) workingDates.push(addWorkingDays(workingDates[workingDates.length - 1], 1, options.workingDaysPerWeek));
  //   return workingDates[index];
  // };

  const dateOfWorkingDay = (index: number): string => {
    if (workingDates.length === 0 && options.startDate) { workingDates.push(addWorkingDays(options.startDate, 0, options.workingDaysPerWeek)); }
    while (workingDates.length <= index) {
      const last = workingDates[workingDates.length - 1];
      if (last === undefined) throw new Error("dateOfWorkingDay: no start date to build the working-day sequence from");
      workingDates.push(addWorkingDays(last, 1, options.workingDaysPerWeek));
    }
    const result = workingDates[index];
    if (result === undefined) throw new Error(`dateOfWorkingDay: no date generated for index ${index}`);
    return result;
  };

  const days = (workerDays: number, workers: number, weather: boolean, startIndex: number, efficiency: number): { days: number; monsoonDays: number } => {
    const need = workerDays * (weather ? weatherFactor : 1);
    if (need <= 0) return { days: 0, monsoonDays: 0 };
    if (!monsoonOn || !weather) return { days: Math.max(1, Math.ceil(need / workers)), monsoonDays: 0 };
    let remaining = need; let elapsed = 0; let inMonsoon = 0;
    while (remaining > 1e-9 && elapsed < 3000) {
      const isMonsoonDay = monsoonMonths.includes(Number(dateOfWorkingDay(startIndex + elapsed).slice(5, 7)));
      if (isMonsoonDay) inMonsoon += 1;
      remaining -= workers * (isMonsoonDay ? efficiency : 1);
      elapsed += 1;
    }
    return { days: Math.max(1, elapsed), monsoonDays: inMonsoon };
  };

  /* critical path method, run three times: low, expected, high */
  const run = (pick: "low" | "expected" | "high") => {
    const finish: Record<string, number> = {}; const start: Record<string, number> = {};
    const duration: Record<string, number> = {}; const monsoonDays: Record<string, number> = {};
    const efficiency = pick === "low" ? MONSOON_EFFICIENCY.best : pick === "high" ? MONSOON_EFFICIENCY.worst : MONSOON_EFFICIENCY.expected;
    // for (const entry of costed) {
    //   const workers = options.workersByActivity[entry.node.id] ?? defaultWorkers;
    //   const amount = pick === "low" ? entry.lowWorkerDays : pick === "high" ? entry.highWorkerDays : entry.workerDays;
    //   start[entry.node.id] = Math.max(0, ...entry.node.predecessors.map((predecessor) => (finish[predecessor.id] ?? 0) + predecessor.lagDays));
    //   const timed = days(amount, workers, entry.node.weather, start[entry.node.id], efficiency);
    //   duration[entry.node.id] = timed.days; monsoonDays[entry.node.id] = timed.monsoonDays;
    //   finish[entry.node.id] = start[entry.node.id] + duration[entry.node.id];
    // }

    for (const entry of costed) {
      const workers = options.workersByActivity[entry.node.id] ?? defaultWorkers;
      const amount = pick === "low" ? entry.lowWorkerDays : pick === "high" ? entry.highWorkerDays : entry.workerDays;
      const startDay = Math.max(0, ...entry.node.predecessors.map((predecessor) => (finish[predecessor.id] ?? 0) + predecessor.lagDays));
      start[entry.node.id] = startDay;
      const timed = days(amount, workers, entry.node.weather, startDay, efficiency);
      duration[entry.node.id] = timed.days; monsoonDays[entry.node.id] = timed.monsoonDays;
      finish[entry.node.id] = startDay + timed.days;
    }

    return { start, finish, duration, monsoonDays, total: Math.max(0, ...Object.values(finish)) };
  };
  const expected = run("expected"); const low = run("low"); const high = run("high");

  /* critical path: walk back from the latest finish through the predecessor that sets each start */
  // const critical = new Set<string>();
  // const lastEntry = [...costed].sort((a, b) => expected.finish[b.node.id] - expected.finish[a.node.id])[0];
  // let cursor: Node | undefined = lastEntry?.node;
  // while (cursor) {
  //   critical.add(cursor.id);
  //   const target: number = expected.start[cursor.id];
  //   const driver: { id: string; lagDays: number } | undefined = cursor.predecessors.find((predecessor) => (expected.finish[predecessor.id] ?? 0) + predecessor.lagDays === target && target > 0);
  //   cursor = driver ? nodes.find((node) => node.id === driver.id) : undefined;
  // }

  const critical = new Set<string>();
  const lastEntry = [...costed].sort((a, b) => (expected.finish[b.node.id] ?? 0) - (expected.finish[a.node.id] ?? 0))[0];
  let cursor: Node | undefined = lastEntry?.node;
  while (cursor) {
    critical.add(cursor.id);
    const target: number = expected.start[cursor.id] ?? 0;
    const driver: { id: string; lagDays: number } | undefined = cursor.predecessors.find((predecessor) => (expected.finish[predecessor.id] ?? 0) + predecessor.lagDays === target && target > 0);
    cursor = driver ? nodes.find((node) => node.id === driver.id) : undefined;
  }


  // const activities: ScheduleActivity[] = costed.map(({ node, workerDays, lowWorkerDays, highWorkerDays, method, basis }) => ({
  //   activityId: node.id, name: node.name, lineIds: node.lines.map(({ line }) => line.lineId).filter((id, index, all) => all.indexOf(id) === index),
  //   workerDays: rounded(workerDays), method, workers: options.workersByActivity[node.id] ?? defaultWorkers,
  //   durationDays: expected.duration[node.id], lowDays: low.duration[node.id], highDays: high.duration[node.id],
  //   startDay: expected.start[node.id], finishDay: expected.finish[node.id], monsoonDays: expected.monsoonDays[node.id], isCritical: critical.has(node.id),
  //   predecessors: node.predecessors.map((predecessor) => predecessor.id), basis: `${basis}. Range ${rounded(lowWorkerDays)} to ${rounded(highWorkerDays)} worker-days.`,
  // }));

  const activities: ScheduleActivity[] = costed.map(({ node, workerDays, lowWorkerDays, highWorkerDays, method, basis }) => ({
  activityId: node.id, name: node.name, lineIds: node.lines.map(({ line }) => line.lineId).filter((id, index, all) => all.indexOf(id) === index),
  workerDays: rounded(workerDays), method, workers: options.workersByActivity[node.id] ?? defaultWorkers,
  durationDays: expected.duration[node.id] ?? 0, lowDays: low.duration[node.id] ?? 0, highDays: high.duration[node.id] ?? 0,
  startDay: expected.start[node.id] ?? 0, finishDay: expected.finish[node.id] ?? 0, monsoonDays: expected.monsoonDays[node.id] ?? 0, isCritical: critical.has(node.id),
  predecessors: node.predecessors.map((predecessor) => predecessor.id), basis: `${basis}. Range ${rounded(lowWorkerDays)} to ${rounded(highWorkerDays)} worker-days.`,
}));


  const totalWorkerDays = productivityWorkerDays + costDerivedWorkerDays;
  const assumptions = [
    `Workers on each activity: ${options.defaultWorkers ?? `${defaultWorkers} (the crew size the cost sheet derived)`}. Change it per activity.`,
    `Gap between one slab and the floor above: ${options.curingGapDays} days (props and curing). CivilMind Formula Engine TIME-02 allows 7 days of prop retention; confirm with the engineer against IS 456 stripping times.`,
    `Frame quantities are split equally across the ${storeys} storeys.`,
    monsoonOn
      ? `Monsoon: on weather-exposed work (excavation, footings, frame, brickwork, waterproofing, septic), working days in calendar months ${monsoonMonths.join(", ")} run at efficiency ${MONSOON_EFFICIENCY.expected} (the range case uses ${MONSOON_EFFICIENCY.best} to ${MONSOON_EFFICIENCY.worst}), i.e. about ${Math.round((1 / MONSOON_EFFICIENCY.best - 1) * 100)}% to ${Math.round((1 / MONSOON_EFFICIENCY.worst - 1) * 100)}% more time on those days. Source: CivilMind Formula Engine TIME-01 [Verify]. Internal finishing is not slowed.`
      : options.applyMonsoon ? "Monsoon efficiency is NOT applied because no start date is set. Enter a start date." : "Monsoon efficiency is switched off.",
    `Extra weather allowance on exposed work, on top of the above: ${options.weatherAllowancePercentage}%.`,
    `Range: where the source gives a low to high output, that range is used; otherwise worker-days vary by calibrated ±${SPREAD_BY_METHOD.calibrated * 100}%, standard ±${SPREAD_BY_METHOD.standard * 100}%, company figure ±${SPREAD_BY_METHOD.companyFigure * 100}%, cost-derived ±${SPREAD_BY_METHOD.costDerived * 100}%. These are assumptions, not measured.`,
    "Activities run one after another where they depend on each other, so overlap is not credited; the result is on the cautious side.",
  ];
  if (costDerivedWorkerDays > 0) notices.push(`${Math.round((costDerivedWorkerDays / Math.max(1, totalWorkerDays)) * 100)}% of the labour has no productivity figure yet and is worked out from cost. Enter figures for: ${[...rowsNotSet].join(", ")}.`);
  notices.push("Public holidays, labour availability, material delays and approvals are not modelled. Draft for engineer review.");

  const finishDate = options.startDate ? addWorkingDays(options.startDate, Math.max(0, expected.total - 1), options.workingDaysPerWeek) : null;
  return {
    activities, totalWorkingDays: expected.total, lowWorkingDays: low.total, highWorkingDays: high.total,
    calendarWeeks: rounded(expected.total / options.workingDaysPerWeek), startDate: options.startDate, finishDate,
    criticalPath: activities.filter((activity) => activity.isCritical).sort((a, b) => a.startDay - b.startDay).map((activity) => activity.activityId),
    totalWorkerDays: rounded(totalWorkerDays), tradeDays: Object.fromEntries(Object.entries(tradeDays).map(([trade, value]) => [trade, rounded(value)])),
    coverage: { productivityPercentage: totalWorkerDays > 0 ? Math.round((productivityWorkerDays / totalWorkerDays) * 100) : 0, costDerivedPercentage: totalWorkerDays > 0 ? Math.round((costDerivedWorkerDays / totalWorkerDays) * 100) : 0, rowsNotSet: [...rowsNotSet] },
    assumptions, notices,
    calculation: `${rounded(totalWorkerDays)} worker-days in total. Longest chain of dependent work = ${expected.total} working days (${rounded(expected.total / options.workingDaysPerWeek)} weeks at ${options.workingDaysPerWeek} days a week). Range ${low.total} to ${high.total} working days.`,
  };
};
