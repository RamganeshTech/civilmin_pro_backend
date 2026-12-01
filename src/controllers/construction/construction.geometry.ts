/**
 * Plot, buildable area, floor levels, a concept room layout and the staircase. Layout is a banded plan on a clean
 * rectangle: good enough to test areas, light, stairs and structure against the rules, NOT a working drawing.
 */
import type { BuildingInput, DoorOpening, Envelope, FloorPlan, Level, PlotInput, Rectangle, RoomKind, RoomPlan, StairDesign, WindowOpening } from "./construction.types.js";
import type { RequiredOpenSpaces } from "./construction.rules.js";
import { round } from "./construction.rules.js";

export class DesignError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesignError";
  }
}

const SQUARE_FEET_PER_SQUARE_METRE = 10.763910416709722;
export const squareFeet = (squareMetres: number): number => squareMetres * SQUARE_FEET_PER_SQUARE_METRE;

export const floorsLabel = (building: Pick<BuildingInput, "groundFloorUse" | "upperFloors">): string => `${building.groundFloorUse === "stilt" ? "Stilt" : "G"} + ${building.upperFloors}`;
const FLOOR_NAMES = ["Ground floor", "First floor", "Second floor", "Third floor", "Fourth floor", "Fifth floor"];

/** Height used by the rules: ground level to the top of the terrace slab (parapet and stair headroom excluded). */
export const buildingHeightMetres = (building: Pick<BuildingInput, "plinthHeightMetres" | "floorHeightMetres" | "upperFloors">): number =>
  round(building.plinthHeightMetres + (building.upperFloors + 1) * building.floorHeightMetres, 3);

// export const buildLevels = (building: BuildingInput): Level[] => {
//   const levels: Level[] = [{ name: "Ground level", elevationMetres: 0, kind: "plinth" }];
//   for (let index = 0; index <= building.upperFloors; index += 1) {
//     const name = index === 0 && building.groundFloorUse === "stilt" ? "Stilt floor" : FLOOR_NAMES[index];
//     levels.push({ name, elevationMetres: round(building.plinthHeightMetres + index * building.floorHeightMetres, 3), kind: index === 0 && building.groundFloorUse === "stilt" ? "stilt" : "floor" });
export const buildLevels = (building: BuildingInput): Level[] => {
  const levels: Level[] = [{ name: "Ground level", elevationMetres: 0, kind: "plinth" }];
  for (let index = 0; index <= building.upperFloors; index += 1) {
    const name = index === 0 && building.groundFloorUse === "stilt" ? "Stilt floor" : (FLOOR_NAMES[index] ?? `Floor ${index}`);
    levels.push({ name, elevationMetres: round(building.plinthHeightMetres + index * building.floorHeightMetres, 3), kind: index === 0 && building.groundFloorUse === "stilt" ? "stilt" : "floor" });
  }
  const terrace = building.plinthHeightMetres + (building.upperFloors + 1) * building.floorHeightMetres;
  levels.push({ name: "Terrace", elevationMetres: round(terrace, 3), kind: "terrace" });
  levels.push({ name: "Parapet top", elevationMetres: round(terrace + building.parapetHeightMetres, 3), kind: "parapet" });
  return levels;
};

export const computeEnvelope = (plot: PlotInput, building: BuildingInput, required: RequiredOpenSpaces): Envelope => {
  const buildable: Rectangle = {
    xMinMetres: required.leftMetres,
    yMinMetres: required.frontMetres,
    widthMetres: Math.max(0, plot.widthMetres - required.leftMetres - required.rightMetres),
    depthMetres: Math.max(0, plot.depthMetres - required.frontMetres - required.rearMetres),
  };
  if (buildable.widthMetres < 3 || buildable.depthMetres < 3) {
    throw new DesignError(`After the open spaces the buildable area is only ${round(buildable.widthMetres, 2)} m × ${round(buildable.depthMetres, 2)} m: too small for a building. Use a larger plot, fewer or lower floors, or check the plot size.`);
  }
  const footprintWidth = Math.min(buildable.widthMetres, building.footprintWidthMetres ?? buildable.widthMetres);
  const footprintDepth = Math.min(buildable.depthMetres, building.footprintDepthMetres ?? buildable.depthMetres);
  if (footprintWidth < 3 || footprintDepth < 3) throw new DesignError("The building footprint must be at least 3 m × 3 m.");
  const footprint: Rectangle = {
    xMinMetres: round(buildable.xMinMetres + (buildable.widthMetres - footprintWidth) / 2, 3),
    yMinMetres: buildable.yMinMetres,
    widthMetres: round(footprintWidth, 3),
    depthMetres: round(footprintDepth, 3),
  };
  return {
    plot: { xMinMetres: 0, yMinMetres: 0, widthMetres: plot.widthMetres, depthMetres: plot.depthMetres },
    buildable,
    footprint,
    setbacks: {
      frontMetres: round(footprint.yMinMetres, 3),
      rearMetres: round(plot.depthMetres - footprint.yMinMetres - footprint.depthMetres, 3),
      leftMetres: round(footprint.xMinMetres, 3),
      rightMetres: round(plot.widthMetres - footprint.xMinMetres - footprint.widthMetres, 3),
    },
    required: { frontMetres: required.frontMetres, rearMetres: required.rearMetres, leftMetres: required.leftMetres, rightMetres: required.rightMetres },
  };
};

