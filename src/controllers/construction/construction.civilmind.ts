import type { CompassDirection } from "./construction.constants.js";
import { round } from "./construction.rules.js";
import type { ConstructionInput, DesignAnalysis } from "./construction.types.js";

/**
 * What Building Studio hands to CivilMind Pro's Cost Calculator / BOQ Generator.
 *
 * CivilMind prices work from a Formula Engine: for each work category (brickwork, plastering, rccSlab, ...) it takes a few
 * fields in feet, square feet, inches or millimetres and returns BOQ lines. This module turns the studio's design into
 * exactly those fields, so CivilMind's own formulas, IS clause references and rate snapshots do the pricing. The
 * studio's own rupee estimate uses sample rates and is not meant to be shown beside CivilMind's numbers.
 *
 * Field names and units were read from the prototype file cost_calculator_civil_mind_pro_updated.html (INPUT_FORMS).
 * If CivilMind's forms change, only this file changes.
 */
export const CIVILMIND_INPUT_CONTRACT = "civilmind.calculator.inputForms/prototype-2026-11-01";

const FEET_PER_METRE = 3.280839895;
const SQUARE_FEET_PER_SQUARE_METRE = 10.7639104;
const FOUNDATION_DEPTH_METRES = 1.5; // same value the studio's own take-off uses
const COLUMN_SIZE_OPTIONS_MILLIMETRES = [230, 300, 450] as const; // the only sizes CivilMind's RCC Column form offers

export interface CivilMindFormulaEntry {
  /** CivilMind category id, for example "brickwork" or "rccSlab". */
  categoryId: string;
  label: string;
  /** Field ids exactly as CivilMind's form names them; selects carry the option value as text. */
  inputs: Record<string, number | string>;
  /** Enter this entry this many times when CivilMind's form describes only one element of a kind. */
  repeat: number;
  basis: string;
}

export interface CivilMindProjectFields {
  projectType: "Residential" | "Apartment";
  builtUpAreaSquareFeet: number;
  /** CivilMind counts the ground floor: G+2 is 3. */
  floors: number;
  basement: "Stilt Parking" | "No Basement";
  basementSelectValue: "stilt" | "no";
  plotAreaSquareFeet: number;
  plotDimensions: string;
  facing: string;
  planningAuthority: string;
  city: string;
  district: string;
  notHeldByStudio: string[];
}

export interface CivilMindBlock {
  inputContract: typeof CIVILMIND_INPUT_CONTRACT;
  project: CivilMindProjectFields;
  entries: CivilMindFormulaEntry[];
  notProvided: { categoryId: string; reason: string }[];
  notice: string;
}

const FACING_LABEL: Record<CompassDirection, string> = {
  N: "North Facing", NE: "North-East", E: "East Facing", SE: "South-East Facing", S: "South Facing", SW: "South-West Facing", W: "West Facing", NW: "North-West Facing",
};

const feet = (metres: number): number => round(metres * FEET_PER_METRE, 2);
const squareFeet = (squareMetres: number): number => round(squareMetres * SQUARE_FEET_PER_SQUARE_METRE, 1);
const nearestColumnOption = (millimetres: number): number => COLUMN_SIZE_OPTIONS_MILLIMETRES.reduce((best, option) => (Math.abs(option - millimetres) < Math.abs(best - millimetres) ? option : best));

/** The wall, plaster and floor areas the studio's take-off uses (kept in step by a test against the brickwork line). */
export const measureEnvelopeWork = (input: ConstructionInput, analysis: DesignAnalysis) => {
  const { building } = input;
  const footprint = analysis.envelope.footprint;
  const structure = analysis.structure;
  const beamDepth = structure.beam.overallDepthMillimetres / 1000;
  const habitableFloors = analysis.floors.filter((floor) => floor.rooms.some((room) => room.kind !== "parking" && room.kind !== "stair" && room.kind !== "lobby"));
  const perimeter = 2 * (footprint.widthMetres + footprint.depthMetres);
  const clearWallHeightMetres = building.floorHeightMetres - beamDepth;
  const externalWallArea = habitableFloors.length * perimeter * clearWallHeightMetres;
  let internalWallLength = 0;
  for (const floor of habitableFloors) {
    const roomPerimeter = floor.rooms.filter((room) => room.kind !== "parking").reduce((sum, room) => sum + 2 * (room.rectangle.widthMetres + room.rectangle.depthMetres), 0);
    internalWallLength += Math.max(0, (roomPerimeter - perimeter) / 2);
  }
  const internalWallArea = internalWallLength * clearWallHeightMetres;
  const windows = analysis.floors.flatMap((floor) => floor.windows);
  const doors = analysis.floors.flatMap((floor) => floor.doors);
  const ventilators = windows.filter((window) => window.heightMetres < 0.5);
  const regularWindows = windows.filter((window) => window.heightMetres >= 0.5);
  const openingArea = (list: { widthMetres: number; heightMetres: number }[]): number => list.reduce((sum, item) => sum + item.widthMetres * item.heightMetres, 0);
  const externalNet = Math.max(0, externalWallArea - openingArea(windows) - openingArea(doors.filter((door) => door.side === "front")));
  const internalNet = Math.max(0, internalWallArea - openingArea(doors.filter((door) => door.side === "inside")));
  const parapetArea = perimeter * building.parapetHeightMetres;
  const ceilingArea = habitableFloors.length * footprint.widthMetres * footprint.depthMetres;
  const netFloorArea = habitableFloors.reduce((sum, floor) => sum + floor.rooms.filter((room) => room.kind !== "stair" && room.kind !== "parking").reduce((inner, room) => inner + room.areaSquareMetres, 0), 0);
  const wetArea = habitableFloors.reduce((sum, floor) => sum + floor.rooms.filter((room) => room.kind === "bathroom" || room.kind === "toilet").reduce((inner, room) => inner + room.areaSquareMetres, 0), 0);
  return { clearWallHeightMetres, externalNet, internalNet, parapetArea, ceilingArea, netFloorArea, wetArea, regularWindowCount: regularWindows.length, ventilatorCount: ventilators.length, doorCount: doors.length };
};

