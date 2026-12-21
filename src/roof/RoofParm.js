/*
 * Roof edge loops and the serialized roof.model property (GenerateRoof 5.3.1).
 */

export const ROOF_MODEL = "roof.model";
export const ROOF_POSITION_X = "roof.possitionX";
export const ROOF_POSITION_Y = "roof.possitionY";
export const ROOF_THICKNESS = "roof.thick";
export const ROOF_THICKNESS_DIR = "roof.thick.dir";
export const DEFAULT_SLOPE = 40;
export const DEFAULT_THICKNESS = 7.62;

function padName(index) {
  return String(index).padStart(3, "0");
}

/**
 * @param {Array<Array<{x:number,y:number,z?:number}>>} polygons
 * @param {number} [slope]
 */
export function createRoofParm(polygons, slope) {
  const loops = [];
  let edgeCount = 0;
  const useSlope = slope == null ? DEFAULT_SLOPE : slope;
  for (let loop = 0; loop < polygons.length; loop++) {
    const points = polygons[loop];
    if (!points || points.length < 3) {
      continue;
    }
    const edges = [];
    let start = pointOf(points[points.length - 1]);
    for (let i = 0; i < points.length; i++) {
      const end = pointOf(points[i]);
      edges.push({
        loop: loop,
        edge: edgeCount,
        start: start,
        end: end,
        slope: useSlope,
        name: padName(edgeCount + 1),
        visible: true,
      });
      start = end;
      edgeCount++;
    }
    loops.push(edges);
  }
  return { loops: loops };
}

function pointOf(p) {
  if (Array.isArray(p)) {
    return { x: p[0], y: p[1], z: p[2] || 0 };
  }
  return { x: p.x, y: p.y, z: p.z || 0 };
}

export function cloneRoofParm(parm) {
  return {
    loops: parm.loops.map((loop) =>
      loop.map((edge) => ({
        loop: edge.loop,
        edge: edge.edge,
        start: { ...edge.start },
        end: { ...edge.end },
        slope: edge.slope,
        name: edge.name,
        visible: edge.visible !== false,
      }))
    ),
  };
}

export function allEdges(parm) {
  const edges = [];
  for (let i = 0; i < parm.loops.length; i++) {
    for (let j = 0; j < parm.loops[i].length; j++) {
      edges.push(parm.loops[i][j]);
    }
  }
  return edges;
}

export function reindexParm(parm) {
  let edgeCount = 0;
  for (let loop = 0; loop < parm.loops.length; loop++) {
    const edges = parm.loops[loop];
    for (let i = 0; i < edges.length; i++) {
      edges[i].loop = loop;
      edges[i].edge = edgeCount;
      edges[i].name = padName(edgeCount + 1);
      if (i > 0) {
        edges[i].start = edges[i - 1].end;
      }
      edgeCount++;
    }
    if (edges.length) {
      edges[0].start = edges[edges.length - 1].end;
    }
  }
  return parm;
}

export function serializeRoofParm(parm) {
  let minZ = 0;
  for (const edge of allEdges(parm)) {
    minZ = Math.min(minZ, edge.start.z, edge.end.z);
  }
  const loops = parm.loops.map((loop) => {
    const parts = [loop[0].start.x + "," + loop[0].start.y + "," + (loop[0].start.z - minZ)];
    for (let i = 0; i < loop.length; i++) {
      const edge = loop[i];
      parts.push(
        edge.end.x +
          "," +
          edge.end.y +
          "," +
          (edge.end.z - minZ) +
          "," +
          edge.slope +
          "," +
          (edge.visible !== false ? "t" : "f")
      );
    }
    return parts.join(";");
  });
  return "2|" + loops.join("|");
}

/**
 * @param {string} data
 * @param {number} offsetX
 * @param {number} offsetY
 * @param {{x:number,y:number}} center
 * @param {number} angle
 */
export function unserializeRoofParm(data, offsetX, offsetY, center, angle) {
  const parts = String(data || "").split("|");
  const version = parseInt(parts[0], 10);
  if (version !== 1 && version !== 2) {
    throw new Error("Version de toit non prise en charge");
  }
  const loops = [];
  let edgeCount = 0;
  for (let i = 1; i < parts.length; i++) {
    const tokens = parts[i].split(";");
    if (tokens.length < 4) {
      throw new Error("Toit invalide");
    }
    const first = tokens[0].split(",");
    let start = {
      x: parseFloat(first[0]) + offsetX,
      y: parseFloat(first[1]) + offsetY,
      z: version === 2 ? parseFloat(first[2]) : 0,
    };
    start = rotatePoint(start, center, angle);
    const edges = [];
    for (let j = 1; j < tokens.length; j++) {
      const bits = tokens[j].split(",");
      let end = {
        x: parseFloat(bits[0]) + offsetX,
        y: parseFloat(bits[1]) + offsetY,
        z: version === 2 ? parseFloat(bits[2]) : 0,
      };
      end = rotatePoint(end, center, angle);
      const slope = parseFloat(version === 2 ? bits[3] : bits[2]);
      const visible = (version === 2 ? bits[4] : bits[3]) !== "f";
      edges.push({
        loop: i - 1,
        edge: edgeCount,
        start: start,
        end: end,
        slope: slope,
        name: padName(edgeCount + 1),
        visible: visible,
      });
      edgeCount++;
      start = end;
    }
    loops.push(edges);
  }
  if (!loops.length) {
    throw new Error("Toit vide");
  }
  return { loops: loops };
}

function rotatePoint(point, center, angle) {
  if (!angle) {
    return point;
  }
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + Math.trunc(dx * cos - dy * sin),
    y: center.y + Math.trunc(dx * sin + dy * cos),
    z: point.z,
  };
}