/* ------------------------------------------------------------------ staircase */

/** Dog-leg stair: two equal flights and a landing. Riser about 165 mm, tread from the 2R + T rule of thumb. */
export const designStair = (floorHeightMetres: number, buildingKind: "independentHouse" | "apartment"): StairDesign => {
  const widthMetres = buildingKind === "apartment" ? 1.25 : 1.0;
  let risers = Math.ceil((floorHeightMetres * 1000) / 175);
  if (risers % 2 === 1) risers += 1;
  const riserMillimetres = round((floorHeightMetres * 1000) / risers, 1);
  const treadMillimetres = Math.max(250, Math.min(300, Math.round((630 - 2 * riserMillimetres) / 5) * 5));
  const flightRunMetres = round(((risers / 2) - 1) * treadMillimetres / 1000, 3);
  const landingMetres = round(widthMetres, 3);
  return {
    widthMetres, risersPerFloor: risers, riserMillimetres, treadMillimetres, flightRunMetres, landingMetres,
    wellWidthMetres: round(2 * widthMetres + 0.1, 3), wellLengthMetres: round(flightRunMetres + landingMetres, 3),
  };
};

/* ------------------------------------------------------------------ room layout */

interface RoomSpec { kind: RoomKind; name: string; targetSquareMetres: number }
/** One cell of a row: a single room, or several rooms stacked (a wet column of bath and toilet). */
type Cell = RoomSpec[];
type Row = Cell[];

const spec = (kind: RoomKind, name: string, targetSquareMetres: number): RoomSpec => ({ kind, name, targetSquareMetres });
const cellArea = (cell: Cell): number => cell.reduce((sum, room) => sum + room.targetSquareMetres, 0);
const rowArea = (row: Row): number => row.reduce((sum, cell) => sum + cellArea(cell), 0);

/** Bedroom count on each habitable floor of an independent house: ground floor takes one, the rest go upstairs. */
const houseBedroomsOnFloor = (building: BuildingInput, floorIndex: number): number => {
  const total = building.bedroomsPerUnit;
  const stilt = building.groundFloorUse === "stilt";
  if (building.upperFloors === 0) return total;
  if (stilt) return Math.floor(total / building.upperFloors) + (floorIndex <= total % building.upperFloors ? 1 : 0);
  if (floorIndex === 0) return 1;
  const remaining = Math.max(0, total - 1);
  return Math.floor(remaining / building.upperFloors) + (floorIndex <= remaining % building.upperFloors ? 1 : 0);
};

const bedroomRows = (count: number, startNumber: number, includeWet: boolean): Row[] => {
  const rows: Row[] = [];
  let remaining = count;
  let number = startNumber;
  let wetUsed = !includeWet;
  while (remaining > 0) {
    const row: Row = [];
    const inThisRow = Math.min(2, remaining);
    for (let slot = 0; slot < inThisRow; slot += 1) {
      row.push([spec("bedroom", `Bedroom ${number}`, 12)]);
      number += 1;
    }
    if (!wetUsed) {
      row.push([spec("bathroom", number - 1 === startNumber ? "Bathroom" : `Bathroom ${number - 1}`, 3.6), spec("toilet", "Toilet", 2)]);
      wetUsed = true;
    }
    rows.push(row);
    remaining -= inThisRow;
  }
  return rows;
};

