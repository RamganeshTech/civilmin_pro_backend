/**
 * Site progress log: what was actually done on site, by whom and in how many worker-days.
 *
 * One entry = one piece of work finished by one crew: the quantity, the skilled worker-days and the helper worker-days
 * it took. From these the studio learns the company's own output per skilled worker-day (the same definition the
 * CivilMind Formula Engine table uses) and replaces the table's figure once there are at least 2 entries for that work.
 *
 * Entries are facts people typed in. Nothing here is estimated, and nothing is guessed when records are missing.
 * This is also the contract SiteOps needs to supply: work item, quantity done with unit, skilled and helper worker-days.
 */
import { PRODUCTIVITY_PACK } from "./construction.schedule.js";
import type { ProductivityOverride } from "./construction.schedule.js";
import { isRecord } from "./construction.validation.js";
import type { ParseResult } from "./construction.validation.js";

export const MAXIMUM_PROGRESS_ENTRIES_PER_ORGANISATION = 5000;
export const MINIMUM_ENTRIES_TO_CALIBRATE = 2;
export const MINIMUM_ENTRIES_FOR_RANGE = 3;

export interface SiteProgressEntry {
  entryId: string;
  designId: string | null;
  /** The work item, using the productivity pack's key (for example civil.brickwork). */
  workKey: string;
  date: string;
  quantityDone: number;
  unit: string;
  /** Mason, bar bender, carpenter, painter and so on: full day = 1, half day = 0.5. */
  skilledWorkerDays: number;
  helperWorkerDays: number;
  note: string;
  recordedBy: string;
  createdAt: string;
}
export type SiteProgressInput = Omit<SiteProgressEntry, "entryId" | "recordedBy" | "createdAt">;

const numberIn = (value: unknown, minimum: number, maximum: number): number | null => (typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum ? value : null);
const isoToday = (): string => new Date().toISOString().slice(0, 10);

/** The work items that can be logged, with the unit the pack uses. */
export const LOGGABLE_WORK = (): { workKey: string; description: string; unit: string }[] => PRODUCTIVITY_PACK.map((row) => ({ workKey: row.workKey, description: row.description, unit: row.unit }));

export const parseProgressPayload = (body: unknown, today: string = isoToday()): ParseResult<SiteProgressInput> => {
  if (!isRecord(body)) return { isValid: false, errors: ["Send the entry as JSON"] };
  const errors: string[] = [];
  const row = typeof body.workKey === "string" ? PRODUCTIVITY_PACK.find((candidate) => candidate.workKey === body.workKey) : undefined;
  if (!row) errors.push("Choose the work item from the list");
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) && !Number.isNaN(new Date(`${body.date}T00:00:00Z`).getTime()) ? body.date : null;
  if (!date) errors.push("Date must be YYYY-MM-DD");
  else if (date > today) errors.push("The date cannot be in the future");
  else if (date < "2020-01-01") errors.push("The date is too old");
  const quantityDone = numberIn(body.quantityDone, 0.0001, 1_000_000);
  if (quantityDone === null) errors.push("Quantity done must be above 0");
  const skilledWorkerDays = numberIn(body.skilledWorkerDays, 0.5, 500);
  if (skilledWorkerDays === null) errors.push("Skilled worker-days must be at least 0.5 (a half day counts 0.5)");
  const helperWorkerDays = body.helperWorkerDays === undefined || body.helperWorkerDays === null || body.helperWorkerDays === "" ? 0 : numberIn(body.helperWorkerDays, 0, 2000);
  if (helperWorkerDays === null) errors.push("Helper worker-days must be 0 or more");
  const unit = row ? row.unit : "";
  if (typeof body.unit === "string" && row && body.unit.trim() !== "" && body.unit.trim() !== row.unit) errors.push(`The unit for ${row.description} is ${row.unit}`);
  let designId: string | null = null;
  if (body.designId !== undefined && body.designId !== null && body.designId !== "") { if (typeof body.designId === "string" && /^[0-9a-fA-F]{24}$/.test(body.designId)) designId = body.designId; else errors.push("The design id is not valid"); }
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
  if (errors.length > 0 || !row || !date || quantityDone === null || skilledWorkerDays === null || helperWorkerDays === null) return { isValid: false, errors };
  return { isValid: true, value: { designId, workKey: row.workKey, date, quantityDone, unit, skilledWorkerDays, helperWorkerDays, note } };
};

export interface SiteFigure {
  workKey: string;
  description: string;
  unit: string;
  entries: number;
  totalQuantity: number;
  totalSkilledWorkerDays: number;
  /** Output per skilled worker-day, the Formula Engine's definition. */
  outputPerSkilledDay: number;
  helperRatio: number;
  lowest: number | null;
  highest: number | null;
  /** True once there are enough entries to replace the pack figure. */
  isUsed: boolean;
  packOutput: number | null;
  packHelperRatio: number | null;
  /** Site figure against the pack figure, in percent (negative = the site is slower). */
  differencePercentage: number | null;
  firstDate: string;
  lastDate: string;
}

const rounded = (value: number, places = 2): number => { const factor = 10 ** places; return Math.round(value * factor) / factor; };

