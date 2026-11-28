/**
 * Quantities from the model, rated from CivilMind Pro's material rates (falling back to clearly labelled sample rates), the
 * materials to source nearby, and the local-versus-own-crew comparison. Rates are composite supply-and-fix rates per
 * unit, in rupees. Replace the samples with CivilMind's rates, or the state schedule of rates [Verify], before quoting.
 */
import type { ConcreteGrade } from "./construction.constants.js";
import { round } from "./construction.rules.js";
import { squareFeet } from "./construction.geometry.js";
import type { ConstructionInput, CrewComparison, FloorPlan, Level, MaterialRequirement, PriceInputs, QuantitiesAndCost, QuantityLine, FacadeReport, Rectangle, StairDesign, StructurePreDesign } from "./construction.types.js";

import { FACADE_SAMPLE_RATES } from "./construction.facadeCatalogue.js";

export interface SampleRate { rate: number; unit: string; label: string }

/** Made-up but plausible Tamil Nadu 2026 figures [Guessing]. CivilMind's rates replace them key by key. */
export const SAMPLE_CIVIL_RATES: Record<string, SampleRate> = {
  "civil.excavation": { rate: 450, unit: "m³", label: "Excavation in ordinary soil" },
  "civil.pcc": { rate: 6200, unit: "m³", label: "PCC 1:4:8" },
  "civil.concrete.M20": { rate: 6400, unit: "m³", label: "RCC M20, supplied and placed" },
  "civil.concrete.M25": { rate: 6900, unit: "m³", label: "RCC M25, supplied and placed" },
  "civil.concrete.M30": { rate: 7500, unit: "m³", label: "RCC M30, supplied and placed" },
  "civil.concrete.M35": { rate: 8100, unit: "m³", label: "RCC M35, supplied and placed" },
  "civil.concrete.M40": { rate: 8700, unit: "m³", label: "RCC M40, supplied and placed" },
  "civil.steel": { rate: 78, unit: "kg", label: "Reinforcement Fe500D, supplied, cut, bent and fixed" },
  "civil.shuttering": { rate: 420, unit: "m²", label: "Centering and shuttering" },
  "civil.brickwork": { rate: 7200, unit: "m³", label: "Brickwork in cement mortar 1:6" },
  "civil.plaster.internal": { rate: 260, unit: "m²", label: "Internal plaster 12 mm" },
  "civil.plaster.external": { rate: 340, unit: "m²", label: "External plaster 20 mm" },
  "civil.flooring.vitrified": { rate: 1650, unit: "m²", label: "Vitrified tile flooring with skirting" },
  "civil.flooring.stilt": { rate: 900, unit: "m²", label: "Parking floor, concrete paver" },
  "civil.flooring.stair": { rate: 2600, unit: "m²", label: "Stair treads and risers, granite" },
  "civil.paint.internal": { rate: 85, unit: "m²", label: "Internal putty, primer and emulsion" },
  "civil.paint.external": { rate: 120, unit: "m²", label: "External primer and weather coat" },
  "civil.door.main": { rate: 38000, unit: "nos", label: "Main door, teak with frame" },
  "civil.door.internal": { rate: 14500, unit: "nos", label: "Internal flush door with frame" },
  "civil.door.bath": { rate: 8000, unit: "nos", label: "Bathroom door, FRP with frame" },
  "civil.window": { rate: 7000, unit: "m²", label: "Window, aluminium or uPVC with glass and grill" },
  "civil.ventilator": { rate: 3000, unit: "nos", label: "Bathroom ventilator" },
  "civil.waterproofing": { rate: 650, unit: "m²", label: "Terrace waterproofing with screed" },
  "civil.railing": { rate: 3200, unit: "m", label: "Stair railing, MS or SS" },
  "civil.plumbing": { rate: 1350, unit: "m²", label: "Plumbing and sanitary, per built-up area" },
  "civil.electrical": { rate: 1300, unit: "m²", label: "Electrical, per built-up area" },
  "civil.septic": { rate: 90000, unit: "nos", label: "Septic tank and sump" },
  ...FACADE_SAMPLE_RATES,
  "civil.labour.mason": { rate: 900, unit: "day", label: "Mason, day rate" },
  "civil.labour.helper": { rate: 650, unit: "day", label: "Helper, day rate" },
  "civil.labour.ownCrew": { rate: 0, unit: "day", label: "Own crew, day rate (0 = same as local)" },
};

