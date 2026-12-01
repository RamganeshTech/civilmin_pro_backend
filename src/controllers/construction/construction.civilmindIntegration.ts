/**
 * Where Building Studio meets CivilMind Pro. Everything here follows the answers CivilMind's technical team gave on 2 Nov 2026
 * (owner: Prabhu Kumar). It is pure: no database, no network, so it can be tested and so the one place that calls CivilMind's
 * APIs only has to hand the answers in.
 *
 *  - Rejection codes: the six SiteOps codes supplied so far (Q6).
 *  - Rate map: which CivilMind material item prices each of the studio's 42 rate keys (Q7, Q8, Q9).
 *  - ratesFromMaterialItems: turns the answer of GET baseurl/api/material-items/v1/:organizationId into the studio's price inputs.
 */
import { SAMPLE_CIVIL_RATES } from "./construction.quantities.js";
import type { PriceInputs } from "./construction.types.js";

/* ------------------------------------------------------------------ rejection codes (Q6) */

/**
 * TODO(CivilMind team, Q6): SiteOps has 12 rejection codes. Only these six were supplied on 2 Nov 2026. Add the other six here
 * when they are sent; nothing else needs to change. The exact error body CivilMind uses is also still to be confirmed [Verify].
 */
export const CIVILMIND_REJECTION_STATUS = {
  ROLE_NOT_AUTHORIZED: 403,
  PRIOR_GATE_OPEN: 409,
  SOURCE_SET_UNVERIFIED: 409,
  BLOCKING_CONTROL_OPEN: 409,
  DRAWING_SUPERSEDED: 409,
  EVIDENCE_MISSING: 422,
} as const;
export type CivilMindRejectionCode = keyof typeof CIVILMIND_REJECTION_STATUS;

export class CivilMindRejection extends Error {
  readonly code: CivilMindRejectionCode;
  readonly statusCode: number;
  constructor(code: CivilMindRejectionCode, message: string) {
    super(message);
    this.name = "CivilMindRejection";
    this.code = code;
    this.statusCode = CIVILMIND_REJECTION_STATUS[code];
  }
  toBody(): { success: false; code: CivilMindRejectionCode; message: string } {
    return { success: false, code: this.code, message: this.message };
  }
}

/* ------------------------------------------------------------------ rate map (Q7, Q8, Q9) */

/** What identifies one material item in CivilMind: its product name, or its reference number. */
export interface CivilMindItemMatch { productName?: string; refNo?: string }

/**
 * One entry per studio rate key. `match: null` means "no CivilMind item named yet": that key keeps the labelled sample rate.
 *
 * TODO(Ram sir / Prabhu, Q8): the team has no item codes for these 42 keys yet. When they exist, put the product name or the
 * reference number in `match` below, and that key will take its rate from CivilMind. Until then the sample rate is used and
 * the screen says so. Where one CivilMind item can price more than one key, put the same item in both.
 */
export const RATE_ITEM_MAP: Record<string, { match: CivilMindItemMatch | null }> = Object.fromEntries(
  Object.keys(SAMPLE_CIVIL_RATES).map((rateKey) => [rateKey, { match: null }]),
);

/** The CivilMind material-item shape the studio reads (only the fields it needs; the rest are ignored). */
export interface CivilMindMaterialItem {
  productName: string;
  refNo?: string;
  unit: string;
  currentRate: number;
  status?: string;
  isActive?: boolean;
}

/**
 * CivilMind's unit → the studio's unit, with how many CivilMind units make one studio unit.
 * Rate per studio unit = CivilMind rate × that number. Example: ₹60 per Cft → 60 × 35.3147 = ₹2,118.88 per m³.
 */
export const CIVILMIND_UNIT_TO_STUDIO: Record<string, { studioUnit: string; civilMindUnitsPerStudioUnit: number }> = {
  Cum: { studioUnit: "m³", civilMindUnitsPerStudioUnit: 1 },
  Cft: { studioUnit: "m³", civilMindUnitsPerStudioUnit: 35.3146667 },
  Sqm: { studioUnit: "m²", civilMindUnitsPerStudioUnit: 1 },
  Sqft: { studioUnit: "m²", civilMindUnitsPerStudioUnit: 10.7639104 },
  Kg: { studioUnit: "kg", civilMindUnitsPerStudioUnit: 1 },
  Ton: { studioUnit: "kg", civilMindUnitsPerStudioUnit: 0.001 },
  Rft: { studioUnit: "m", civilMindUnitsPerStudioUnit: 3.280839895 },
  Bag: { studioUnit: "bags", civilMindUnitsPerStudioUnit: 1 },
  Nos: { studioUnit: "nos", civilMindUnitsPerStudioUnit: 1 },
};

export type SkipReason = "noItemNamedYet" | "itemNotFoundInCivilMind" | "itemNotActive" | "unitCannotBeConverted" | "rateNotPositive";
export interface RateMappingReport {
  prices: PriceInputs;
  /** Keys that now take their rate from CivilMind. */
  fromCivilMind: string[];
  /** Keys that keep the labelled sample rate, with the reason (this is the TODO list for Prabhu). */
  keptSample: { rateKey: string; reason: SkipReason; detail: string }[];
}

const same = (left: string | undefined, right: string | undefined): boolean => left !== undefined && right !== undefined && left.trim().toLowerCase() === right.trim().toLowerCase() && left.trim() !== "";

export const ratesFromMaterialItems = (items: CivilMindMaterialItem[], map: Record<string, { match: CivilMindItemMatch | null }> = RATE_ITEM_MAP): RateMappingReport => {
  const rates: Record<string, number> = {};
  const fromCivilMind: string[] = [];
  const keptSample: RateMappingReport["keptSample"] = [];
  for (const rateKey of Object.keys(SAMPLE_CIVIL_RATES)) {
    const match = map[rateKey]?.match ?? null;
    if (!match) { keptSample.push({ rateKey, reason: "noItemNamedYet", detail: "No CivilMind item is named for this key yet (Q8)." }); continue; }
    const item = items.find((candidate) => same(candidate.refNo, match.refNo) || same(candidate.productName, match.productName));
    if (!item) { keptSample.push({ rateKey, reason: "itemNotFoundInCivilMind", detail: `No material item "${match.productName ?? match.refNo}" in CivilMind.` }); continue; }
    if (item.isActive === false || (item.status !== undefined && item.status !== "Active")) { keptSample.push({ rateKey, reason: "itemNotActive", detail: `"${item.productName}" is ${item.status ?? "inactive"} in CivilMind.` }); continue; }
    const conversion = CIVILMIND_UNIT_TO_STUDIO[item.unit];
    const studioUnit = SAMPLE_CIVIL_RATES[rateKey]?.unit;
    if (!conversion || conversion.studioUnit !== studioUnit) { keptSample.push({ rateKey, reason: "unitCannotBeConverted", detail: `"${item.productName}" is priced per ${item.unit}; this key needs ${studioUnit}.` }); continue; }
    const rate = item.currentRate * conversion.civilMindUnitsPerStudioUnit;
    if (!Number.isFinite(rate) || rate <= 0) { keptSample.push({ rateKey, reason: "rateNotPositive", detail: `"${item.productName}" has rate ${item.currentRate}.` }); continue; }
    rates[rateKey] = Math.round(rate * 100) / 100;
    fromCivilMind.push(rateKey);
  }
  return { prices: { rates, labour: null, sourceName: "CivilMind material rates" }, fromCivilMind, keptSample };
};
