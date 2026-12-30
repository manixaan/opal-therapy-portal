#!/usr/bin/env node
'use strict';

/**
 * Build the WA suburb map used by the Referrals page.
 *
 * Source: Australian Bureau of Statistics, ASGS Edition 3 (2021), Suburbs and
 * Localities (SAL) and Local Government Areas (LGA). CC BY 4.0. Read from the
 * ABS's own ArcGIS account as GeoJSON, WA only, full detail:
 *   https://services1.arcgis.com/v8Kimc579yljmjSP/arcgis/rest/services/SAL_2021_SEIFA_v3/FeatureServer/0
 *   https://services1.arcgis.com/v8Kimc579yljmjSP/arcgis/rest/services/LGA_2021_SEIFA_v3/FeatureServer/0
 *   query: where=STATE_CODE_2021='5', outSR=4283, geometryPrecision=6, f=geojson
 *
 * Not Google's shapes: Google's terms do not allow its boundaries to be copied
 * out or drawn elsewhere. Not Landgate's either: that licence is personal use.
 *
 * Neighbouring suburbs share an edge exactly, so every shared edge is
 * simplified once and used by both. That is why no gaps open up between them.
 *
 * Usage (from backend/):
 *   node scripts/build-wa-suburb-map.js path/to/sal.geojson path/to/lga.geojson
 *
 * Writes frontend/current/referral-suburbs.json (shapes, served as a file) and
 * data/wa-suburbs.json (names, used to check what is saved). No network.
 */

const fs = require('fs');
const path = require('path');

const OUT_MAP = path.join(__dirname, '..', '..', 'frontend', 'current', 'referral-suburbs.json');
const OUT_NAMES = path.join(__dirname, '..', 'data', 'wa-suburbs.json');
const SOURCE = { name: 'ABS Suburbs and Localities, ASGS Edition 3 (2021)', licence: 'CC BY 4.0', year: 2021 };

/** Councils → the regions named on Opal's own website map. Peel is separate because the program lists it. */
const REGIONS = {
  east_kimberley: ['East Kimberley', 'Halls Creek|Wyndham-East Kimberley'],
  west_kimberley: ['West Kimberley', 'Broome|Derby-West Kimberley'],
  pilbara: ['Pilbara', 'Ashburton|East Pilbara|Karratha|Port Hedland'],
  mid_west: ['Mid West', 'Carnamah|Carnarvon|Chapman Valley|Coorow|Cue|Exmouth|Greater Geraldton|Irwin|Meekatharra|Mingenew|Morawa|Mount Magnet|Murchison|Northampton|Perenjori|Sandstone|Shark Bay|Three Springs|Upper Gascoyne|Wiluna|Yalgoo'],
  goldfields: ['Goldfields', 'Coolgardie|Dundas|Kalgoorlie-Boulder|Laverton|Leonora|Menzies|Ngaanyatjarraku'],
  south_coast: ['South Coast', 'Esperance|Ravensthorpe'],
  peel: ['Peel', 'Boddington|Mandurah|Murray|Serpentine-Jarrahdale|Waroona'],
  south_west: ['South West', 'Albany|Augusta Margaret River|Boyup Brook|Bridgetown-Greenbushes|Broomehill-Tambellup|Bunbury|Busselton|Capel|Collie|Cranbrook|Dardanup|Denmark|Donnybrook-Balingup|Gnowangerup|Harvey|Jerramungup|Katanning|Kent|Kojonup|Manjimup|Nannup|Plantagenet|Woodanilling'],
  perth_metro: ['Perth Metro', 'Armadale|Bassendean|Bayswater|Belmont|Cambridge|Canning|Claremont|Cockburn|Cottesloe|East Fremantle|Fremantle|Gosnells|Joondalup|Kalamunda|Kwinana|Melville|Mosman Park|Mundaring|Nedlands|Peppermint Grove|Perth|Rockingham|South Perth|Stirling|Subiaco|Swan|Victoria Park|Vincent|Wanneroo'],
  wheatbelt: ['Wheatbelt', null], // every other council
};
const regionOf = (council) => {
  for (const [k, [, list]] of Object.entries(REGIONS)) if (list && list.split('|').includes(council)) return k;
  return 'wheatbelt';
};

// ── Geometry ─────────────────────────────────────────────────────────────────