/** Learns a figure per work item from the entries. A figure is used only once it rests on at least 2 entries. */
export const learnFromEntries = (entries: SiteProgressEntry[]): { figures: SiteFigure[]; overrides: ProductivityOverride[] } => {
  const groups = new Map<string, SiteProgressEntry[]>();
  for (const entry of entries) groups.set(entry.workKey, [...(groups.get(entry.workKey) ?? []), entry]);
  const figures: SiteFigure[] = []; const overrides: ProductivityOverride[] = [];
  for (const [workKey, list] of groups) {
    const row = PRODUCTIVITY_PACK.find((candidate) => candidate.workKey === workKey);
    const totalQuantity = list.reduce((sum, entry) => sum + entry.quantityDone, 0);
    const skilled = list.reduce((sum, entry) => sum + entry.skilledWorkerDays, 0);
    const helpers = list.reduce((sum, entry) => sum + entry.helperWorkerDays, 0);
    if (skilled <= 0) continue;
    const perEntry = list.map((entry) => entry.quantityDone / entry.skilledWorkerDays);
    const output = totalQuantity / skilled; const helperRatio = helpers / skilled;
    const isUsed = list.length >= MINIMUM_ENTRIES_TO_CALIBRATE;
    const hasRange = list.length >= MINIMUM_ENTRIES_FOR_RANGE;
    const dates = list.map((entry) => entry.date).sort();
    const packOutput = row?.outputPerCrewDay ?? null;
    const packRatio = row ? row.crewWorkers - 1 : null;
    // figures.push({
    //   workKey, description: row?.description ?? workKey, unit: row?.unit ?? list[0].unit, entries: list.length, totalQuantity: rounded(totalQuantity), totalSkilledWorkerDays: rounded(skilled),
    //   outputPerSkilledDay: rounded(output), helperRatio: rounded(helperRatio), lowest: hasRange ? rounded(Math.min(...perEntry)) : null, highest: hasRange ? rounded(Math.max(...perEntry)) : null,
    //   isUsed, packOutput: packOutput === null ? null : rounded(packOutput, 3), packHelperRatio: packRatio === null ? null : rounded(packRatio),
    //   differencePercentage: packOutput ? rounded(((output - packOutput) / packOutput) * 100, 1) : null, firstDate: dates[0], lastDate: dates[dates.length - 1],
    // });

    const firstEntry = list[0];
    if (!firstEntry) continue; // list is empty for this workKey — nothing to report

    const firstDate = dates[0];
    const lastDate = dates[dates.length - 1];
    if (firstDate === undefined || lastDate === undefined) continue; // no dated entries — nothing to report

    figures.push({
      workKey, description: row?.description ?? workKey, unit: row?.unit ?? firstEntry.unit, entries: list.length, totalQuantity: rounded(totalQuantity), totalSkilledWorkerDays: rounded(skilled),
      outputPerSkilledDay: rounded(output), helperRatio: rounded(helperRatio), lowest: hasRange ? rounded(Math.min(...perEntry)) : null, highest: hasRange ? rounded(Math.max(...perEntry)) : null,
      isUsed, packOutput: packOutput === null ? null : rounded(packOutput, 3), packHelperRatio: packRatio === null ? null : rounded(packRatio),
      differencePercentage: packOutput ? rounded(((output - packOutput) / packOutput) * 100, 1) : null, firstDate, lastDate,
    });

    // if (isUsed) overrides.push({
    //   workKey, outputPerCrewDay: rounded(output, 4), crewWorkers: Math.max(1, rounded(1 + helperRatio)),
    //   ...(hasRange ? { outputLow: rounded(Math.min(...perEntry), 4), outputHigh: rounded(Math.max(...perEntry), 4) } : {}),
    //   source: `Site records: ${list.length} entries from ${dates[0]} to ${dates[dates.length - 1]}, ${rounded(totalQuantity)} ${row?.unit ?? list[0].unit} in ${rounded(skilled)} skilled worker-days (${rounded(helpers)} helper worker-days)`,
    // });

    if (isUsed) overrides.push({
      workKey, outputPerCrewDay: rounded(output, 4), crewWorkers: Math.max(1, rounded(1 + helperRatio)),
      ...(hasRange ? { outputLow: rounded(Math.min(...perEntry), 4), outputHigh: rounded(Math.max(...perEntry), 4) } : {}),
      source: `Site records: ${list.length} entries from ${firstDate} to ${lastDate}, ${rounded(totalQuantity)} ${row?.unit ?? firstEntry.unit} in ${rounded(skilled)} skilled worker-days (${rounded(helpers)} helper worker-days)`,
    });
  }
  figures.sort((a, b) => a.description.localeCompare(b.description));
  return { figures, overrides };
};

/** How much of each work item the design needs, how much has been logged, and the share done. Pure, for the screen and for tests. */
export const progressAgainstDesign = (quantities: { rateKey: string; quantity: number; item: string; unit: string }[], entries: SiteProgressEntry[], designId: string): { workKey: string; item: string; unit: string; planned: number; done: number; percentage: number }[] => {
  const planned = new Map<string, { item: string; unit: string; quantity: number }>();
  for (const line of quantities) { const current = planned.get(line.rateKey); planned.set(line.rateKey, { item: current ? `${current.item}; ${line.item}` : line.item, unit: line.unit, quantity: (current?.quantity ?? 0) + line.quantity }); }
  const done = new Map<string, number>();
  for (const entry of entries) if (entry.designId === designId) done.set(entry.workKey, (done.get(entry.workKey) ?? 0) + entry.quantityDone);
  return [...planned.entries()].filter(([workKey]) => done.has(workKey)).map(([workKey, plan]) => ({ workKey, item: plan.item, unit: plan.unit, planned: rounded(plan.quantity), done: rounded(done.get(workKey) ?? 0), percentage: plan.quantity > 0 ? Math.min(999, rounded(((done.get(workKey) ?? 0) / plan.quantity) * 100, 0)) : 0 }));
};