export const buildCivilMindBlock = (input: ConstructionInput, analysis: DesignAnalysis): CivilMindBlock => {
  const { building } = input;
  const { summary, structure, stair } = analysis;
  const footprint = analysis.envelope.footprint;
  const storeys = building.upperFloors + 1;
  const work = measureEnvelopeWork(input, analysis);
  const wallHeightFeet = feet(work.clearWallHeightMetres);
  const lengthFor = (areaSquareMetres: number): number => (wallHeightFeet > 0 ? round((areaSquareMetres * SQUARE_FEET_PER_SQUARE_METRE) / wallHeightFeet, 1) : 0);

  const columnCount = structure.grid.columnCount;
  const columnsAlongWidth = structure.grid.columnsAlongWidth;
  const columnsAlongDepth = structure.grid.columnsAlongDepth;
  const beamSegmentsPerLevel = columnsAlongDepth * (columnsAlongWidth - 1) + columnsAlongWidth * (columnsAlongDepth - 1);
  const beamLengthPerLevelMetres = columnsAlongDepth * footprint.widthMetres + columnsAlongWidth * footprint.depthMetres;
  const beamLevels = storeys + 1;
  const footingSideFeet = feet(structure.footing.sideMillimetres / 1000);
  const columnSizeMillimetres = nearestColumnOption(Math.max(structure.column.widthMillimetres, structure.column.depthMillimetres));

  const candidates: CivilMindFormulaEntry[] = [
    { categoryId: "brickwork", label: "External walls, 9-inch", repeat: 1, inputs: { length: lengthFor(work.externalNet), height: wallHeightFeet, thickness: "0.75", mortarRatio: "6", waste: 10 },
      basis: `${round(work.externalNet, 1)} m² of external wall net of windows and the front door, over a clear wall height of ${wallHeightFeet} ft` },
    { categoryId: "brickwork", label: "Internal walls and parapet, 4.5-inch", repeat: 1, inputs: { length: lengthFor(work.internalNet + work.parapetArea), height: wallHeightFeet, thickness: "0.375", mortarRatio: "6", waste: 10 },
      basis: `${round(work.internalNet, 1)} m² of internal wall net of doors plus ${round(work.parapetArea, 1)} m² of parapet (the parapet uses the same clear wall height here, so its length is a volume-equivalent figure)` },
    { categoryId: "plastering", label: "Internal wall plaster, 12 mm", repeat: 1, inputs: { area: squareFeet(work.externalNet + work.internalNet * 2), thickness: "12", ratio: "4" }, basis: "inner face of external walls plus both faces of internal walls" },
    { categoryId: "plastering", label: "Ceiling plaster, 6 mm", repeat: 1, inputs: { area: squareFeet(work.ceilingArea), thickness: "6", ratio: "3" }, basis: `${round(work.ceilingArea, 1)} m² of ceilings on habitable floors` },
    { categoryId: "plastering", label: "External plaster, 15 mm", repeat: 1, inputs: { area: squareFeet(work.externalNet + work.parapetArea * 2), thickness: "15", ratio: "6" }, basis: "outer face of external walls plus the parapet on both faces" },
    { categoryId: "steel", label: "Reinforcement by built-up area", repeat: 1, inputs: { builtUpArea: summary.builtUpAreaSquareFeet, buildingType: "residential" }, basis: "CivilMind's rule-of-thumb steel; the studio's own bar weights are in structurePreDesign for comparison" },
    { categoryId: "foundation", label: "Isolated footing and excavation", repeat: columnCount, inputs: { length: footingSideFeet, width: footingSideFeet, depth: feet(FOUNDATION_DEPTH_METRES), soilType: "clay" },
      basis: `${columnCount} footings of ${footingSideFeet} ft square; the soil type is set to clay (swell 15%) because the studio's hard, medium and soft classes do not map to CivilMind's sandy, clay and black cotton. Choose on site.` },
    { categoryId: "rccSlab", label: "Floor and roof slabs", repeat: storeys, inputs: { length: feet(footprint.widthMetres), width: feet(footprint.depthMetres), depth: round(structure.slab.overallDepthMillimetres / 25.4, 1) },
      basis: `${storeys} slabs of ${round(footprint.widthMetres, 2)} × ${round(footprint.depthMetres, 2)} m, ${structure.slab.overallDepthMillimetres} mm thick` },
    { categoryId: "rccColumn", label: "Columns, all floors", repeat: 1, inputs: { noOfColumns: columnCount * storeys, height: feet(building.floorHeightMetres), size: String(columnSizeMillimetres) },
      basis: `${columnCount} columns × ${storeys} storeys; the studio's column is ${structure.column.widthMillimetres} × ${structure.column.depthMillimetres} mm and CivilMind offers ${COLUMN_SIZE_OPTIONS_MILLIMETRES.join(", ")} mm, so ${columnSizeMillimetres} mm is the nearest` },
    { categoryId: "rccBeam", label: "Beams, plinth and every slab level", repeat: 1, inputs: { noOfBeams: beamSegmentsPerLevel * beamLevels, length: feet(beamLengthPerLevelMetres / beamSegmentsPerLevel), width: structure.beam.widthMillimetres, depth: structure.beam.overallDepthMillimetres },
      basis: `${beamSegmentsPerLevel} beam spans per level × ${beamLevels} levels, average span ${round(beamLengthPerLevelMetres / beamSegmentsPerLevel, 2)} m` },
    { categoryId: "flooring", label: "Floor tiling", repeat: 1, inputs: { area: squareFeet(work.netFloorArea), mortarRatio: "4", tileType: "vitrified", tileSize: "0.36", waste: 6 }, basis: `${round(work.netFloorArea, 1)} m² of net room area excluding stair and parking` },
    { categoryId: "waterproof", label: "Terrace", repeat: 1, inputs: { area: squareFeet(footprint.widthMetres * footprint.depthMetres), surfaceType: "terrace" }, basis: "roof slab area" },
    { categoryId: "waterproof", label: "Toilet and bathroom floors", repeat: 1, inputs: { area: squareFeet(work.wetArea), surfaceType: "toilet" }, basis: `${round(work.wetArea, 1)} m² of bathrooms and toilets` },
    { categoryId: "paint", label: "Walls inside and out", repeat: 1, inputs: { wallArea: squareFeet(work.externalNet * 2 + work.internalNet * 2), doors: work.doorCount, windows: work.regularWindowCount }, basis: "inner and outer faces of external walls plus both faces of internal walls" },
    { categoryId: "staircase", label: "Main stair", repeat: 1, inputs: { floors: storeys, riser: stair.riserMillimetres, tread: stair.treadMillimetres }, basis: `${stair.risersPerFloor} risers per floor` },
    { categoryId: "thumbrule", label: "Whole-building thumb rules", repeat: 1, inputs: { builtUpArea: summary.builtUpAreaSquareFeet }, basis: "built-up area counted as the studio counts it for FSI" },
  ];
  const entries = candidates.filter((entry) => Object.values(entry.inputs).every((value) => typeof value !== "number" || (Number.isFinite(value) && value > 0)));

  return {
    inputContract: CIVILMIND_INPUT_CONTRACT,
    project: {
      projectType: input.building.kind === "apartment" ? "Apartment" : "Residential",
      builtUpAreaSquareFeet: summary.builtUpAreaSquareFeet,
      floors: storeys,
      basement: building.groundFloorUse === "stilt" ? "Stilt Parking" : "No Basement",
      basementSelectValue: building.groundFloorUse === "stilt" ? "stilt" : "no",
      plotAreaSquareFeet: summary.plotAreaSquareFeet,
      plotDimensions: `${round(input.plot.widthMetres * FEET_PER_METRE, 0)}ft × ${round(input.plot.depthMetres * FEET_PER_METRE, 0)}ft`,
      facing: FACING_LABEL[input.plot.frontFacing],
      planningAuthority: input.location.planningAuthority,
      city: input.location.city,
      district: input.location.district,
      notHeldByStudio: ["client name and mobile", "site address", "CMDA or building-permit number", "plot or survey number", "ward and zone", "contractor", "dates"],
    },
    entries,
    notProvided: [
      { categoryId: "electrical", reason: "The studio does not design the electrical layout, so light, fan and AC counts are not known." },
      { categoryId: "drainage", reason: "No plumbing layout, so pipe length is not known." },
      { categoryId: "septic", reason: "Needs the number of occupants and a water demand figure, which the studio does not hold." },
      { categoryId: "earthwork", reason: "Footing excavation is already inside the foundation entries; site levelling is not designed." },
      { categoryId: "compound", reason: "Boundary wall length and height are not designed as quantities." },
      { categoryId: "aac", reason: "The studio assumes clay brick walls." },
      { categoryId: "falseCeiling", reason: "Rate Card services are chosen by the estimator; the studio does not design ceilings, partitions or fabrication." },
    ],
    notice: "Quantities for CivilMind's calculator, taken from a draft design that no licensed engineer has approved. CivilMind's Formula Engine and its rate snapshots do the pricing.",
  };
};
