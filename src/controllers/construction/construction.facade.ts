/**
 * Turns the facade components a person placed into positions on the building, checks them, and counts what to price.
 * It never says a facade is "approved": it lists what fails, what needs an engineer, and what is only information.
 */
import { FACADE_COMPONENT_BY_ID, FACADE_SIDES } from "./construction.facadeCatalogue.js";
import type { FacadeSideName } from "./construction.facadeCatalogue.js";
import { round } from "./construction.rules.js";
import type { ConstructionInput, Envelope, FacadeCheck, FacadeReport, Level, Rectangle, ResolvedFacadePlacement } from "./construction.types.js";

const OVERLAP_TOLERANCE_METRES = 0.05;
/** Projections at or above this are looked at against the open space; thin cladding is ignored. */
const PROJECTION_CHECK_FROM_METRES = 0.3;

export const facadeWidths = (envelope: Envelope): Record<FacadeSideName, number> => ({
  front: envelope.footprint.widthMetres, rear: envelope.footprint.widthMetres, left: envelope.footprint.depthMetres, right: envelope.footprint.depthMetres,
});

const setbackOf = (envelope: Envelope, side: FacadeSideName): { actual: number; required: number } => {
  const key = (`${side}Metres`) as "frontMetres" | "rearMetres" | "leftMetres" | "rightMetres";
  return { actual: envelope.setbacks[key], required: envelope.required[key] };
};