const WEST = 112.8, EAST = 129.05, NORTH = -13.4, WIDTH = 160000; // about 11 m a unit
const RAD = Math.PI / 180;
const SCALE = WIDTH / ((EAST - WEST) * RAD);
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
const project = ([lon, lat]) => [(lon - WEST) * RAD * SCALE, (mercY(NORTH) - mercY(lat)) * SCALE];

const polygonsOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inArea = (p, rings) => rings.reduce((n, r) => n + (inRing(p, r) ? 1 : 0), 0) % 2 === 1;
const box = (rings) => rings.flat().reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

function segDist2([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
}

/** Douglas-Peucker; both ends always stay, so arcs still meet. */
function simplify(pts, tol) {
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i += 1) { const d = segDist2(pts[i], pts[a], pts[b]); if (d > far) { far = d; at = i; } }
    if (at > 0 && far > tol * tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  // A closed island must stay a shape, not a line there and back.
  if (pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] && keep.reduce((n, k) => n + k, 0) < 4) {
    keep[Math.floor(pts.length / 3)] = 1; keep[Math.floor((2 * pts.length) / 3)] = 1;
  }
  return pts.filter((_, i) => keep[i]);
}

/** A point well inside, for the name: the best of a grid. */
function labelPoint(rings) {
  const [x0, y0, x1, y1] = box(rings);
  let best = null, far = -1;
  for (let i = 1; i < 24; i += 1) for (let j = 1; j < 24; j += 1) {
    const p = [x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 24];
    if (!inArea(p, rings)) continue;
    let d = Infinity;
    for (const r of rings) for (let k = 1; k < r.length; k += 1) d = Math.min(d, segDist2(p, r[k - 1], r[k]));
    if (d > far) { far = d; best = p; }
  }
  return best || rings[0][0];
}

