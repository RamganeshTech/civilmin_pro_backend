/**
 * DXF export of the plans (millimetres, ASCII, AutoCAD R12 style) so architects can open the concept in any CAD tool.
 * One plan per floor, side by side, on named layers. A starting point for drawings, not a drawing set.
 */
import type { DesignAnalysis, Rectangle } from "./construction.types.js";

class Dxf {
  private readonly parts: string[] = [];
  private readonly layers = new Map<string, number>();
  layer(name: string, colour: number): string {
    this.layers.set(name, colour);
    return name;
  }
  line(layer: string, x1: number, y1: number, x2: number, y2: number): void {
    this.parts.push("0", "LINE", "8", layer, "10", mm(x1), "20", mm(y1), "30", "0", "11", mm(x2), "21", mm(y2), "31", "0");
  }
  rectangle(layer: string, rectangle: Rectangle, offsetX: number): void {
    const x1 = rectangle.xMinMetres + offsetX;
    const y1 = rectangle.yMinMetres;
    const x2 = x1 + rectangle.widthMetres;
    const y2 = y1 + rectangle.depthMetres;
    this.line(layer, x1, y1, x2, y1);
    this.line(layer, x2, y1, x2, y2);
    this.line(layer, x2, y2, x1, y2);
    this.line(layer, x1, y2, x1, y1);
  }
  text(layer: string, x: number, y: number, heightMillimetres: number, value: string): void {
    this.parts.push("0", "TEXT", "8", layer, "10", mm(x), "20", mm(y), "30", "0", "40", String(heightMillimetres), "1", value.replace(/[\r\n]/g, " "));
  }
  render(): string {
    const header = ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "9", "$INSUNITS", "70", "4", "0", "ENDSEC"];
    const tables = ["0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "LAYER", "70", String(this.layers.size)];
    this.layers.forEach((colour, name) => tables.push("0", "LAYER", "2", name, "70", "0", "62", String(colour), "6", "CONTINUOUS"));
    tables.push("0", "ENDTAB", "0", "ENDSEC");
    return [...header, ...tables, "0", "SECTION", "2", "ENTITIES", ...this.parts, "0", "ENDSEC", "0", "EOF"].join("\n") + "\n";
  }
}
const mm = (metres: number): string => (metres * 1000).toFixed(1);

export const buildDxf = (analysis: DesignAnalysis, designName: string): string => {
  const dxf = new Dxf();
  const plotLayer = dxf.layer("PLOT", 7);
  const setbackLayer = dxf.layer("SETBACK-LINE", 1);
  const wallLayer = dxf.layer("ROOM-OUTLINE", 3);
  const columnLayer = dxf.layer("COLUMN", 5);
  const textLayer = dxf.layer("TEXT", 2);
  const { envelope, structure, floors } = analysis;
  const spacing = envelope.plot.widthMetres + 4;
  floors.forEach((floor, index) => {
    const offsetX = index * spacing;
    dxf.rectangle(plotLayer, envelope.plot, offsetX);
    dxf.rectangle(setbackLayer, envelope.buildable, offsetX);
    for (const room of floor.rooms) {
      dxf.rectangle(wallLayer, room.rectangle, offsetX);
      dxf.text(textLayer, room.rectangle.xMinMetres + offsetX + 0.15, room.rectangle.yMinMetres + room.rectangle.depthMetres / 2, 150, `${room.name} ${room.areaSquareMetres.toFixed(1)} m2`);
    }
    structure.grid.positions.forEach((position) => {
      const half = 0.115;
      dxf.rectangle(columnLayer, { xMinMetres: position.xMetres - half, yMinMetres: position.yMetres - half, widthMetres: 2 * half, depthMetres: 2 * half }, offsetX);
    });
    dxf.text(textLayer, offsetX, -0.8, 250, `${designName}: ${floor.name} (concept plan, not for construction)`);
  });
  return dxf.render();
};