export const resolveFacade = (input: ConstructionInput, envelope: Envelope, levels: Level[]): FacadeReport => {
  const widths = facadeWidths(envelope);
  const floorLevels = levels.filter((level) => level.kind === "floor" || level.kind === "stilt");
  const terrace = levels.find((level) => level.kind === "terrace")?.elevationMetres ?? 0;
  const parapetTop = levels.find((level) => level.kind === "parapet")?.elevationMetres ?? terrace + input.building.parapetHeightMetres;
  const checks: FacadeCheck[] = [];
  const placements: ResolvedFacadePlacement[] = [];
  const note = (placementId: string | null, severity: FacadeCheck["severity"], message: string): void => {
    checks.push({ checkId: `fc${checks.length + 1}`, placementId, severity, message });
  };

  input.facade.forEach((item, index) => {
    const spec = FACADE_COMPONENT_BY_ID[item.componentId];
    const placementId = `f${index + 1}`;
    const name = `${spec.label} (${item.side}${spec.anchor === "storey" ? `, floor ${item.level}` : ""})`;
    const facadeWidth = widths[item.side];
    const left = item.centreMetres - item.widthMetres / 2;
    const right = item.centreMetres + item.widthMetres / 2;

    let bottom = 0;
    let levelName = "";
    if (spec.anchor === "storey") {
      const floor = floorLevels[item.level];
      if (!floor) {
        note(placementId, "fail", `${name}: this building has floors 0 to ${floorLevels.length - 1}; floor ${item.level} does not exist. Move it to an existing floor.`);
        return;
      }
      const ceiling = floorLevels[item.level + 1]?.elevationMetres ?? terrace;
      bottom = floor.elevationMetres + spec.bottomOffsetMetres;
      levelName = floor.name;
      if (bottom + item.heightMetres > ceiling + 0.001) {
        note(placementId, "fail", `${name}: ${round(bottom - floor.elevationMetres, 2)} + ${round(item.heightMetres, 2)} = ${round(bottom - floor.elevationMetres + item.heightMetres, 2)} m is taller than the ${round(ceiling - floor.elevationMetres, 2)} m between floors. Reduce the height.`);
        return;
      }
    } else if (spec.anchor === "terrace") {
      bottom = terrace;
      levelName = "Terrace";
    } else if (spec.anchor === "parapet") {
      const available = parapetTop - terrace;
      if (item.heightMetres > available + 0.001) {
        note(placementId, "fail", `${name}: ${round(item.heightMetres, 2)} m is taller than the ${round(available, 2)} m parapet. Reduce the height or raise the parapet.`);
        return;
      }
      bottom = parapetTop - 0.05 - item.heightMetres;
      levelName = "Parapet";
    } else {
      bottom = 0;
      levelName = "Ground";
    }

    // Position: on the building facade for everything except the gate, which stands at the plot boundary.
    if (spec.anchor === "ground") {
      const plotLeft = -envelope.footprint.xMinMetres;
      const plotRight = envelope.plot.widthMetres - envelope.footprint.xMinMetres;
      if (left < plotLeft - 0.001 || right > plotRight + 0.001) {
        note(placementId, "fail", `${name}: ${round(left, 2)} to ${round(right, 2)} m is outside the plot frontage (${round(plotLeft, 2)} to ${round(plotRight, 2)} m on this scale). Move it inside.`);
        return;
      }
    } else if (left < -0.001 || right > facadeWidth + 0.001) {
      note(placementId, "fail", `${name}: ${round(left, 2)} to ${round(right, 2)} m is outside the ${round(facadeWidth, 2)} m facade. Move it or make it narrower.`);
      return;
    }

    // const finish = spec.finishes.find((option) => option.key === item.finish) ?? spec.finishes[0];


    // const quantity = spec.basis === "area" ? item.widthMetres * item.heightMetres : spec.basis === "length" ? item.widthMetres : 1;
    // placements.push({
    //   placementId, componentId: item.componentId, label: spec.label, side: item.side, level: item.level, levelName, anchor: spec.anchor,
    //   centreMetres: item.centreMetres, widthMetres: item.widthMetres, heightMetres: item.heightMetres, leftMetres: round(left, 3), rightMetres: round(right, 3),
    //   bottomMetres: round(bottom, 3), topMetres: round(bottom + item.heightMetres, 3), projectionMetres: spec.projectionMetres, finish: finish?.key, finishLabel: finish.label, colour: finish.colour,
    //   quantity: round(quantity, 2), rateKey: spec.rateKey, isCantilever: spec.isCantilever,
    // });


    const finish = spec.finishes.find((option) => option.key === item.finish) ?? spec.finishes[0];
    if (!finish) {
      note(placementId, "fail", `${name}: no finish is configured for this component. Add one to the catalogue.`);
      return;
    }
    const quantity = spec.basis === "area" ? item.widthMetres * item.heightMetres : spec.basis === "length" ? item.widthMetres : 1;
    placements.push({
      placementId, componentId: item.componentId, label: spec.label, side: item.side, level: item.level, levelName, anchor: spec.anchor,
      centreMetres: item.centreMetres, widthMetres: item.widthMetres, heightMetres: item.heightMetres, leftMetres: round(left, 3), rightMetres: round(right, 3),
      bottomMetres: round(bottom, 3), topMetres: round(bottom + item.heightMetres, 3), projectionMetres: spec.projectionMetres, finish: finish.key, finishLabel: finish.label, colour: finish.colour,
      quantity: round(quantity, 2), rateKey: spec.rateKey, isCantilever: spec.isCantilever,
    });

    if (spec.anchor !== "ground" && spec.projectionMetres >= PROJECTION_CHECK_FROM_METRES) {
      const { actual, required } = setbackOf(envelope, item.side);
      if (spec.projectionMetres >= actual) {
        note(placementId, "fail", `${name}: projects ${round(spec.projectionMetres, 2)} m but only ${round(actual, 2)} m is left to the plot boundary on this side. It would cross the boundary.`);
      } else if (actual - spec.projectionMetres < required) {
        note(placementId, "warn", `${name}: projects ${round(spec.projectionMetres, 2)} m into the ${round(required, 2)} m open space (${round(actual, 2)} − ${round(spec.projectionMetres, 2)} = ${round(actual - spec.projectionMetres, 2)} m left). The rule that permits projections into open space is NOT loaded in this rule pack [Verify]; the engineer must confirm it with the authority.`);
      }
    }
    if (spec.isCantilever) {
      note(placementId, "info", `${name}: a ${round(spec.projectionMetres, 2)} m cantilever slab. The pre-design structure does not include it; the engineer must design and add it.`);
    }
  });

  // Overlaps: same side, same kind of place, both drawn. A name panel may sit on any wall.
  // for (let first = 0; first < placements.length; first += 1) {
  //   for (let second = first + 1; second < placements.length; second += 1) {
  //     const a = placements[first];
  //     const b = placements[second];
  //     if (a.side !== b.side || a.anchor !== b.anchor) continue;
  //     if (a.componentId === "nameSign" || b.componentId === "nameSign") continue;
  //     const across = Math.min(a.rightMetres, b.rightMetres) - Math.max(a.leftMetres, b.leftMetres);
  //     const up = Math.min(a.topMetres, b.topMetres) - Math.max(a.bottomMetres, b.bottomMetres);
  //     if (across > OVERLAP_TOLERANCE_METRES && up > OVERLAP_TOLERANCE_METRES) {
  //       note(a.placementId, "fail", `${a.label} and ${b.label} overlap on the ${a.side} facade by ${round(across, 2)} m. Move one of them.`);
  //     }
  //   }
  // }

  for (let first = 0; first < placements.length; first += 1) {
    for (let second = first + 1; second < placements.length; second += 1) {
      const a = placements[first];
      const b = placements[second];
      if (!a || !b) continue;
      if (a.side !== b.side || a.anchor !== b.anchor) continue;
      if (a.componentId === "nameSign" || b.componentId === "nameSign") continue;
      const across = Math.min(a.rightMetres, b.rightMetres) - Math.max(a.leftMetres, b.leftMetres);
      const up = Math.min(a.topMetres, b.topMetres) - Math.max(a.bottomMetres, b.bottomMetres);
      if (across > OVERLAP_TOLERANCE_METRES && up > OVERLAP_TOLERANCE_METRES) {
        note(a.placementId, "fail", `${a.label} and ${b.label} overlap on the ${a.side} facade by ${round(across, 2)} m. Move one of them.`);
      }
    }
  }

  const counts = { fail: 0, warn: 0, info: 0 };
  for (const check of checks) counts[check.severity] += 1;
  return {
    placements, checks, counts, facadeWidthMetres: widths,
    notice: "Facade components are drawn and priced from plain shapes and sample rates [Guessing]. Projections into open space and cantilever slabs need the engineer and the authority; nothing here is an approval.",
  };
};

