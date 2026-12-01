/**
 * Preliminary RCC frame sizing from IS 456:2000 (limit state), IS 875 (loads) and IS 1893 (Part 1):2016 (earthquake).
 * Every step prints its sum. It is a PRE-design to size the frame, test the cost and brief the engineer; it is not a
 * structural analysis and never replaces the licensed structural engineer's design and drawings.
 */
import {
  CHARACTERISTIC_STRENGTH, CONCRETE_GRADES, MINIMUM_GRADE_BY_EXPOSURE, NOMINAL_COVER_BY_EXPOSURE, STEEL_YIELD_STRENGTH, ZONE_FACTOR,
} from "./construction.constants.js";
import type { ConcreteGrade } from "./construction.constants.js";
import { round } from "./construction.rules.js";
import type { ConstructionInput, FloorPlan, Rectangle, StructurePreDesign } from "./construction.types.js";

const UNIT_WEIGHT_CONCRETE = 25; // kN/m³, IS 875 Part 1
const UNIT_WEIGHT_BRICKWORK = 19; // kN/m³, burnt clay brickwork (IS 875 Part 1: about 18.8)
const UNIT_WEIGHT_PLASTER = 20.4; // kN/m³, cement mortar
const FLOOR_FINISH_LOAD = 1.0; // kN/m², tiles on screed [assumption]
const TERRACE_FINISH_LOAD = 1.5; // kN/m², waterproofing and brickbat coba [assumption]
const RESIDENTIAL_LIVE_LOAD = 2.0; // kN/m², IS 875 Part 2
const TERRACE_LIVE_LOAD = 1.5; // kN/m², IS 875 Part 2, accessible roof [Likely]
const BEAM_WIDTH_MILLIMETRES = 230;
const SLAB_MODIFICATION_FACTOR = 1.2; // IS 456 Fig. 4: assumed, the engineer refines with actual steel
const roundUp = (value: number, step: number): number => Math.ceil(value / step - 1e-9) * step;

const BAR_OPTIONS: { count: number; diameter: number }[] = [
  { count: 4, diameter: 12 }, { count: 4, diameter: 16 }, { count: 6, diameter: 16 }, { count: 8, diameter: 16 }, { count: 8, diameter: 20 },
  { count: 10, diameter: 20 }, { count: 12, diameter: 20 }, { count: 12, diameter: 25 }, { count: 16, diameter: 25 },
];
const barArea = (diameter: number): number => (Math.PI * diameter * diameter) / 4;

/** Spectral acceleration coefficient Sa/g by soil, IS 1893 (Part 1):2016 Fig. 2 [Likely]. */
export const spectralAcceleration = (period: number, soil: "hard" | "medium" | "soft"): number => {
  if (period < 0.1) return 1 + 15 * period;
  const plateauEnd = soil === "hard" ? 0.4 : soil === "medium" ? 0.55 : 0.67;
  if (period <= plateauEnd) return 2.5;
  const numerator = soil === "hard" ? 1.0 : soil === "medium" ? 1.36 : 1.67;
  return numerator / period;
};

// export const chooseConcreteGrade = (input: ConstructionInput): ConcreteGrade => {
//   const minimum = MINIMUM_GRADE_BY_EXPOSURE[input.structure.exposure];
//   if (input.structure.concreteGrade) return input.structure.concreteGrade;
//   // Four storeys and above: M25 at least, the usual practice for a multi-storey frame [Likely].
//   const storeys = input.building.upperFloors + 1;
//   const floor: ConcreteGrade = storeys >= 4 ? "M25" : minimum;
//   return CONCRETE_GRADES[Math.max(CONCRETE_GRADES.indexOf(minimum), CONCRETE_GRADES.indexOf(floor))];
// };


export const chooseConcreteGrade = (input: ConstructionInput): ConcreteGrade => {
  const minimum = MINIMUM_GRADE_BY_EXPOSURE[input.structure.exposure];
  if (input.structure.concreteGrade) return input.structure.concreteGrade;
  // Four storeys and above: M25 at least, the usual practice for a multi-storey frame [Likely].
  const storeys = input.building.upperFloors + 1;
  const floor: ConcreteGrade = storeys >= 4 ? "M25" : minimum;
  const grade = CONCRETE_GRADES[Math.max(CONCRETE_GRADES.indexOf(minimum), CONCRETE_GRADES.indexOf(floor))];
  if (!grade) throw new Error(`No concrete grade resolved for exposure "${input.structure.exposure}"`);
  return grade;
};