function main() {
  const [salFile, lgaFile] = process.argv.slice(2);
  if (!salFile || !lgaFile) { console.error('Usage: node scripts/build-wa-suburb-map.js sal.geojson lga.geojson'); process.exit(1); }
  const councils = JSON.parse(fs.readFileSync(lgaFile, 'utf8')).features.filter((f) => f.geometry).map((f) => {
    const rings = polygonsOf(f.geometry).flat().map((r) => r.map(project));
    return { name: f.properties.LGA_NAME_2021.trim(), rings, box: box(rings) };
  });
  const areas = JSON.parse(fs.readFileSync(salFile, 'utf8')).features.filter((f) => f.geometry).map((f) => ({
    code: f.properties.SAL_CODE_2021,
    name: f.properties.SAL_NAME_2021.replace(/ \(WA\)$/, '').trim(),
    rings: polygonsOf(f.geometry).flat().map((r) => r.slice(0, -1)),
  })).sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));

  // Where three areas meet, or a shared edge starts or ends, an arc must end.
  const key = (p) => `${p[0]},${p[1]}`;
  const beside = new Map(), split = new Set(), uses = new Map();
  for (const a of areas) for (const r of a.rings) r.forEach((p, i) => {
    const k = key(p), pair = [key(r[(i + r.length - 1) % r.length]), key(r[(i + 1) % r.length])].sort().join('|');
    if (!beside.has(k)) beside.set(k, pair); else if (beside.get(k) !== pair) split.add(k);
    uses.set(k, (uses.get(k) || 0) + 1);
  });
  for (const a of areas) for (const r of a.rings) r.forEach((p, i) => {
    if (uses.get(key(p)) !== uses.get(key(r[(i + 1) % r.length]))) { split.add(uses.get(key(p)) > uses.get(key(r[(i + 1) % r.length])) ? key(p) : key(r[(i + 1) % r.length])); }
  });

  const arcs = [], arcIds = new Map();
  for (const a of areas) {
    a.size = Math.max(...a.rings.map((r) => Math.abs(ringArea(r.map(project)))));
    a.refs = a.rings.map((r) => {
      let start = r.findIndex((p) => split.has(key(p)));
      // A whole ring shared by two areas has no natural end: start both at the same corner.
      if (start < 0) start = r.reduce((b, p, i) => (key(p) < key(r[b]) ? i : b), 0);
      const ring = [...r.slice(start), ...r.slice(0, start), r[start]];
      const refs = [];
      let cur = [ring[0]];
      for (let i = 1; i < ring.length; i += 1) {
        cur.push(ring[i]);
        if (i !== ring.length - 1 && !split.has(key(ring[i]))) continue;
        const fwd = cur.map(key).join(' '), back = cur.map(key).reverse().join(' ');
        if (arcIds.has(fwd)) { const id = arcIds.get(fwd); arcs[id].size = Math.min(arcs[id].size, a.size); arcs[id].uses += 1; refs.push(id); }
        else if (arcIds.has(back)) { const id = arcIds.get(back); arcs[id].size = Math.min(arcs[id].size, a.size); arcs[id].uses += 1; refs.push(~id); }
        else { arcIds.set(fwd, arcs.length); refs.push(arcs.length); arcs.push({ pts: cur.map(project), size: a.size, uses: 1 }); }
        cur = [ring[i]];
      }
      return refs;
    });
  }

  // Detail follows the size of the suburb: fine in the city, broad in the desert.
  for (const arc of arcs) arc.line = simplify(arc.pts, Math.max(1.2, Math.min(70, Math.sqrt(arc.size) * 0.011))).map(([x, y]) => [Math.round(x), Math.round(y)]);
  const follow = (refs) => refs.flatMap((id) => (id < 0 ? [...arcs[~id].line].reverse() : arcs[id].line));

  const used = new Map(), outArcs = [];
  const renumber = (id) => {
    const n = id < 0 ? ~id : id;
    if (!used.has(n)) { used.set(n, outArcs.length); let [px, py] = [0, 0]; outArcs.push(arcs[n].line.flatMap(([x, y]) => { const d = [x - px, y - py]; px = x; py = y; return d; })); }
    return id < 0 ? ~used.get(n) : used.get(n);
  };
  const suburbs = areas.map((a) => {
    // Specks of island and lake are left out. A ring shared with a neighbour never is.
    const kept = a.refs.filter((refs) => refs.some((id) => arcs[id < 0 ? ~id : id].uses > 1)
      || Math.abs(ringArea(follow(refs))) > Math.max(12, a.size * 0.0015) || a.refs.length === 1);
    const list = kept.length ? kept : [a.refs.reduce((b, r) => (Math.abs(ringArea(follow(r))) > Math.abs(ringArea(follow(b))) ? r : b))];
    const rings = list.map(follow), full = a.rings.map((r) => r.map(project)), b = box(full), hit = {};
    let n = 0;
    for (let i = 0.5; i < 20; i += 1) for (let j = 0.5; j < 20; j += 1) {
      const p = [b[0] + ((b[2] - b[0]) * i) / 20, b[1] + ((b[3] - b[1]) * j) / 20];
      if (!inArea(p, full)) continue;
      n += 1;
      const c = councils.find((x) => p[0] >= x.box[0] && p[0] <= x.box[2] && p[1] >= x.box[1] && p[1] <= x.box[3] && inArea(p, x.rings));
      if (c) hit[c.name] = (hit[c.name] || 0) + 1;
    }
    const inside = Object.entries(hit).sort((x, y) => y[1] - x[1]);
    // A sliver across a council line is a drawing difference, not a second council.
    const council = inside.filter(([, c], i) => i === 0 || c / n >= 0.1).map(([c]) => c);
    if (!council.length) throw new Error(`No council found for ${a.name}`);
    return { code: a.code, name: a.name, council, region: regionOf(council[0]), rings: list.map((r) => r.map(renumber)), at: labelPoint(rings).map(Math.round), box: box(rings).map(Math.round) };
  });

  const all = suburbs.reduce((b, s) => [Math.min(b[0], s.box[0]), Math.min(b[1], s.box[1]), Math.max(b[2], s.box[2]), Math.max(b[3], s.box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  const regions = Object.fromEntries(Object.entries(REGIONS).map(([k, [label]]) => [k, label]));
  fs.writeFileSync(OUT_MAP, `${JSON.stringify({ source: SOURCE, box: all, regions, arcs: outArcs,
    suburbs: suburbs.map((s) => [s.code, s.name, s.council, s.region, s.at, s.box, s.rings]) })}\n`);
  fs.mkdirSync(path.dirname(OUT_NAMES), { recursive: true });
  fs.writeFileSync(OUT_NAMES, `{"source":${JSON.stringify(SOURCE)},"format":"[code, name, councils, region]","suburbs":[\n${
    suburbs.map((s) => JSON.stringify([s.code, s.name, s.council, s.region])).join(',\n')}\n]}\n`);
  console.log(`${suburbs.length} suburbs, ${outArcs.length} edges, ${outArcs.reduce((n, a) => n + a.length / 2, 0)} points, shared edges ${arcs.filter((a) => a.uses === 2).length}`);
}

main();
