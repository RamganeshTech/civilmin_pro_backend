/**
 * IFC4 export (STEP physical file) of the frame, walls, slabs, footings and rooms, so the model opens in Revit,
 * ArchiCAD, BIMcollab, Solibri or any open IFC viewer. Written by hand (no library) so it runs in Node and the browser.
 * Doors and windows are not modelled as openings yet; they are listed in the BOQ.
 */
import { facadePlanBox } from "./construction.facade.js";
import { cyrb53 } from "./construction.hash.js";
import type { ConstructionInput, DesignAnalysis, Rectangle } from "./construction.types.js";

/** Same founding depth the quantities use (footing underside below ground level). */
const FOUNDATION_DEPTH_METRES = 1.5;
const GUID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** A 22-character IFC GlobalId made from a label, so the same design always gets the same ids. */
// export const ifcGuid = (label: string): string => {
//   const parts = [cyrb53(label, 1), cyrb53(label, 2)];
//   let value = (BigInt(parts[0]) << 64n) | (BigInt(parts[1]) << 11n) | BigInt(cyrb53(label, 3) & 0x7ff);

export const ifcGuid = (label: string): string => {
  const part0 = cyrb53(label, 1);
  const part1 = cyrb53(label, 2);
  let value = (BigInt(part0) << 64n) | (BigInt(part1) << 11n) | BigInt(cyrb53(label, 3) & 0x7ff);

  value &= (1n << 128n) - 1n;
  let guid = "";
  for (let index = 0; index < 22; index += 1) {
    guid = GUID_ALPHABET[Number(value & 63n)] + guid;
    value >>= 6n;
  }
  return guid;
};

export const ifcText = (text: string): string => {
  let out = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 63;
    if (character === "'") out += "''";
    else if (character === "\\") out += "\\\\";
    else if (code >= 32 && code <= 126) out += character;
    else out += `\\X2\\${code.toString(16).toUpperCase().padStart(4, "0")}\\X0\\`;
  }
  return `'${out}'`;
};
const real = (value: number): string => {
  const text = (Math.round(value * 10000) / 10000).toFixed(4);
  return text;
};

class StepWriter {
  private readonly lines: string[] = [];
  add(entity: string): number {
    this.lines.push(`#${this.lines.length + 1}=${entity};`);
    return this.lines.length;
  }
  text(): string {
    return this.lines.join("\n");
  }
}

interface Box { name: string; kind: "column" | "beam" | "slab" | "wall" | "footing" | "proxy"; xMetres: number; yMetres: number; zMetres: number; sizeXMetres: number; sizeYMetres: number; sizeZMetres: number; alongAxis?: "x" | "y"; predefined: string }