export interface StructureInputs {
  input: ConstructionInput;
  footprint: Rectangle;
  floors: FloorPlan[];
  buildingHeightMetres: number;
}

export const preDesignStructure = ({ input, footprint, floors, buildingHeightMetres }: StructureInputs): StructurePreDesign => {
  const { building, structure } = input;
  const storeys = building.upperFloors + 1;
  const grade = chooseConcreteGrade(input);
  const fck = CHARACTERISTIC_STRENGTH[grade];
  const fy = STEEL_YIELD_STRENGTH[structure.steelGrade];
  const cover = NOMINAL_COVER_BY_EXPOSURE[structure.exposure];
  const columnCover = Math.max(40, cover);

  /* grid */
  const bayCountWidth = Math.max(1, Math.round(footprint.widthMetres / structure.targetGridMetres));
  const bayCountDepth = Math.max(1, Math.round(footprint.depthMetres / structure.targetGridMetres));
  const spacingWidth = footprint.widthMetres / bayCountWidth;
  const spacingDepth = footprint.depthMetres / bayCountDepth;
  const positions: { xMetres: number; yMetres: number }[] = [];
  for (let row = 0; row <= bayCountDepth; row += 1) for (let column = 0; column <= bayCountWidth; column += 1) positions.push({ xMetres: round(footprint.xMinMetres + column * spacingWidth, 3), yMetres: round(footprint.yMinMetres + row * spacingDepth, 3) });

  /* slab (IS 456 cl. 23.2.1: basic span/effective depth 26 for continuous spans) */
  const shortSpan = Math.min(spacingWidth, spacingDepth);
  const longSpan = Math.max(spacingWidth, spacingDepth);
  const isTwoWay = longSpan / shortSpan <= 2;
  const basicRatio = 26;
  const effectiveDepth = (shortSpan * 1000) / (basicRatio * SLAB_MODIFICATION_FACTOR);
  const slabOverall = Math.max(125, roundUp(effectiveDepth + cover + 6, 5));
  const slabCalculation = `Short span ${round(shortSpan, 2)} m ÷ (basic ${basicRatio} × modification ${SLAB_MODIFICATION_FACTOR}) = effective depth ${round(effectiveDepth, 0)} mm; + cover ${cover} mm + half bar 6 mm → ${slabOverall} mm overall (minimum 125 mm). ${isTwoWay ? "Two-way slab (long ÷ short ≤ 2)." : "One-way slab (long ÷ short > 2)."}`;

  /* beam */
  const beamSpan = longSpan;
  const beamDepth = Math.max(300, roundUp((beamSpan * 1000) / 12, 25));
  const beamCalculation = `Longest span ${round(beamSpan, 2)} m ÷ 12 = ${round((beamSpan * 1000) / 12, 0)} mm → ${beamDepth} mm deep (minimum 300 mm) × ${BEAM_WIDTH_MILLIMETRES} mm wide; width ÷ depth = ${round(BEAM_WIDTH_MILLIMETRES / beamDepth, 2)} (IS 13920 asks at least 0.3).`;

  /* loads */
  const slabDead = (slabOverall / 1000) * UNIT_WEIGHT_CONCRETE;
  const externalWallLine = (BEAM_WIDTH_MILLIMETRES / 1000 * UNIT_WEIGHT_BRICKWORK + 2 * 0.015 * UNIT_WEIGHT_PLASTER) * (building.floorHeightMetres - beamDepth / 1000);
  const internalWallLine = (0.115 * UNIT_WEIGHT_BRICKWORK + 2 * 0.012 * UNIT_WEIGHT_PLASTER) * (building.floorHeightMetres - beamDepth / 1000);
  const perimeter = 2 * (footprint.widthMetres + footprint.depthMetres);
  const habitableFloor = floors.find((floor) => floor.rooms.some((room) => room.kind !== "parking" && room.kind !== "stair"));
  let internalWallLength = 0;
  if (habitableFloor) {
    const roomPerimeter = habitableFloor.rooms.reduce((sum, room) => sum + 2 * (room.rectangle.widthMetres + room.rectangle.depthMetres), 0);
    internalWallLength = Math.max(0, (roomPerimeter - perimeter) / 2);
  }
  const floorArea = footprint.widthMetres * footprint.depthMetres;
  const wallsPerSquareMetre = (perimeter * externalWallLine + internalWallLength * internalWallLine) / floorArea;
  const floorCharacteristic = slabDead + FLOOR_FINISH_LOAD + wallsPerSquareMetre + RESIDENTIAL_LIVE_LOAD;
  const floorFactored = 1.5 * floorCharacteristic;
  const loadsCalculation = `Slab ${round(slabDead, 2)} (${slabOverall} mm × 25) + finishes ${FLOOR_FINISH_LOAD} + walls ${round(wallsPerSquareMetre, 2)} (${round(perimeter, 1)} m × ${round(externalWallLine, 1)} + ${round(internalWallLength, 1)} m × ${round(internalWallLine, 1)} kN/m ÷ ${round(floorArea, 1)} m²) + live ${RESIDENTIAL_LIVE_LOAD} (IS 875 Part 2) = ${round(floorCharacteristic, 2)} kN/m²; × 1.5 = ${round(floorFactored, 2)} kN/m² factored`;

  /* interior column on the heaviest tributary area (live load not reduced: conservative) */
  const tributary = spacingWidth * spacingDepth;
  const beamSelfWeight = (BEAM_WIDTH_MILLIMETRES / 1000) * ((beamDepth - slabOverall) / 1000) * UNIT_WEIGHT_CONCRETE * (spacingWidth + spacingDepth);
  const terraceCharacteristic = slabDead + TERRACE_FINISH_LOAD + TERRACE_LIVE_LOAD;
  const floorsCarrying = storeys - 1;
  const columnSelfWeight = 0.3 * 0.3 * building.floorHeightMetres * UNIT_WEIGHT_CONCRETE;
  const characteristicLoad = floorsCarrying * (floorCharacteristic * tributary + beamSelfWeight + columnSelfWeight) + (terraceCharacteristic * tributary + beamSelfWeight);
  // The walls are counted at every floor including the one at ground, so this keeps the lowest column on the safe side.
  const factoredLoad = 1.5 * (characteristicLoad + columnSelfWeight);
  const percentageSteel = 1;
  const pu = factoredLoad * 1000; // N
  const grossAreaRequired = pu / (0.4 * fck * (1 - percentageSteel / 100) + 0.67 * fy * (percentageSteel / 100));
  const minimumColumnDepth = structure.seismicZone === "II" ? 230 : 300;
  const depthRequired = Math.max(minimumColumnDepth, roundUp(grossAreaRequired / BEAM_WIDTH_MILLIMETRES, 25));
  const useSquare = depthRequired / BEAM_WIDTH_MILLIMETRES > 3;
  const squareSide = Math.max(minimumColumnDepth, roundUp(Math.sqrt(grossAreaRequired), 25));
  const columnWidth = useSquare ? squareSide : BEAM_WIDTH_MILLIMETRES;
  const columnDepth = useSquare ? squareSide : depthRequired;
  const grossAreaProvided = columnWidth * columnDepth;
  const steelRequired = (percentageSteel / 100) * grossAreaProvided;
  // const bars = BAR_OPTIONS.find((option) => option.count * barArea(option.diameter) >= steelRequired) ?? BAR_OPTIONS[BAR_OPTIONS.length - 1];
  // const barsProvided = bars.count * barArea(bars.diameter);
  // const barsText = `${bars.count}-${bars.diameter} mm (${round((barsProvided / grossAreaProvided) * 100, 2)}%)`;

  const bars = BAR_OPTIONS.find((option) => option.count * barArea(option.diameter) >= steelRequired) ?? BAR_OPTIONS[BAR_OPTIONS.length - 1];
if (!bars) throw new Error("BAR_OPTIONS is empty — no bar size available to select");
const barsProvided = bars.count * barArea(bars.diameter);
const barsText = `${bars.count}-${bars.diameter} mm (${round((barsProvided / grossAreaProvided) * 100, 2)}%)`;

  const columnCalculation = `Tributary ${round(tributary, 1)} m²; ${storeys} levels; characteristic load ${round(characteristicLoad, 0)} kN; Pu = 1.5 × ${round(characteristicLoad + columnSelfWeight, 0)} = ${round(factoredLoad, 0)} kN. IS 456 cl. 39.3: Pu = 0.4·fck·Ac + 0.67·fy·Asc with ${percentageSteel}% steel → Ag ≥ ${round(grossAreaRequired, 0)} mm² → ${columnWidth} × ${columnDepth} mm. Effective length ratio ${round((0.8 * (building.floorHeightMetres - beamDepth / 1000) * 1000) / columnWidth, 1)} (short column if ≤ 12).`;

  /* isolated footing */
  const serviceLoad = factoredLoad / 1.5;
  const footingArea = (1.1 * serviceLoad) / structure.soilBearingCapacityKnPerSquareMetre;
  const footingSide = Math.max(1000, roundUp(Math.sqrt(footingArea) * 1000, 50));
  const cantilever = (footingSide - columnDepth) / 2;
  const footingDepth = Math.max(300, roundUp(cantilever * 0.65, 25));
  const footingCalculation = `Service load ≈ ${round(serviceLoad, 0)} kN + 10% self weight; ÷ safe bearing capacity ${structure.soilBearingCapacityKnPerSquareMetre} kN/m² → area ${round(footingArea, 2)} m² → ${footingSide} mm square. Depth ${footingDepth} mm is a thumb value (0.65 × cantilever ${round(cantilever, 0)} mm): the engineer checks bending, shear and punching.`;

  /* earthquake: IS 1893 (Part 1):2016 */
  const zoneFactor = ZONE_FACTOR[structure.seismicZone];
  const importance = 1;
  const reduction = structure.seismicZone === "II" ? 3 : 5;
  const baseDimension = Math.min(footprint.widthMetres, footprint.depthMetres);
  const period = (0.09 * buildingHeightMetres) / Math.sqrt(baseDimension);
  const sa = spectralAcceleration(period, structure.soilType);
  const calculatedCoefficient = (zoneFactor / 2) * (importance / reduction) * sa;
  // IS 1893 (Part 1) cl. 6.4.2: Ah is never taken below Z/2 whatever I/R is [Likely].
  const horizontalCoefficient = Math.max(calculatedCoefficient, zoneFactor / 2);
  const seismicLevels: { level: string; weight: number; height: number }[] = [];
  for (let storey = 1; storey <= storeys; storey += 1) {
    const isRoof = storey === storeys;
    const characteristic = isRoof ? terraceCharacteristic - TERRACE_LIVE_LOAD : floorCharacteristic - RESIDENTIAL_LIVE_LOAD + 0.25 * RESIDENTIAL_LIVE_LOAD;
    const weight = characteristic * floorArea + (floorArea / (spacingWidth * spacingDepth)) * beamSelfWeight;
    seismicLevels.push({ level: isRoof ? "Terrace" : `Floor ${storey}`, weight, height: storey * building.floorHeightMetres });
  }
  const totalWeight = seismicLevels.reduce((sum, level) => sum + level.weight, 0);
  const baseShear = horizontalCoefficient * totalWeight;
  const denominator = seismicLevels.reduce((sum, level) => sum + level.weight * level.height ** 2, 0);
  const storeyForces = seismicLevels.map((level) => ({ level: level.level, weightKilonewtons: round(level.weight, 0), heightMetres: round(level.height, 2), forceKilonewtons: round((baseShear * level.weight * level.height ** 2) / denominator, 1) }));
  const seismicCalculation = `Z = ${zoneFactor}, I = ${importance}, R = ${reduction} (${reduction === 5 ? "ductile frame, IS 13920" : "ordinary frame"}). T = 0.09 h/√d = 0.09 × ${round(buildingHeightMetres, 2)} ÷ √${round(baseDimension, 2)} = ${round(period, 3)} s; Sa/g = ${round(sa, 2)} (${structure.soilType} soil). Ah = (Z/2)(I/R)(Sa/g) = ${round(calculatedCoefficient, 4)}${horizontalCoefficient > calculatedCoefficient ? `, raised to the minimum Z/2 = ${round(horizontalCoefficient, 4)}` : ""}. W = ${round(totalWeight, 0)} kN (dead + 25% of live, none on roof). VB = Ah × W = ${round(baseShear, 1)} kN, spread as Qi = VB·Wi·hi² ÷ Σ(Wj·hj²).`;

  /* wind: IS 875 (Part 3) */
  const k2 = buildingHeightMetres <= 10 ? 1.0 : buildingHeightMetres <= 15 ? 1.05 : 1.09;
  const designSpeed = structure.basicWindSpeedMetresPerSecond * k2;
  const windPressure = (0.6 * designSpeed ** 2) / 1000;
  const windCalculation = `Vz = Vb·k1·k2·k3·k4 = ${structure.basicWindSpeedMetresPerSecond} × 1.0 × ${k2} × 1.0 × 1.0 = ${round(designSpeed, 1)} m/s; pz = 0.6·Vz² = ${round(windPressure * 1000, 0)} N/m² = ${round(windPressure, 2)} kN/m². k2 (terrain category 2) is read from IS 875 Part 3 and needs checking.`;

  const remarks: string[] = [
    "PRELIMINARY ONLY: sizes to start from, to test cost and to brief the structural engineer. The engineer's analysis (ETABS, STAAD or equivalent) and signed drawings decide.",
    `Concrete ${grade} with ${structure.steelGrade}; nominal cover ${cover} mm for beams and slabs, ${columnCover} mm for columns (IS 456 Table 16, cl. 26.4.2.1).`,
    "Footing sizes assume the soil bearing value you entered. It must come from a soil investigation report, not a guess.",
  ];
  if (building.groundFloorUse === "stilt") remarks.push("The stilt floor is an open storey with no infill walls: a 'soft storey' under IS 1893. The engineer must design its columns for the extra demand; the figures above do not include that.");
  if (beamSpan > 5) remarks.push("Beam span above 5 m: IS 13920 asks for a column face of at least 300 mm.");
  if (structure.seismicZone !== "II") remarks.push("Column least dimension set to 300 mm in zones III to V, a common practice minimum for ductile frames.");
  if (storeys >= 4) remarks.push("Four storeys and above: use design-mix concrete from a tested plant or lab-verified site mix.");
  if (structure.seismicZone === "II") remarks.push("In low seismic zones wind can govern tall, light frames: the engineer checks both.");

  return {
    preliminaryNotice: "Preliminary sizing for engineer review. Not a structural design.",
    concreteGrade: grade,
    steelGrade: structure.steelGrade,
    coverMillimetres: { slabAndBeam: cover, column: columnCover },
    grid: { columnsAlongWidth: bayCountWidth + 1, columnsAlongDepth: bayCountDepth + 1, spacingWidthMetres: round(spacingWidth, 3), spacingDepthMetres: round(spacingDepth, 3), columnCount: positions.length, positions },
    slab: { shortSpanMetres: round(shortSpan, 3), longSpanMetres: round(longSpan, 3), isTwoWay, basicSpanToDepth: basicRatio, modificationFactor: SLAB_MODIFICATION_FACTOR, effectiveDepthMillimetres: round(effectiveDepth, 0), overallDepthMillimetres: slabOverall, calculation: slabCalculation },
    beam: { spanMetres: round(beamSpan, 3), widthMillimetres: BEAM_WIDTH_MILLIMETRES, overallDepthMillimetres: beamDepth, calculation: beamCalculation },
    column: { factoredLoadKilonewtons: round(factoredLoad, 0), sideMillimetres: squareSide, widthMillimetres: columnWidth, depthMillimetres: columnDepth, steelPercentage: round((barsProvided / grossAreaProvided) * 100, 2), barsText, calculation: columnCalculation },
    footing: { serviceLoadKilonewtons: round(serviceLoad, 0), sideMillimetres: footingSide, depthMillimetres: footingDepth, calculation: footingCalculation },
    loads: { slabDeadKnPerSquareMetre: round(slabDead, 2), finishesKnPerSquareMetre: FLOOR_FINISH_LOAD, liveKnPerSquareMetre: RESIDENTIAL_LIVE_LOAD, wallLineLoadKnPerMetre: round(externalWallLine, 2), floorFactoredKnPerSquareMetre: round(floorFactored, 2), calculation: loadsCalculation },
    seismic: { zoneFactor, fundamentalPeriodSeconds: round(period, 3), spectralAcceleration: round(sa, 3), horizontalCoefficient: round(horizontalCoefficient, 4), seismicWeightKilonewtons: round(totalWeight, 0), baseShearKilonewtons: round(baseShear, 1), storeyForces, calculation: seismicCalculation },
    wind: { designSpeedMetresPerSecond: round(designSpeed, 1), pressureKnPerSquareMetre: round(windPressure, 3), calculation: windCalculation },
    steelKilogramsPerSquareFoot: 0,
    remarks,
  };
};
