// Federal milk marketing order areas (see data/fmmo/marketing-areas.json
// and scripts/build-fmmo-areas.js). Answers which order's marketing area a
// map point falls in.
//
// This is the marketing area (where fluid milk sales are regulated). Where a
// plant's milk actually pools depends on handler status and pool-plant
// rules, not location alone, so callers must not present this as "the
// order this plant pools in".
'use strict';
const fs = require('fs');
const path = require('path');

let areas = null;
function load() {
  if (areas) return areas;
  const fc = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'fmmo-areas.json'), 'utf8'));
  areas = fc.features.map(f => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const bboxes = polys.map(p => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [x, y] of p[0]) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
      return [a, b, c, d];
    });
    return { props: f.properties, polys, bboxes };
  });
  // Split counties first, so a point in one reports the split.
  areas.sort((x, y) => (x.props.kind === 'split' ? 0 : 1) - (y.props.kind === 'split' ? 0 : 1));
  return areas;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPoly(x, y, poly) {
  if (!inRing(x, y, poly[0])) return false;
  for (let k = 1; k < poly.length; k++) if (inRing(x, y, poly[k])) return false;
  return true;
}

// -> { order, name, split } or null when the point is in no order's area.
function areaAt(lat, lon) {
  if (lat == null || lon == null) return null;
  for (const a of load()) {
    for (let i = 0; i < a.polys.length; i++) {
      const [x0, y0, x1, y1] = a.bboxes[i];
      if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
      if (inPoly(lon, lat, a.polys[i])) {
        return { order: a.props.order, name: a.props.name,
                 split: a.props.kind === 'split' ? { county: a.props.county, part: a.props.part } : null };
      }
    }
  }
  return null;
}

// True when another order's area (or no order) lies within about km of the
// point. Used to flag town-center pins whose order could be wrong.
function nearBoundary(lat, lon, km = 15) {
  const here = areaAt(lat, lon);
  const key = a => (a ? a.order : 0);
  const dLat = km / 111;
  const dLon = km / (111 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i < 8; i++) {
    const t = (i * Math.PI) / 4;
    if (key(areaAt(lat + dLat * Math.sin(t), lon + dLon * Math.cos(t))) !== key(here)) return true;
  }
  return false;
}

function label(a) {
  if (!a) return 'Outside all federal order areas';
  const base = `${a.name} (Order ${a.order})`;
  return a.split ? `Partly ${base}: ${a.split.county} is split` : base;
}

module.exports = { areaAt, nearBoundary, label };