export const FACADE_SIDE_LIST = FACADE_SIDES;

/** Where a part sits in plan, as a centre and a size, for the IFC export. The pergola stands inward on the terrace; the gate at the plot boundary. */
export const facadePlanBox = (placed: ResolvedFacadePlacement, footprint: Rectangle): { centreX: number; centreY: number; sizeX: number; sizeY: number } => {
  const xMin = footprint.xMinMetres; const xMax = xMin + footprint.widthMetres;
  const yMin = footprint.yMinMetres; const yMax = yMin + footprint.depthMetres;
  if (placed.anchor === "ground") return { centreX: xMin + placed.centreMetres, centreY: 0.3, sizeX: placed.widthMetres, sizeY: 0.3 };
  const near = placed.componentId === "pergola" ? -2.6 : 0;
  const far = placed.componentId === "pergola" ? 0 : Math.max(placed.projectionMetres, 0.1);
  const depth = far - near;
  const left = placed.leftMetres; const right = placed.rightMetres;
  if (placed.side === "front") return { centreX: xMin + (left + right) / 2, centreY: yMin - (near + far) / 2, sizeX: right - left, sizeY: depth };
  if (placed.side === "rear") return { centreX: xMax - (left + right) / 2, centreY: yMax + (near + far) / 2, sizeX: right - left, sizeY: depth };
  if (placed.side === "left") return { centreX: xMin - (near + far) / 2, centreY: yMax - (left + right) / 2, sizeX: depth, sizeY: right - left };
  return { centreX: xMax + (near + far) / 2, centreY: yMin + (left + right) / 2, sizeX: depth, sizeY: right - left };
};
