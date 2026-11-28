import { buildCivilMindBlock } from "./construction.civilmind.js";
import type { CivilMindBlock } from "./construction.civilmind.js";
import type { ConstructionInput, DesignAnalysis, QuantityLine, SignOff } from "./construction.types.js";

/**
 * The package Building Studio hands to CivilMind Pro: what was designed, what was checked, what the engineer signed, and
 * the quantity lines to plan the site from. It is plain JSON with a version number so CivilMind can read it without
 * knowing anything about the studio's code. Version 1.1.0 adds the civilMind block: the fields CivilMind's own calculator forms ask for,
 * read from its prototype files. Whether CivilMind will import this file is not confirmed yet: this is our half.
 */
export const CIVILMIND_HANDOFF_SCHEMA = "rams.buildingStudio.civilMindHandoff";
export const CIVILMIND_HANDOFF_VERSION = "1.1.0";

export interface CivilMindHandoff {
  schema: typeof CIVILMIND_HANDOFF_SCHEMA;
  schemaVersion: string;
  status: {
    approvalState: "draftNotApproved" | "engineerSignedForThisVersion";
    notice: string;
    rulePack: { id: string; version: string; dataStatus: string };
    complianceVerdict: "hasFailures" | "needsReview" | "readyForEngineerReview";
    engineerSignOff: { engineerName: string; registrationNumber: string; registrationBody: string; signedAt: string } | null;
    usesSampleRates: boolean;
  };
  design: {
    name: string;
    designHash: string;
    jurisdiction: string;
    plotAreaSquareMetres: number;
    builtUpAreaSquareMetres: number;
    floorsLabel: string;
    buildingHeightMetres: number;
    floorAreaRatio: number;
    levels: { name: string; elevationMetres: number }[];
  };
  structurePreDesign: {
    concreteGrade: string;
    steelGrade: string;
    columnCount: number;
    columnSideMillimetres: number;
    slabDepthMillimetres: number;
    beamDepthMillimetres: number;
    footingSideMillimetres: number;
    steelKilogramsPerSquareFoot: number;
    notice: string;
  };
  boq: {
    lines: Pick<QuantityLine, "lineId" | "group" | "item" | "quantity" | "unit" | "rateKey" | "rate" | "rateSource" | "amount" | "basis">[];
    subtotal: number;
    contingencyPercentage: number;
    total: number;
    currency: "INR";
    rateNotice: string;
  };
  civilMind: CivilMindBlock;
  materials: { materialKey: string; name: string; quantity: number; unit: string }[];
  itemsForEngineer: { ruleId: string; title: string; clause: string; status: string; detail: string }[];
}

/** A sign-off as stored by the server (a Date) or by the browser build (an ISO string). */
export type SignOffRecord = Omit<SignOff, "signedAt"> & { signedAt: Date | string };

export const buildCivilMindHandoff = (name: string, input: ConstructionInput, analysis: DesignAnalysis, signOff: SignOffRecord | null): CivilMindHandoff => {
  const isSignedForThisVersion = signOff !== null && signOff.designHash === analysis.designHash;
  const usesSampleRates = analysis.quantities.lines.some((line) => line.rateSource === "sample");
  return {
    schema: CIVILMIND_HANDOFF_SCHEMA,
    schemaVersion: CIVILMIND_HANDOFF_VERSION,
    status: {
      approvalState: isSignedForThisVersion ? "engineerSignedForThisVersion" : "draftNotApproved",
      notice: isSignedForThisVersion
        ? "An engineer has signed this exact version. The rule pack may still be marked draft; check rulePack.dataStatus."
        : "Draft. Not approved for construction. No engineer has signed this version.",
      rulePack: { id: analysis.compliance.packId, version: analysis.compliance.packVersion, dataStatus: analysis.compliance.packDataStatus },
      complianceVerdict: analysis.compliance.overall,
      engineerSignOff: isSignedForThisVersion && signOff
        ? { engineerName: signOff.engineerName, registrationNumber: signOff.registrationNumber, registrationBody: signOff.registrationBody, signedAt: new Date(signOff.signedAt).toISOString() }
        : null,
      usesSampleRates,
    },
    design: {
      name,
      designHash: analysis.designHash,
      jurisdiction: input.location.district ? `Tamil Nadu, ${input.location.district}` : "Tamil Nadu",
      plotAreaSquareMetres: analysis.summary.plotAreaSquareMetres,
      builtUpAreaSquareMetres: analysis.summary.builtUpAreaSquareMetres,
      floorsLabel: analysis.summary.floorsLabel,
      buildingHeightMetres: analysis.summary.buildingHeightMetres,
      floorAreaRatio: analysis.summary.floorAreaRatio,
      levels: analysis.levels.map((level) => ({ name: level.name, elevationMetres: level.elevationMetres })),
    },
    structurePreDesign: {
      concreteGrade: analysis.structure.concreteGrade,
      steelGrade: analysis.structure.steelGrade,
      columnCount: analysis.structure.grid.columnCount,
      columnSideMillimetres: analysis.structure.column.sideMillimetres,
      slabDepthMillimetres: analysis.structure.slab.overallDepthMillimetres,
      beamDepthMillimetres: analysis.structure.beam.overallDepthMillimetres,
      footingSideMillimetres: analysis.structure.footing.sideMillimetres,
      steelKilogramsPerSquareFoot: analysis.structure.steelKilogramsPerSquareFoot,
      notice: analysis.structure.preliminaryNotice,
    },
    boq: {
      lines: analysis.quantities.lines.map((line) => ({ lineId: line.lineId, group: line.group, item: line.item, quantity: line.quantity, unit: line.unit, rateKey: line.rateKey, rate: line.rate, rateSource: line.rateSource, amount: line.amount, basis: line.basis })),
      subtotal: analysis.quantities.subtotal,
      contingencyPercentage: analysis.quantities.contingencyPercentage,
      total: analysis.quantities.total,
      currency: "INR",
      rateNotice: analysis.quantities.rateNotice,
    },
    civilMind: buildCivilMindBlock(input, analysis),
    materials: analysis.quantities.materials.map((material) => ({ materialKey: material.materialKey, name: material.name, quantity: material.quantity, unit: material.unit })),
    itemsForEngineer: analysis.compliance.results
      .filter((result) => result.status === "fail" || result.status === "warn" || result.status === "notChecked" || result.status === "info")
      .map((result) => ({ ruleId: result.ruleId, title: result.title, clause: result.clause, status: result.status, detail: result.calculation || result.required })),
  };
};