const unitRows = (building: BuildingInput): Row[] => [
  [[spec("living", "Living", 14)], [spec("dining", "Dining", 8)]],
  [[spec("kitchen", "Kitchen", 8)], [spec("utility", "Utility", 3.5)], [spec("toilet", "Common toilet", 2.4)]],
  ...bedroomRows(building.bedroomsPerUnit, 1, true),
];

const houseRows = (building: BuildingInput, floorIndex: number): Row[] => {
  const bedrooms = houseBedroomsOnFloor(building, floorIndex);
  const isGroundHabitable = floorIndex === 0 && building.groundFloorUse === "habitable";
  let before = 0;
  for (let earlier = 0; earlier < floorIndex; earlier += 1) before += houseBedroomsOnFloor(building, earlier);
  const rows: Row[] = [];
  if (isGroundHabitable) {
    rows.push([[spec("living", "Living", 14)], [spec("dining", "Dining", 8)]]);
    if (bedrooms > 0) {
      rows.push([[spec("kitchen", "Kitchen", 8)], [spec("bedroom", `Bedroom ${before + 1}`, 11)], [spec("bathroom", "Bathroom", 3.6), spec("toilet", "Toilet", 2)]]);
      if (bedrooms > 1) rows.push(...bedroomRows(bedrooms - 1, before + 2, false));
    } else {
      rows.push([[spec("kitchen", "Kitchen", 9)], [spec("utility", "Utility", 4)]]);
    }
    return rows;
  }
  // Upper floors: a lounge beside the first bedroom, then any other bedrooms, with a bathroom beside one.
  if (bedrooms === 0) {
    rows.push([[spec("lounge", "Family lounge", 14)], [spec("bathroom", "Bathroom", 3.6), spec("toilet", "Toilet", 2)]]);
    return rows;
  }
  rows.push([[spec("lounge", "Family lounge", 11)], [spec("bedroom", `Bedroom ${before + 1}`, 12)], [spec("bathroom", "Bathroom", 3.6), spec("toilet", "Toilet", 2)]]);
  if (bedrooms > 1) rows.push(...bedroomRows(bedrooms - 1, before + 2, true));
  return rows;
};

/** On generous plots the program would stretch every room; a study and a balcony take up the slack instead. */
const withExtras = (area: Rectangle, rows: Row[]): Row[] => {
  const programArea = rows.reduce((sum, row) => sum + rowArea(row), 0);
  const available = area.widthMetres * area.depthMetres;
  if (programArea === 0 || available / programArea <= 1.45) return rows;
  // Size the extra band so the study keeps at least 2.6 m of depth and 2.4 m of width, otherwise leave it out.
  const bandDepthMetres = 2.6;
  if (area.depthMetres - bandDepthMetres <= 0.5) return rows;
  const bandWeight = (programArea * bandDepthMetres) / (area.depthMetres - bandDepthMetres);
  const studyWeight = bandWeight * 0.6;
  if (area.widthMetres * 0.6 < 2.4 || area.widthMetres * 0.6 * bandDepthMetres < 7.5) return rows;
  return [...rows, [[spec("study", "Study", studyWeight)], [spec("balcony", "Balcony", bandWeight - studyWeight)]]];
};

const bandedLayout = (area: Rectangle, rows: Row[], floorIndex: number, startId: number): { rooms: RoomPlan[]; nextId: number } => {
  const rooms: RoomPlan[] = [];
  let nextId = startId;
  const totalWeight = rows.reduce((sum, row) => sum + rowArea(row), 0);
  let y = area.yMinMetres;
  for (const row of rows) {
    const bandDepth = (rowArea(row) / totalWeight) * area.depthMetres;
    let x = area.xMinMetres;
    const rowWeight = rowArea(row);
    for (const cell of row) {
      const cellWidth = (cellArea(cell) / rowWeight) * area.widthMetres;
      let cellY = y;
      for (const room of cell) {
        const roomDepth = (room.targetSquareMetres / cellArea(cell)) * bandDepth;
        const rectangle: Rectangle = { xMinMetres: round(x, 3), yMinMetres: round(cellY, 3), widthMetres: round(cellWidth, 3), depthMetres: round(roomDepth, 3) };
        rooms.push({
          roomId: `f${floorIndex}-r${nextId}`, name: room.name, kind: room.kind, unitIndex: 0, rectangle,
          areaSquareMetres: round(rectangle.widthMetres * rectangle.depthMetres, 3), shortSideMetres: round(Math.min(rectangle.widthMetres, rectangle.depthMetres), 3), hasExternalWall: false,
        });
        nextId += 1;
        cellY += roomDepth;
      }
      x += cellWidth;
    }
    y += bandDepth;
  }
  return { rooms, nextId };
};

