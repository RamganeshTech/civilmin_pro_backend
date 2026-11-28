/**
 * One call that turns a design input into everything the screens show: envelope, plans, rule results, structure,
 * quantities and a hash that changes whenever the design (or the rule pack) changes, so a sign-off can go stale.
 */
import { BUILDING_KINDS } from "./construction.constants.js";
import { buildLayout, buildLevels, buildingHeightMetres, computeEnvelope, DesignError, floorsLabel, squareFeet } from "./construction.geometry.js";
import { resolveFacade } from "./construction.facade.js";
import { hashOf } from "./construction.hash.js";
// import { takeOffAndCost } from "./construction.quantities";

import { classifyBuilding, evaluateRulePack, requiredOpenSpaces, round } from "./construction.rules.js";
import type { Measures } from "./construction.rulepack.types.js";
import { rulePackFor } from "./construction.rulepacks.js";
import { preDesignStructure } from "./construction.structure.js";
import type { ConstructionInput, DesignAnalysis, PriceInputs } from "./construction.types.js";
import { takeOffAndCost } from "./construction.quantities.js";

export const analyseDesign = (input: ConstructionInput, prices: PriceInputs | null = null): DesignAnalysis => {
  const pack = rulePackFor(input.jurisdiction);
  const { plot, building } = input;
  const height = buildingHeightMetres(building);
  const classification = classifyBuilding(pack, { buildingHeightMetres: height, dwellingUnits: building.dwellingUnits, upperFloors: building.upperFloors, groundFloorUse: building.groundFloorUse });
  if (classification.category === "highRise") {
    throw new DesignError(`${classification.reason} High-rise design (Rule 39) is not in this release: reduce the floors or the floor height, or take this to an architect-led approval route.`);
  }
  const before: Measures = {
    plotWidthMetres: plot.widthMetres, plotDepthMetres: plot.depthMetres, roadWidthMetres: plot.roadWidthMetres, areaType: plot.areaType,
    groundFloorUse: building.groundFloorUse, upperFloors: building.upperFloors, buildingHeightMetres: height, dwellingUnits: building.dwellingUnits, category: classification.category, planningAuthority: input.location.planningAuthority,
  };
  const required = requiredOpenSpaces(pack, before);
  const envelope = computeEnvelope(plot, building, required);
  const levels = buildLevels(building);
  const { floors, stair } = buildLayout(building, envelope.footprint);
  const structure = preDesignStructure({ input, footprint: envelope.footprint, floors, buildingHeightMetres: height });

  const footprintArea = envelope.footprint.widthMetres * envelope.footprint.depthMetres;
  const plotArea = plot.widthMetres * plot.depthMetres;
  const habitableFloors = building.groundFloorUse === "stilt" ? building.upperFloors : building.upperFloors + 1;
  const builtUp = footprintArea * habitableFloors;
  const floorAreaRatio = builtUp / plotArea;
  const stiltArea = building.groundFloorUse === "stilt" ? footprintArea : 0;
  const clearHeight = building.floorHeightMetres - structure.slab.overallDepthMillimetres / 1000 - 0.05;

  const measures: Measures = {
    ...before,
    frontSetbackMetres: envelope.setbacks.frontMetres, rearSetbackMetres: envelope.setbacks.rearMetres, leftSetbackMetres: envelope.setbacks.leftMetres, rightSetbackMetres: envelope.setbacks.rightMetres,
    minimumSideSetbackMetres: Math.min(envelope.setbacks.leftMetres, envelope.setbacks.rightMetres),
    floorAreaRatio: round(floorAreaRatio, 4), builtUpAreaSquareMetres: round(builtUp, 3), clearHeightMetres: round(clearHeight, 3), categoryReason: classification.reason,
  };
  const rooms = floors.flatMap((floor) => floor.rooms.map((room) => ({ floorName: floor.name, room })));
  const compliance = evaluateRulePack(pack, {
    measures, rooms, stair, buildingKind: building.kind, concreteGrade: structure.concreteGrade, exposure: input.structure.exposure, seismicZone: input.structure.seismicZone,
  }, classification.label);
  // Add the FSI working in the plain words an owner understands.
  const fsiResult = compliance.results.find((result) => result.ruleId === "tn.35.fsi");
  if (fsiResult) fsiResult.calculation = `${round(builtUp, 2)} m² built-up (${round(footprintArea, 2)} m² × ${habitableFloors} habitable floor${habitableFloors === 1 ? "" : "s"}${stiltArea > 0 ? ", stilt parking not counted" : ""}) ÷ plot ${round(plotArea, 2)} m² = ${round(floorAreaRatio, 3)}`;

  const facade = resolveFacade(input, envelope, levels);
  const quantities = takeOffAndCost({ input, facade, footprint: envelope.footprint, floors, levels, structure, stair, prices, builtUpAreaSquareMetres: builtUp });
  const steelLine = quantities.lines.find((line) => line.rateKey === "civil.steel");
  structure.steelKilogramsPerSquareFoot = steelLine && builtUp > 0 ? round(steelLine.quantity / squareFeet(builtUp), 2) : 0;

  return {
    summary: {
      plotAreaSquareMetres: round(plotArea, 2), plotAreaSquareFeet: round(squareFeet(plotArea), 0),
      footprintAreaSquareMetres: round(footprintArea, 2), floorsLabel: floorsLabel(building), storeys: building.upperFloors + 1, buildingHeightMetres: round(height, 2),
      builtUpAreaSquareMetres: round(builtUp, 2), builtUpAreaSquareFeet: round(squareFeet(builtUp), 0), floorAreaRatio: round(floorAreaRatio, 3), plotCoveragePercentage: round((footprintArea / plotArea) * 100, 1),
      stiltAreaSquareMetres: round(stiltArea, 2),
    },
    envelope, levels, floors, stair, compliance, structure, quantities, facade,
    designHash: hashOf({ input, packVersion: pack.version }),
    providers: [],
  };
};

export const BUILDING_KIND_LIST = BUILDING_KINDS;
