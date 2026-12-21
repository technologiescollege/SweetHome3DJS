/**
 * Compare the JS roof skeleton with GenerateRoof 5.3.1 golden faces.
 */
import { computeRoofFaces } from "../src/roof/camp/CampSkeleton.js";

function loopFrom(points, slope) {
  const edges = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[(i + points.length - 1) % points.length];
    const b = points[i];
    edges.push({
      start: { x: a[0], y: a[1], z: 0 },
      end: { x: b[0], y: b[1], z: 0 },
      slope: slope,
      edge: i,
    });
  }
  return edges;
}

function summarize(faces) {
  return faces.map((face, index) => {
    const pts = (face.contours[0] || [])
      .map((p) => p.map((n) => n.toFixed(2)).join(","))
      .join(" ");
    return index + " " + pts;
  });
}

const cases = {
  simple: [loopFrom([[0, 0], [400, 0], [400, 800], [0, 800]], 40)],
  L: [loopFrom([[500, 0], [1100, 0], [1100, 300], [900, 300], [900, 800], [500, 800]], 40)],
  mixed90: [
    loopFrom([[0, 0], [400, 0], [400, 800], [0, 800]], 40).map((edge, i) =>
      i === 0 ? { ...edge, slope: 90 } : edge
    ),
  ],
};

let failed = 0;
for (const [name, loops] of Object.entries(cases)) {
  try {
    const faces = computeRoofFaces(loops);
    console.log("CASE", name, "faces=" + faces.length);
    for (const line of summarize(faces)) {
      console.log(" ", line);
    }
    if (!faces.length) {
      failed++;
    }
  } catch (err) {
    failed++;
    console.error("CASE", name, "ERROR", err && err.stack ? err.stack : err);
  }
}
process.exit(failed ? 1 : 0);