const touches = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;

const openingsFor = (rooms: RoomPlan[], footprint: Rectangle, floorIndex: number, isGround: boolean): { windows: WindowOpening[]; doors: DoorOpening[] } => {
  const windows: WindowOpening[] = [];
  const doors: DoorOpening[] = [];
  const left = footprint.xMinMetres;
  const right = footprint.xMinMetres + footprint.widthMetres;
  const front = footprint.yMinMetres;
  const rear = footprint.yMinMetres + footprint.depthMetres;
  let mainDoorPlaced = false;
  for (const room of rooms) {
    const { xMinMetres: x, yMinMetres: y, widthMetres: w, depthMetres: d } = room.rectangle;
    const sides: { side: "front" | "rear" | "left" | "right"; length: number; centre: number }[] = [];
    if (touches(y, front)) sides.push({ side: "front", length: w, centre: x + w / 2 });
    if (touches(y + d, rear)) sides.push({ side: "rear", length: w, centre: x + w / 2 });
    if (touches(x, left)) sides.push({ side: "left", length: d, centre: y + d / 2 });
    if (touches(x + w, right)) sides.push({ side: "right", length: d, centre: y + d / 2 });
    room.hasExternalWall = sides.length > 0;
    if (room.kind === "stair") continue;
    const wet = room.kind === "toilet" || room.kind === "bathroom";
    const best = [...sides].sort((first, second) => second.length - first.length)[0];
    if (best) {
      const width = wet ? 0.6 : room.kind === "kitchen" ? 1.0 : Math.min(1.5, best.length - 0.6);
      if (width >= 0.5) windows.push({ roomId: room.roomId, side: best.side, centreMetres: round(best.centre, 3), widthMetres: round(width, 2), sillMetres: wet ? 1.5 : 0.9, heightMetres: wet ? 0.45 : 1.2 });
    }
    if (room.kind === "parking") continue;
    if (isGround && !mainDoorPlaced && room.kind === "living") {
      const frontSide = sides.find((side) => side.side === "front");
      if (frontSide) {
        doors.push({ roomId: room.roomId, side: "front", centreMetres: round(frontSide.centre, 3), widthMetres: 1.07, heightMetres: 2.1 });
        mainDoorPlaced = true;
        continue;
      }
    }
    doors.push({ roomId: room.roomId, side: "inside", centreMetres: round(x + w / 2, 3), widthMetres: wet ? 0.75 : 0.9, heightMetres: 2.1 });
  }
  void floorIndex;
  return { windows, doors };
};

export interface LayoutResult { floors: FloorPlan[]; stair: StairDesign }

const makeRoom = (floorIndex: number, id: number, name: string, kind: RoomKind, rectangle: Rectangle, unitIndex = 0): RoomPlan => ({
  roomId: `f${floorIndex}-r${id}`, name, kind, unitIndex, rectangle,
  areaSquareMetres: round(rectangle.widthMetres * rectangle.depthMetres, 3), shortSideMetres: round(Math.min(rectangle.widthMetres, rectangle.depthMetres), 3), hasExternalWall: false,
});

/**
 * Builds every floor's rooms. The dog-leg stair sits in a band across the rear of the footprint (its flights run along
 * the width); the space beside it becomes toilets and a store; the rest of the footprint is banded into rooms.
 */