/** Concrete per cubic metre (bags of 50 kg) for planning only; the approved mix design decides [Guessing]. */
const CEMENT_BAGS_PER_CUBIC_METRE: Record<ConcreteGrade, number> = { M20: 7.0, M25: 7.6, M30: 8.4, M35: 9.0, M40: 9.6 };
const STEEL_KILOGRAMS_PER_CUBIC_METRE = { footing: 70, column: 200, beam: 160, slab: 85, stair: 100 };
const FOUNDATION_DEPTH_METRES = 1.5;
const BRICKS_PER_CUBIC_METRE = 500;
const CONTINGENCY_PERCENTAGE = 5;
const WORKING_DAYS_PER_MONTH = 26;

interface QuantityInputs {
  input: ConstructionInput;
  footprint: Rectangle;
  floors: FloorPlan[];
  levels: Level[];
  structure: StructurePreDesign;
  stair: StairDesign;
  prices: PriceInputs | null;
  builtUpAreaSquareMetres: number;
  facade: FacadeReport;
}

const WINDOW_AREA = (width: number, height: number): number => width * height;

export const takeOffAndCost = (inputs: QuantityInputs): QuantitiesAndCost => {
  const { input, footprint, floors, structure, stair, prices } = inputs;
  const { building } = input;
  const storeys = building.upperFloors + 1;
  const rateOf = (rateKey: string): { rate: number; source: "civilmind" | "sample" } => {
    const fromCivilMind = prices?.rates[rateKey];
    if (fromCivilMind !== undefined && Number.isFinite(fromCivilMind) && fromCivilMind > 0) return { rate: fromCivilMind, source: "civilmind" };
    return { rate: SAMPLE_CIVIL_RATES[rateKey]?.rate ?? 0, source: "sample" };
  };
  const lines: QuantityLine[] = [];
  const addLine = (group: QuantityLine["group"], item: string, quantity: number, rateKey: string, labourShare: number, basis: string): void => {
    if (!(quantity > 0)) return;
    const { rate, source } = rateOf(rateKey);
    const unit = SAMPLE_CIVIL_RATES[rateKey]?.unit ?? "nos";
    lines.push({ lineId: `q${lines.length + 1}`, group, item, quantity: round(quantity, 2), unit, rateKey, rate, rateSource: source, amount: Math.round(quantity * rate), labourShare, basis });
  };

  const footprintArea = footprint.widthMetres * footprint.depthMetres;
  const columnCount = structure.grid.columnCount;
  const columnWidth = structure.column.widthMillimetres / 1000;
  const columnDepth = structure.column.depthMillimetres / 1000;
  const beamWidth = structure.beam.widthMillimetres / 1000;
  const beamDepth = structure.beam.overallDepthMillimetres / 1000;
  const slabDepth = structure.slab.overallDepthMillimetres / 1000;
  const footingSide = structure.footing.sideMillimetres / 1000;
  const footingDepth = structure.footing.depthMillimetres / 1000;
  const bayCountWidth = structure.grid.columnsAlongWidth - 1;
  const bayCountDepth = structure.grid.columnsAlongDepth - 1;

  /* volumes */
  const excavation = columnCount * (footingSide + 0.6) ** 2 * FOUNDATION_DEPTH_METRES;
  const pcc = columnCount * (footingSide + 0.2) ** 2 * 0.1;
  const footingVolume = columnCount * footingSide ** 2 * footingDepth;
  const columnLength = FOUNDATION_DEPTH_METRES - footingDepth - 0.1 + building.plinthHeightMetres + storeys * building.floorHeightMetres;
  const columnVolume = columnCount * columnWidth * columnDepth * columnLength;
  const beamLinesPerLevel = (bayCountDepth + 1) * footprint.widthMetres + (bayCountWidth + 1) * footprint.depthMetres;
  const beamLevels = storeys + 1; // plinth beams plus one level under every slab
  const beamVolume = beamLevels * beamLinesPerLevel * beamWidth * Math.max(0.05, beamDepth - slabDepth);
  const slabVolume = storeys * footprintArea * slabDepth;
  const stairFlights = 2 * storeys;
  const stairVolume = storeys * (2 * stair.flightRunMetres * 1.15 * stair.widthMetres * 0.15 + 0.5 * (stair.riserMillimetres / 1000) * (stair.treadMillimetres / 1000) * stair.widthMetres * stair.risersPerFloor);
  const concreteVolume = footingVolume + columnVolume + beamVolume + slabVolume + stairVolume;
  const grade = structure.concreteGrade;

  const steelKilograms = footingVolume * STEEL_KILOGRAMS_PER_CUBIC_METRE.footing + columnVolume * STEEL_KILOGRAMS_PER_CUBIC_METRE.column + beamVolume * STEEL_KILOGRAMS_PER_CUBIC_METRE.beam + slabVolume * STEEL_KILOGRAMS_PER_CUBIC_METRE.slab + stairVolume * STEEL_KILOGRAMS_PER_CUBIC_METRE.stair;
  const shuttering = 4 * footingSide * footingDepth * columnCount
    + columnCount * 2 * (columnWidth + columnDepth) * columnLength
    + beamLevels * beamLinesPerLevel * (2 * Math.max(0.05, beamDepth - slabDepth) + beamWidth)
    + storeys * footprintArea
    + storeys * stair.wellWidthMetres * stair.wellLengthMetres * 1.1;

  /* masonry */
  const habitableFloors = floors.filter((floor) => floor.rooms.some((room) => room.kind !== "parking" && room.kind !== "stair" && room.kind !== "lobby"));
  const perimeter = 2 * (footprint.widthMetres + footprint.depthMetres);
  const clearWallHeight = building.floorHeightMetres - beamDepth;
  const externalWallArea = habitableFloors.length * perimeter * clearWallHeight;
  let internalWallLength = 0;
  for (const floor of habitableFloors) {
    const roomPerimeter = floor.rooms.filter((room) => room.kind !== "parking").reduce((sum, room) => sum + 2 * (room.rectangle.widthMetres + room.rectangle.depthMetres), 0);
    internalWallLength += Math.max(0, (roomPerimeter - perimeter) / 2);
  }
  const internalWallArea = internalWallLength * clearWallHeight;
  const windows = floors.flatMap((floor) => floor.windows);
  const doors = floors.flatMap((floor) => floor.doors);
  const ventilators = windows.filter((window) => window.heightMetres < 0.5);
  const regularWindows = windows.filter((window) => window.heightMetres >= 0.5);
  const windowArea = regularWindows.reduce((sum, window) => sum + WINDOW_AREA(window.widthMetres, window.heightMetres), 0);
  const ventilatorArea = ventilators.reduce((sum, window) => sum + WINDOW_AREA(window.widthMetres, window.heightMetres), 0);
  const externalNet = Math.max(0, externalWallArea - windowArea - ventilatorArea - doors.filter((door) => door.side === "front").reduce((sum, door) => sum + door.widthMetres * door.heightMetres, 0));
  const internalNet = Math.max(0, internalWallArea - doors.filter((door) => door.side === "inside").reduce((sum, door) => sum + door.widthMetres * door.heightMetres, 0));
  const parapetArea = perimeter * building.parapetHeightMetres;
  const brickworkVolume = externalNet * 0.23 + internalNet * 0.115 + parapetArea * 0.115;

  const ceilingArea = habitableFloors.length * footprintArea;
  const internalPlaster = externalNet + internalNet * 2 + ceilingArea;
  const externalPlaster = externalNet + parapetArea * 2;
  const netFloorArea = habitableFloors.reduce((sum, floor) => sum + floor.rooms.filter((room) => room.kind !== "stair" && room.kind !== "parking").reduce((inner, room) => inner + room.areaSquareMetres, 0), 0);
  const parkingArea = floors.filter((floor) => floor.rooms.some((room) => room.kind === "parking")).reduce((sum, floor) => sum + floor.rooms.filter((room) => room.kind === "parking").reduce((inner, room) => inner + room.areaSquareMetres, 0), 0);
  const stairFinish = storeys * stair.risersPerFloor * ((stair.riserMillimetres + stair.treadMillimetres) / 1000) * stair.widthMetres;

  addLine("Earthwork and foundation", "Excavation for footings", excavation, "civil.excavation", 0.9, `${columnCount} pits of (${round(footingSide, 2)} + 0.6)² m × ${FOUNDATION_DEPTH_METRES} m deep`);
  addLine("Earthwork and foundation", "PCC bed under footings", pcc, "civil.pcc", 0.3, `${columnCount} × (${round(footingSide, 2)} + 0.2)² × 0.1 m`);
  addLine("Frame (RCC)", `Footings, ${grade}`, footingVolume, `civil.concrete.${grade}`, 0.2, `${columnCount} × ${round(footingSide, 2)}² × ${round(footingDepth, 2)} m`);
  addLine("Frame (RCC)", `Columns, ${grade}`, columnVolume, `civil.concrete.${grade}`, 0.2, `${columnCount} × ${round(columnWidth, 2)} × ${round(columnDepth, 2)} × ${round(columnLength, 2)} m (same size to the top; the engineer may reduce upward)`);
  addLine("Frame (RCC)", `Beams, ${grade}`, beamVolume, `civil.concrete.${grade}`, 0.2, `${beamLevels} levels × ${round(beamLinesPerLevel, 1)} m × ${round(beamWidth, 2)} × ${round(Math.max(0.05, beamDepth - slabDepth), 2)} m below the slab`);
  addLine("Frame (RCC)", `Slabs, ${grade}`, slabVolume, `civil.concrete.${grade}`, 0.2, `${storeys} slabs × ${round(footprintArea, 1)} m² × ${round(slabDepth, 3)} m`);
  addLine("Frame (RCC)", `Staircase, ${grade}`, stairVolume, `civil.concrete.${grade}`, 0.25, `${stairFlights} flights: waist slab 150 mm plus steps`);
  addLine("Frame (RCC)", "Reinforcement steel", steelKilograms, "civil.steel", 0.12, `kg per m³: footing ${STEEL_KILOGRAMS_PER_CUBIC_METRE.footing}, column ${STEEL_KILOGRAMS_PER_CUBIC_METRE.column}, beam ${STEEL_KILOGRAMS_PER_CUBIC_METRE.beam}, slab ${STEEL_KILOGRAMS_PER_CUBIC_METRE.slab}, stair ${STEEL_KILOGRAMS_PER_CUBIC_METRE.stair} (bar-bending schedule replaces this)`);
  addLine("Frame (RCC)", "Centering and shuttering", shuttering, "civil.shuttering", 0.6, "footing sides, column and beam faces, slab soffit, stair soffit");
  addLine("Masonry and plaster", "Brickwork, walls and parapet", brickworkVolume, "civil.brickwork", 0.35, `external ${round(externalNet, 1)} m² × 0.23 + internal ${round(internalNet, 1)} m² × 0.115 + parapet ${round(parapetArea, 1)} m² × 0.115`);
  addLine("Masonry and plaster", "Internal plaster and ceiling", internalPlaster, "civil.plaster.internal", 0.6, `walls ${round(externalNet + internalNet * 2, 1)} m² + ceilings ${round(ceilingArea, 1)} m²`);
  addLine("Masonry and plaster", "External plaster", externalPlaster, "civil.plaster.external", 0.6, `outer face ${round(externalNet, 1)} m² + parapet both faces ${round(parapetArea * 2, 1)} m²`);
  addLine("Finishes", "Floor tiles", netFloorArea * 1.06, "civil.flooring.vitrified", 0.3, `net room area ${round(netFloorArea, 1)} m² + 6% wastage`);
  addLine("Finishes", "Parking floor", parkingArea, "civil.flooring.stilt", 0.3, "stilt parking area");
  addLine("Finishes", "Stair finish", stairFinish, "civil.flooring.stair", 0.3, `${storeys * stair.risersPerFloor} steps × (riser + tread) × width`);
  addLine("Finishes", "Internal painting", internalPlaster, "civil.paint.internal", 0.6, "same area as internal plaster");
  addLine("Finishes", "External painting", externalPlaster, "civil.paint.external", 0.6, "same area as external plaster");
  addLine("Finishes", "Terrace waterproofing", footprintArea, "civil.waterproofing", 0.35, "terrace slab area");
  addLine("Openings", "Main door", doors.filter((door) => door.side === "front").length, "civil.door.main", 0.1, "front doors");
  const bathDoors = doors.filter((door) => door.side === "inside" && door.widthMetres < 0.8).length;
  addLine("Openings", "Internal doors", doors.filter((door) => door.side === "inside").length - bathDoors, "civil.door.internal", 0.1, "room doors");
  addLine("Openings", "Bathroom doors", bathDoors, "civil.door.bath", 0.1, "bath and toilet doors");
  addLine("Openings", "Windows", windowArea, "civil.window", 0.1, `${regularWindows.length} windows`);
  addLine("Openings", "Ventilators", ventilators.length, "civil.ventilator", 0.1, "bath and toilet ventilators");
  addLine("Services and external", "Stair railing", storeys * (2 * stair.flightRunMetres * 1.15 + stair.landingMetres), "civil.railing", 0.25, "flights plus landing, each floor");
  addLine("Services and external", "Plumbing and sanitary", inputs.builtUpAreaSquareMetres, "civil.plumbing", 0.3, "built-up area (stilt excluded)");
  addLine("Services and external", "Electrical", inputs.builtUpAreaSquareMetres, "civil.electrical", 0.3, "built-up area (stilt excluded)");
  addLine("Services and external", "Septic tank and sump", 1, "civil.septic", 0.3, "one set; size by the number of users");
  for (const placed of inputs.facade.placements) {
    const detail = `${placed.widthMetres} m wide${placed.heightMetres ? ` × ${placed.heightMetres} m high` : ""}, ${placed.finishLabel}, ${placed.side} facade`;
    addLine(placed.anchor === "ground" ? "Services and external" : "Finishes", `Facade: ${placed.label}`, placed.quantity, placed.rateKey, 0.3, detail);
  }

  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const contingency = Math.round((subtotal * CONTINGENCY_PERCENTAGE) / 100);
  const total = subtotal + contingency;
  const builtUpSquareFeet = squareFeet(inputs.builtUpAreaSquareMetres);

  /* materials to source nearby */
  const cementPerCubicMetre = CEMENT_BAGS_PER_CUBIC_METRE[grade];
  const mortarVolume = brickworkVolume * 0.28 + (internalPlaster * 0.012 + externalPlaster * 0.02) * 1.3;
  const cementBags = concreteVolume * cementPerCubicMetre + pcc * 3.4 + mortarVolume * 7;
  const sand = concreteVolume * 0.45 + pcc * 0.44 + mortarVolume * 1.05;
  const aggregate = concreteVolume * 0.88 + pcc * 0.9;
  const bricks = brickworkVolume * BRICKS_PER_CUBIC_METRE;
  const materials: MaterialRequirement[] = [
    { materialKey: "cement", name: "Cement (50 kg bags)", quantity: Math.ceil(cementBags), unit: "bags", basis: `concrete ${round(concreteVolume, 1)} m³ × ${cementPerCubicMetre} bags (${grade}, planning figure) + PCC + mortar ${round(mortarVolume, 1)} m³` },
    { materialKey: "steel", name: "Reinforcement steel", quantity: Math.ceil(steelKilograms), unit: "kg", basis: `${round(steelKilograms / 1000, 2)} tonnes, ${structure.steelGrade}` },
    { materialKey: "sand", name: "River or M-sand", quantity: round(sand, 1), unit: "m³", basis: "concrete 0.45 per m³, mortar 1.05 per m³" },
    { materialKey: "aggregate", name: "20 mm coarse aggregate", quantity: round(aggregate, 1), unit: "m³", basis: "0.88 per m³ of concrete" },
    { materialKey: "bricks", name: "Bricks or blocks", quantity: Math.ceil(bricks), unit: "nos", basis: `${round(brickworkVolume, 1)} m³ × ${BRICKS_PER_CUBIC_METRE} per m³` },
  ];

  /* labour and the local versus own crew question */
  const labourCost = lines.reduce((sum, line) => sum + line.amount * line.labourShare, 0);
  const masonWage = rateOf("civil.labour.mason").rate;
  const helperWage = rateOf("civil.labour.helper").rate;
  const averageWage = (masonWage + helperWage) / 2;
  const manDays = labourCost / averageWage;
  const months = Math.max(3, Math.ceil(storeys * 1.5 + 2));
  const crewSize = Math.max(4, Math.ceil(manDays / (months * WORKING_DAYS_PER_MONTH)));
  const ownRate = rateOf("civil.labour.ownCrew").rate;
  const ownWage = ownRate > 0 ? ownRate : averageWage;
  const labour = prices?.labour ?? { travelAllowancePerWorkerPerDay: 250, stayAllowancePerWorkerPerDay: 600, stayBeyondKilometres: 120, distanceKilometres: 0 };
  const extraPerManDay = labour.distanceKilometres > labour.stayBeyondKilometres ? labour.stayAllowancePerWorkerPerDay : labour.distanceKilometres > 60 ? labour.travelAllowancePerWorkerPerDay : 0;
  const localCrewCost = manDays * averageWage;
  const ownCrewCost = manDays * (ownWage + extraPerManDay);
  const crew: CrewComparison = {
    manDays: Math.round(manDays), labourCost: Math.round(labourCost), averageWagePerDay: Math.round(averageWage),
    localCrewCost: Math.round(localCrewCost), ownCrewCost: Math.round(ownCrewCost), ownCrewExtraPerManDay: extraPerManDay,
    difference: Math.round(ownCrewCost - localCrewCost), recommendation: ownCrewCost < localCrewCost ? "own" : "local",
    calculation: `Labour ₹${Math.round(labourCost).toLocaleString("en-IN")} ÷ average wage ₹${Math.round(averageWage)} (mason ₹${masonWage}, helper ₹${helperWage}) = ${Math.round(manDays)} man-days. Local crew: ${Math.round(manDays)} × ₹${Math.round(averageWage)} = ₹${Math.round(localCrewCost).toLocaleString("en-IN")}. Own crew: ${Math.round(manDays)} × (₹${Math.round(ownWage)} wage + ₹${extraPerManDay} ${extraPerManDay === labour.stayAllowancePerWorkerPerDay && extraPerManDay > 0 ? "stay" : extraPerManDay > 0 ? "travel" : "travel and stay (site is near the supply point)"}) = ₹${Math.round(ownCrewCost).toLocaleString("en-IN")}. ${ownRate > 0 ? "Own crew wage entered." : "Own crew assumed to earn the same wage; enter civil.labour.ownCrew to change this."}`,
    durationMonths: months, crewSize,
  };

  const civilMindRates = lines.filter((line) => line.rateSource === "civilmind").length;
  return {
    lines, subtotal, contingencyPercentage: CONTINGENCY_PERCENTAGE, contingency, total,
    builtUpAreaSquareFeet: round(builtUpSquareFeet, 0), costPerSquareFoot: builtUpSquareFeet > 0 ? Math.round(total / builtUpSquareFeet) : 0,
    materials, crew,
    rateNotice: civilMindRates === 0
      ? "Every rate is a SAMPLE figure for planning only. CivilMind's material rates are not connected for these items; do not quote a client from this."
      : `${civilMindRates} of ${lines.length} rates come from CivilMind${prices?.sourceName ? ` (${prices.sourceName})` : ""}; the rest are labelled sample figures.`,
  };
};