export const buildIfc = (input: ConstructionInput, analysis: DesignAnalysis, designName: string): string => {
  const w = new StepWriter();
  const point3 = (x: number, y: number, z: number) => w.add(`IFCCARTESIANPOINT((${real(x)},${real(y)},${real(z)}))`);
  const point2 = (x: number, y: number) => w.add(`IFCCARTESIANPOINT((${real(x)},${real(y)}))`);
  const direction = (x: number, y: number, z: number) => w.add(`IFCDIRECTION((${real(x)},${real(y)},${real(z)}))`);
  const origin = point3(0, 0, 0);
  const zAxis = direction(0, 0, 1);
  const xAxis = direction(1, 0, 0);
  const worldAxis = w.add(`IFCAXIS2PLACEMENT3D(#${origin},#${zAxis},#${xAxis})`);
  const context = w.add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldAxis},$)`);
  const bodyContext = w.add(`IFCGEOMETRICSUBCONTEXT('Body','Model',*,*,*,*,#${context},$,.MODEL_VIEW.,$)`);
  const lengthUnit = w.add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  const areaUnit = w.add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)");
  const volumeUnit = w.add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)");
  const angleUnit = w.add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const units = w.add(`IFCUNITASSIGNMENT((#${lengthUnit},#${areaUnit},#${volumeUnit},#${angleUnit}))`);
  const project = w.add(`IFCPROJECT('${ifcGuid(`${designName}:project`)}',$,${ifcText(designName)},$,$,$,$,(#${context}),#${units})`);

  const placement = (parent: number | null, x: number, y: number, z: number, axis?: [number, number, number], reference?: [number, number, number]): number => {
    const location = point3(x, y, z);
    const axisId = axis ? direction(...axis) : null;
    const referenceId = reference ? direction(...reference) : null;
    const axis3 = w.add(`IFCAXIS2PLACEMENT3D(#${location},${axisId ? `#${axisId}` : "$"},${referenceId ? `#${referenceId}` : "$"})`);
    return w.add(`IFCLOCALPLACEMENT(${parent ? `#${parent}` : "$"},#${axis3})`);
  };

  const sitePlacement = placement(null, 0, 0, 0);
  const site = w.add(`IFCSITE('${ifcGuid(`${designName}:site`)}',$,'Plot',$,$,#${sitePlacement},$,$,.ELEMENT.,$,$,$,$,$)`);
  const buildingPlacement = placement(sitePlacement, 0, 0, 0);
  const building = w.add(`IFCBUILDING('${ifcGuid(`${designName}:building`)}',$,${ifcText(designName)},$,$,#${buildingPlacement},$,$,.ELEMENT.,$,$,$)`);
  w.add(`IFCRELAGGREGATES('${ifcGuid(`${designName}:rel-project`)}',$,$,$,#${project},(#${site}))`);
  w.add(`IFCRELAGGREGATES('${ifcGuid(`${designName}:rel-site`)}',$,$,$,#${site},(#${building}))`);

  /* storeys: Foundation, then each floor, then Terrace */
  const levels = analysis.levels.filter((level) => level.kind === "floor" || level.kind === "stilt" || level.kind === "terrace");
  const foundationElevation = -(FOUNDATION_DEPTH_METRES - analysis.structure.footing.depthMillimetres / 1000);
  const storeyDefinitions = [{ name: "Foundation", elevation: foundationElevation }, ...levels.map((level) => ({ name: level.name, elevation: level.elevationMetres }))];
  const storeys = storeyDefinitions.map((definition) => {
    const storeyPlacement = placement(buildingPlacement, 0, 0, definition.elevation);
    const id = w.add(`IFCBUILDINGSTOREY('${ifcGuid(`${designName}:storey:${definition.name}`)}',$,${ifcText(definition.name)},$,$,#${storeyPlacement},$,$,.ELEMENT.,${real(definition.elevation)})`);
    return { ...definition, id, placement: storeyPlacement, elements: [] as number[], spaces: [] as number[] };
  });
  w.add(`IFCRELAGGREGATES('${ifcGuid(`${designName}:rel-building`)}',$,$,$,#${building},(${storeys.map((storey) => `#${storey.id}`).join(",")}))`);

  const boxShape = (box: Box): number => {
    const profileCentre = point2(0, 0);
    const profilePlacement = w.add(`IFCAXIS2PLACEMENT2D(#${profileCentre},$)`);
    const profile = w.add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${profilePlacement},${real(box.sizeXMetres)},${real(box.sizeYMetres)})`);
    const solidPosition = w.add(`IFCAXIS2PLACEMENT3D(#${origin},$,$)`);
    const extrusionDirection = direction(0, 0, 1);
    const solid = w.add(`IFCEXTRUDEDAREASOLID(#${profile},#${solidPosition},#${extrusionDirection},${real(box.sizeZMetres)})`);
    const representation = w.add(`IFCSHAPEREPRESENTATION(#${bodyContext},'Body','SweptSolid',(#${solid}))`);
    return w.add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${representation}))`);
  };

  const entityNames: Record<Box["kind"], string> = { column: "IFCCOLUMN", beam: "IFCBEAM", slab: "IFCSLAB", wall: "IFCWALL", footing: "IFCFOOTING", proxy: "IFCBUILDINGELEMENTPROXY" };
  // const addBox = (storeyIndex: number, box: Box): number => {
  //   const storey = storeys[storeyIndex];
  //   // Axis-aligned boxes are placed by their centre; a beam is rotated so its length (local Z) runs along X or Y.
  //   let elementPlacement: number;
  const addBox = (storeyIndex: number, box: Box): number => {
    const storey = storeys[storeyIndex];
    if (!storey) throw new Error(`No storey at index ${storeyIndex} for box "${box.name}"`);
    // Axis-aligned boxes are placed by their centre; a beam is rotated so its length (local Z) runs along X or Y.
    let elementPlacement: number;

    let shapeBox = box;
    if (box.kind === "beam") {
      const length = box.alongAxis === "x" ? box.sizeXMetres : box.sizeYMetres;
      const depth = box.sizeZMetres;
      const width = box.alongAxis === "x" ? box.sizeYMetres : box.sizeXMetres;
      shapeBox = { ...box, sizeXMetres: depth, sizeYMetres: width, sizeZMetres: length };
      const startX = box.alongAxis === "x" ? box.xMetres - length / 2 : box.xMetres;
      const startY = box.alongAxis === "y" ? box.yMetres - length / 2 : box.yMetres;
      elementPlacement = box.alongAxis === "x"
        ? placement(storey.placement, startX, startY, box.zMetres + depth / 2, [1, 0, 0], [0, 0, 1])
        : placement(storey.placement, startX, startY, box.zMetres + depth / 2, [0, 1, 0], [0, 0, 1]);
    } else {
      elementPlacement = placement(storey.placement, box.xMetres, box.yMetres, box.zMetres);
    }
    const shape = boxShape(shapeBox);
    const guid = ifcGuid(`${designName}:${box.kind}:${box.name}:${storeyIndex}`);
    const entity = entityNames[box.kind];
    const id = w.add(`${entity}('${guid}',$,${ifcText(box.name)},$,$,#${elementPlacement},#${shape},$,.${box.predefined}.)`);
    storey.elements.push(id);
    return id;
  };

  const footprint = analysis.envelope.footprint;
  const structure = analysis.structure;
  const columnWidth = structure.column.widthMillimetres / 1000;
  const columnDepth = structure.column.depthMillimetres / 1000;
  const beamWidth = structure.beam.widthMillimetres / 1000;
  const beamDepth = structure.beam.overallDepthMillimetres / 1000;
  const slabDepth = structure.slab.overallDepthMillimetres / 1000;
  const footingSide = structure.footing.sideMillimetres / 1000;
  const footingDepth = structure.footing.depthMillimetres / 1000;
  const floorHeight = input.building.floorHeightMetres;
  const storeyCount = input.building.upperFloors + 1;

  structure.grid.positions.forEach((position, index) => {
    addBox(0, { name: `F${index + 1}`, kind: "footing", xMetres: position.xMetres, yMetres: position.yMetres, zMetres: -footingDepth, sizeXMetres: footingSide, sizeYMetres: footingSide, sizeZMetres: footingDepth, predefined: "PAD_FOOTING" });
  });
  const stubHeight = FOUNDATION_DEPTH_METRES - footingDepth + input.building.plinthHeightMetres;
  structure.grid.positions.forEach((position, index) => {
    addBox(0, { name: `C${index + 1}-stub`, kind: "column", xMetres: position.xMetres, yMetres: position.yMetres, zMetres: 0, sizeXMetres: columnWidth, sizeYMetres: columnDepth, sizeZMetres: stubHeight, predefined: "COLUMN" });
  });
  for (let storeyNumber = 0; storeyNumber < storeyCount; storeyNumber += 1) {
    const storeyIndex = storeyNumber + 1; // storeys[0] is the foundation
    structure.grid.positions.forEach((position, index) => {
      addBox(storeyIndex, { name: `C${index + 1}-${storeyNumber + 1}`, kind: "column", xMetres: position.xMetres, yMetres: position.yMetres, zMetres: 0, sizeXMetres: columnWidth, sizeYMetres: columnDepth, sizeZMetres: floorHeight, predefined: "COLUMN" });
    });
  }
  // Beams and slabs hang below each floor level, so they belong to the storey whose floor they carry.
  const columnsAlongWidth = structure.grid.columnsAlongWidth;
  const columnsAlongDepth = structure.grid.columnsAlongDepth;
  const xs = Array.from({ length: columnsAlongWidth }, (_, index) => footprint.xMinMetres + index * structure.grid.spacingWidthMetres);
  const ys = Array.from({ length: columnsAlongDepth }, (_, index) => footprint.yMinMetres + index * structure.grid.spacingDepthMetres);
  for (let level = 1; level <= storeyCount; level += 1) {
    // The slab (and the beams under it) at level n has its top at the floor level of storey n + 1; the last one is the terrace.
    const roofLevel = level === storeyCount;
    const target = level + 1;
    const zTop = 0; // relative to the target storey, whose elevation is the slab top
    // ys.forEach((y, row) => {
    //   for (let bay = 0; bay < columnsAlongWidth - 1; bay += 1) addBox(target, { name: `BX${row + 1}-${bay + 1}-L${level}`, kind: "beam", xMetres: xs[bay] + structure.grid.spacingWidthMetres / 2, yMetres: y, zMetres: zTop - beamDepth, sizeXMetres: structure.grid.spacingWidthMetres, sizeYMetres: beamWidth, sizeZMetres: beamDepth, alongAxis: "x", predefined: "BEAM" });
    // });
    // xs.forEach((x, column) => {
    //   for (let bay = 0; bay < columnsAlongDepth - 1; bay += 1) addBox(target, { name: `BY${column + 1}-${bay + 1}-L${level}`, kind: "beam", xMetres: x, yMetres: ys[bay] + structure.grid.spacingDepthMetres / 2, zMetres: zTop - beamDepth, sizeXMetres: beamWidth, sizeYMetres: structure.grid.spacingDepthMetres, sizeZMetres: beamDepth, alongAxis: "y", predefined: "BEAM" });
    // });

    ys.forEach((y, row) => {
      for (let bay = 0; bay < columnsAlongWidth - 1; bay += 1) {
        const xStart = xs[bay];
        if (xStart === undefined) continue;
        addBox(target, { name: `BX${row + 1}-${bay + 1}-L${level}`, kind: "beam", xMetres: xStart + structure.grid.spacingWidthMetres / 2, yMetres: y, zMetres: zTop - beamDepth, sizeXMetres: structure.grid.spacingWidthMetres, sizeYMetres: beamWidth, sizeZMetres: beamDepth, alongAxis: "x", predefined: "BEAM" });
      }
    });
    xs.forEach((x, column) => {
      for (let bay = 0; bay < columnsAlongDepth - 1; bay += 1) {
        const yStart = ys[bay];
        if (yStart === undefined) continue;
        addBox(target, { name: `BY${column + 1}-${bay + 1}-L${level}`, kind: "beam", xMetres: x, yMetres: yStart + structure.grid.spacingDepthMetres / 2, zMetres: zTop - beamDepth, sizeXMetres: beamWidth, sizeYMetres: structure.grid.spacingDepthMetres, sizeZMetres: beamDepth, alongAxis: "y", predefined: "BEAM" });
      }
    });

    addBox(target, { name: roofLevel ? "Terrace slab" : `Slab L${level}`, kind: "slab", xMetres: footprint.xMinMetres + footprint.widthMetres / 2, yMetres: footprint.yMinMetres + footprint.depthMetres / 2, zMetres: zTop - slabDepth, sizeXMetres: footprint.widthMetres, sizeYMetres: footprint.depthMetres, sizeZMetres: slabDepth, predefined: roofLevel ? "ROOF" : "FLOOR" });
  }

  /* external walls on each habitable floor (230 mm), and the rooms as IfcSpace */
  analysis.floors.forEach((floor, floorIndex) => {
    const storeyIndex = floorIndex + 1;
    const isOpenStilt = floor.rooms.some((room) => room.kind === "parking");
    const wallHeight = floorHeight - beamDepth;
    if (!isOpenStilt) {
      const thickness = 0.23;
      const cx = footprint.xMinMetres + footprint.widthMetres / 2;
      const cy = footprint.yMinMetres + footprint.depthMetres / 2;
      const sides: Box[] = [
        { name: `Wall front ${floor.name}`, kind: "wall", xMetres: cx, yMetres: footprint.yMinMetres, zMetres: 0, sizeXMetres: footprint.widthMetres, sizeYMetres: thickness, sizeZMetres: wallHeight, predefined: "STANDARD" },
        { name: `Wall rear ${floor.name}`, kind: "wall", xMetres: cx, yMetres: footprint.yMinMetres + footprint.depthMetres, zMetres: 0, sizeXMetres: footprint.widthMetres, sizeYMetres: thickness, sizeZMetres: wallHeight, predefined: "STANDARD" },
        { name: `Wall left ${floor.name}`, kind: "wall", xMetres: footprint.xMinMetres, yMetres: cy, zMetres: 0, sizeXMetres: thickness, sizeYMetres: footprint.depthMetres, sizeZMetres: wallHeight, predefined: "STANDARD" },
        { name: `Wall right ${floor.name}`, kind: "wall", xMetres: footprint.xMinMetres + footprint.widthMetres, yMetres: cy, zMetres: 0, sizeXMetres: thickness, sizeYMetres: footprint.depthMetres, sizeZMetres: wallHeight, predefined: "STANDARD" },
      ];
      // const wallIds = sides.map((side) => addBox(storeyIndex, side));
      // const wallOf: Record<"front" | "rear" | "left" | "right", number> = { front: wallIds[0], rear: wallIds[1], left: wallIds[2], right: wallIds[3] };

      const wallIds = sides.map((side) => addBox(storeyIndex, side));
      const [frontWallId, rearWallId, leftWallId, rightWallId] = wallIds;
      if (frontWallId === undefined || rearWallId === undefined || leftWallId === undefined || rightWallId === undefined) {
        throw new Error(`Expected 4 walls, got ${wallIds.length}`);
      }
      const wallOf: Record<"front" | "rear" | "left" | "right", number> = { front: frontWallId, rear: rearWallId, left: leftWallId, right: rightWallId };

      const planePosition = (side: "front" | "rear" | "left" | "right", along: number): { x: number; y: number; sizeAlongX: boolean } => {
        if (side === "front") return { x: along, y: footprint.yMinMetres, sizeAlongX: true };
        if (side === "rear") return { x: along, y: footprint.yMinMetres + footprint.depthMetres, sizeAlongX: true };
        if (side === "left") return { x: footprint.xMinMetres, y: along, sizeAlongX: false };
        return { x: footprint.xMinMetres + footprint.widthMetres, y: along, sizeAlongX: false };
      };
      // Each window and door cuts an opening in its wall (IfcOpeningElement), and the window or door fills it.
      // const addFilledOpening = (kind: "window" | "door", name: string, side: "front" | "rear" | "left" | "right", along: number, widthMetres: number, sillMetres: number, heightMetres: number): void => {


      //   const at = planePosition(side, along);
      //   const storey = storeys[storeyIndex];
      //   const make = (depth: number): { placementId: number; shapeId: number } => ({
      //     placementId: placement(storey.placement, at.x, at.y, sillMetres),

      const addFilledOpening = (kind: "window" | "door", name: string, side: "front" | "rear" | "left" | "right", along: number, widthMetres: number, sillMetres: number, heightMetres: number): void => {
        const at = planePosition(side, along);
        const storey = storeys[storeyIndex];
        if (!storey) throw new Error(`No storey at index ${storeyIndex} for opening "${name}"`);
        const make = (depth: number): { placementId: number; shapeId: number } => ({
          placementId: placement(storey.placement, at.x, at.y, sillMetres),
          shapeId: boxShape({ name, kind: "wall", xMetres: 0, yMetres: 0, zMetres: 0, sizeXMetres: at.sizeAlongX ? widthMetres : depth, sizeYMetres: at.sizeAlongX ? depth : widthMetres, sizeZMetres: heightMetres, predefined: "STANDARD" }),
        });
        const cut = make(thickness + 0.1);
        const opening = w.add(`IFCOPENINGELEMENT('${ifcGuid(`${designName}:opening:${name}:${storeyIndex}`)}',$,${ifcText(`Opening for ${name}`)},$,$,#${cut.placementId},#${cut.shapeId},$,.OPENING.)`);
        w.add(`IFCRELVOIDSELEMENT('${ifcGuid(`${designName}:void:${name}:${storeyIndex}`)}',$,$,$,#${wallOf[side]},#${opening})`);
        const fill = make(0.1);
        const entity = kind === "window"
          ? `IFCWINDOW('${ifcGuid(`${designName}:window:${name}:${storeyIndex}`)}',$,${ifcText(name)},$,$,#${fill.placementId},#${fill.shapeId},$,${real(heightMetres)},${real(widthMetres)},.WINDOW.,.NOTDEFINED.,$)`
          : `IFCDOOR('${ifcGuid(`${designName}:door:${name}:${storeyIndex}`)}',$,${ifcText(name)},$,$,#${fill.placementId},#${fill.shapeId},$,${real(heightMetres)},${real(widthMetres)},.DOOR.,.SINGLE_SWING_LEFT.,$)`;
        const id = w.add(entity);
        w.add(`IFCRELFILLSELEMENT('${ifcGuid(`${designName}:fills:${name}:${storeyIndex}`)}',$,$,$,#${opening},#${id})`);
        storey.elements.push(id);
      };
      floor.windows.forEach((window, index) => addFilledOpening("window", `Window ${floor.name} ${index + 1}`, window.side, window.centreMetres, window.widthMetres, window.sillMetres, window.heightMetres));
      floor.doors.filter((door) => door.side !== "inside").forEach((door, index) => addFilledOpening("door", `Door ${floor.name} ${index + 1}`, door.side as "front" | "rear" | "left" | "right", door.centreMetres, door.widthMetres, 0, door.heightMetres));
    }
    // for (const room of floor.rooms) {
    //   const rectangle: Rectangle = room.rectangle;
    //   const spacePlacement = placement(storeys[storeyIndex].placement, rectangle.xMinMetres + rectangle.widthMetres / 2, rectangle.yMinMetres + rectangle.depthMetres / 2, 0);
    //   const shape = boxShape({ name: room.name, kind: "slab", xMetres: 0, yMetres: 0, zMetres: 0, sizeXMetres: rectangle.widthMetres, sizeYMetres: rectangle.depthMetres, sizeZMetres: floorHeight - beamDepth, predefined: "FLOOR" });
    //   const space = w.add(`IFCSPACE('${ifcGuid(`${designName}:space:${room.roomId}`)}',$,${ifcText(room.name)},$,$,#${spacePlacement},#${shape},${ifcText(`${room.name} ${room.areaSquareMetres.toFixed(1)} m2`)},.ELEMENT.,.INTERNAL.,$)`);
    //   storeys[storeyIndex].spaces.push(space);
    // }

    const roomStorey = storeys[storeyIndex];
    if (!roomStorey) throw new Error(`No storey at index ${storeyIndex} for rooms`);
    for (const room of floor.rooms) {
      const rectangle: Rectangle = room.rectangle;
      const spacePlacement = placement(roomStorey.placement, rectangle.xMinMetres + rectangle.widthMetres / 2, rectangle.yMinMetres + rectangle.depthMetres / 2, 0);
      const shape = boxShape({ name: room.name, kind: "slab", xMetres: 0, yMetres: 0, zMetres: 0, sizeXMetres: rectangle.widthMetres, sizeYMetres: rectangle.depthMetres, sizeZMetres: floorHeight - beamDepth, predefined: "FLOOR" });
      const space = w.add(`IFCSPACE('${ifcGuid(`${designName}:space:${room.roomId}`)}',$,${ifcText(room.name)},$,$,#${spacePlacement},#${shape},${ifcText(`${room.name} ${room.areaSquareMetres.toFixed(1)} m2`)},.ELEMENT.,.INTERNAL.,$)`);
      roomStorey.spaces.push(space);
    }
  }

  );

  // Facade parts: plain boxes of the right size and place, named so they can be found and replaced by detailed models.
  // for (const placed of analysis.facade.placements) {
  //   const storeyIndex = placed.anchor === "storey" ? Math.min(placed.level + 1, storeys.length - 2) : placed.anchor === "ground" ? 1 : storeys.length - 1;
  //   const plan = facadePlanBox(placed, footprint);
  //   addBox(storeyIndex, {
  //     name: `Facade ${placed.label} ${placed.placementId} (${placed.side}, ${placed.finishLabel})`, kind: "proxy", xMetres: plan.centreX, yMetres: plan.centreY,
  //     zMetres: placed.bottomMetres - storeys[storeyIndex].elevation, sizeXMetres: plan.sizeX, sizeYMetres: plan.sizeY, sizeZMetres: placed.heightMetres, predefined: "NOTDEFINED",
  //   });
  // }

  for (const placed of analysis.facade.placements) {
    const storeyIndex = placed.anchor === "storey" ? Math.min(placed.level + 1, storeys.length - 2) : placed.anchor === "ground" ? 1 : storeys.length - 1;
    const facadeStorey = storeys[storeyIndex];
    if (!facadeStorey) throw new Error(`No storey at index ${storeyIndex} for facade placement "${placed.placementId}"`);
    const plan = facadePlanBox(placed, footprint);
    addBox(storeyIndex, {
      name: `Facade ${placed.label} ${placed.placementId} (${placed.side}, ${placed.finishLabel})`, kind: "proxy", xMetres: plan.centreX, yMetres: plan.centreY,
      zMetres: placed.bottomMetres - facadeStorey.elevation, sizeXMetres: plan.sizeX, sizeYMetres: plan.sizeY, sizeZMetres: placed.heightMetres, predefined: "NOTDEFINED",
    });
  }

  storeys.forEach((storey) => {
    if (storey.elements.length > 0) w.add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${ifcGuid(`${designName}:contain:${storey.name}`)}',$,$,$,(${storey.elements.map((id) => `#${id}`).join(",")}),#${storey.id})`);
    if (storey.spaces.length > 0) w.add(`IFCRELAGGREGATES('${ifcGuid(`${designName}:spaces:${storey.name}`)}',$,$,$,#${storey.id},(${storey.spaces.map((id) => `#${id}`).join(",")}))`);
  });

  const header = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
    `FILE_NAME(${ifcText(`${designName}.ifc`)},'2026-11-01T00:00:00',('Building Studio'),('RAMS TECH CIRCLE OPC PVT. LTD.'),'Building Studio','Building Studio','');`,
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
  ].join("\n");
  return `${header}\n${w.text()}\nENDSEC;\nEND-ISO-10303-21;\n`;
};