export const buildLayout = (building: BuildingInput, footprint: Rectangle): LayoutResult => {
  const stair = designStair(building.floorHeightMetres, building.kind);
  if (footprint.widthMetres + 0.001 < stair.wellLengthMetres) throw new DesignError(`The footprint is ${round(footprint.widthMetres, 2)} m wide: a dog-leg stair needs at least ${round(stair.wellLengthMetres, 2)} m. Widen the building.`);
  const mainDepth = footprint.depthMetres - stair.wellWidthMetres;
  if (mainDepth < 3) throw new DesignError(`After the staircase only ${round(mainDepth, 2)} m of depth is left for rooms. Deepen the building.`);
  const spare = footprint.widthMetres - stair.wellLengthMetres;
  const stairWidth = spare < 0.9 ? footprint.widthMetres : stair.wellLengthMetres;
  const bandY = round(footprint.yMinMetres + mainDepth, 3);
  const stairRectangle: Rectangle = { xMinMetres: round(footprint.xMinMetres + footprint.widthMetres - stairWidth, 3), yMinMetres: bandY, widthMetres: round(stairWidth, 3), depthMetres: stair.wellWidthMetres };
  const spareRectangle: Rectangle | null = spare >= 0.9 ? { xMinMetres: footprint.xMinMetres, yMinMetres: bandY, widthMetres: round(spare, 3), depthMetres: stair.wellWidthMetres } : null;
  const main: Rectangle = { xMinMetres: footprint.xMinMetres, yMinMetres: footprint.yMinMetres, widthMetres: footprint.widthMetres, depthMetres: round(mainDepth, 3) };
  const floors: FloorPlan[] = [];
  const unitsPerFloor = building.kind === "apartment" ? Math.max(1, Math.ceil(building.dwellingUnits / (building.groundFloorUse === "stilt" ? building.upperFloors : building.upperFloors + 1))) : 1;

  // for (let floorIndex = 0; floorIndex <= building.upperFloors; floorIndex += 1) {
  //   const isStilt = floorIndex === 0 && building.groundFloorUse === "stilt";
  //   const name = isStilt ? "Stilt floor" : FLOOR_NAMES[floorIndex];

  for (let floorIndex = 0; floorIndex <= building.upperFloors; floorIndex += 1) {
  const isStilt = floorIndex === 0 && building.groundFloorUse === "stilt";
  const name = isStilt ? "Stilt floor" : (FLOOR_NAMES[floorIndex] ?? `Floor ${floorIndex}`);
  
    let rooms: RoomPlan[] = [];
    let nextId = 1;
    if (isStilt) {
      rooms.push(makeRoom(floorIndex, nextId, "Parking", "parking", main));
      nextId += 1;
    } else if (building.kind === "apartment") {
      const unitWidth = main.widthMetres / unitsPerFloor;
      for (let unit = 0; unit < unitsPerFloor; unit += 1) {
        const area: Rectangle = { xMinMetres: round(main.xMinMetres + unit * unitWidth, 3), yMinMetres: main.yMinMetres, widthMetres: round(unitWidth, 3), depthMetres: main.depthMetres };
        const built = bandedLayout(area, withExtras(area, unitRows(building)), floorIndex, nextId);
        rooms = rooms.concat(built.rooms.map((room) => ({ ...room, unitIndex: unit + 1, name: unitsPerFloor > 1 ? `${room.name} (unit ${unit + 1})` : room.name })));
        nextId = built.nextId;
      }
    } else {
      const built = bandedLayout(main, withExtras(main, houseRows(building, floorIndex)), floorIndex, nextId);
      rooms = rooms.concat(built.rooms);
      nextId = built.nextId;
    }
    rooms.push(makeRoom(floorIndex, nextId, "Staircase", "stair", stairRectangle));
    nextId += 1;
    if (spareRectangle) {
      if (isStilt) {
        rooms.push(makeRoom(floorIndex, nextId, "Lobby", "lobby", spareRectangle));
        nextId += 1;
      } else {
        const toiletWidth = Math.min(1.5, spareRectangle.widthMetres);
        const toilet: Rectangle = { ...spareRectangle, widthMetres: round(toiletWidth, 3) };
        rooms.push(makeRoom(floorIndex, nextId, floorIndex === 0 ? "Common toilet" : "Toilet", "toilet", toilet));
        nextId += 1;
        const remaining = spareRectangle.widthMetres - toiletWidth;
        if (remaining >= 0.9) {
          const store: Rectangle = { xMinMetres: round(spareRectangle.xMinMetres + toiletWidth, 3), yMinMetres: spareRectangle.yMinMetres, widthMetres: round(remaining, 3), depthMetres: spareRectangle.depthMetres };
          rooms.push(makeRoom(floorIndex, nextId, floorIndex === 0 ? "Utility" : "Store", "utility", store));
          nextId += 1;
        }
      }
    }
    const { windows, doors } = openingsFor(rooms, footprint, floorIndex, floorIndex === 0);
    floors.push({ floorIndex, name, rooms, windows, doors });
  }
  return { floors, stair };
};
