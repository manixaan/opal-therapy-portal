/* ═══════════════════════════════════════════════════════════════════════════
   REFERRAL MAP — every WA suburb, drawn like the map on Opal's website.

   One global (window.ReferralMap), no library, no key and no outside request:
   the shapes are a file this portal serves (see scripts/build-wa-suburb-map.js).

   The map only draws and reports. What is chosen, and what the numbers mean,
   belong to referrals.js. Every choice here can also be made from the suburb
   search beside it, which is the way in for a keyboard or a screen reader.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

(function (global) {

  // ── Pure helpers (exported for node tests) ─────────────────────────────────

  /** The file → suburbs with real outlines. Shared edges are stored once. */
  function decode(raw) {
    var arcs = raw.arcs.map(function (a) {
      var x = 0, y = 0, out = [];
      for (var i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; out.push([x, y]); }
      return out;
    });
    var owners = {}, list = raw.suburbs.map(function (s) {
      s[6].forEach(function (r) { r.forEach(function (i) { var n = i < 0 ? ~i : i; (owners[n] = owners[n] || []).push([s[3], s[2][0]]); }); });
      return { code: s[0], name: s[1], councils: s[2], region: s[3], at: s[4], box: s[5], rings: s[6] };
    });
    var byCode = {}, councils = {};
    list.forEach(function (s) { byCode[s.code] = s; s.councils.forEach(function (c) { (councils[c] = councils[c] || []).push(s.code); }); });
    // Edges between two regions, and the coast; then edges between two councils.
    var edges = function (i) { return Object.keys(owners).filter(function (n) { return owners[n].length === 1 || owners[n][0][i] !== owners[n][1][i]; }).map(Number); };
    var borders = edges(0), lines = edges(1), areas = {};
    list.forEach(function (s) {
      var a = areas[s.councils[0]] = areas[s.councils[0]] || { name: s.councils[0], region: s.region, codes: [], box: [1e9, 1e9, -1e9, -1e9], sizes: [] };
      a.codes.push(s.code); a.sizes.push(Math.sqrt((s.box[2] - s.box[0]) * (s.box[3] - s.box[1])));
      a.box = [Math.min(a.box[0], s.box[0]), Math.min(a.box[1], s.box[1]), Math.max(a.box[2], s.box[2]), Math.max(a.box[3], s.box[3])];
    });
    Object.keys(areas).forEach(function (n) {
      var a = areas[n], mx = (a.box[0] + a.box[2]) / 2, my = (a.box[1] + a.box[3]) / 2, far = function (s) { return Math.hypot(s.at[0] - mx, s.at[1] - my); };
      a.usual = a.sizes.sort(function (x, y) { return x - y; })[a.sizes.length >> 1];
      a.at = a.codes.map(function (c) { return byCode[c]; }).sort(function (x, y) { return far(x) - far(y); })[0].at;
    });
    return { arcs: arcs, list: list, byCode: byCode, councils: councils, areas: areas, borders: borders, lines: lines, regions: raw.regions, box: raw.box, source: raw.source };
  }

  function line(pts, first) { return (first ? 'M' : 'L') + pts.map(function (p) { return p[0] + ' ' + p[1]; }).join('L'); }
  function ringPath(data, rings) {
    return rings.map(function (r) {
      return r.map(function (i, k) { var a = i < 0 ? data.arcs[~i].slice().reverse() : data.arcs[i]; return line(k ? a.slice(1) : a, !k); }).join('') + 'Z';
    }).join('');
  }
  /** The outside edge of everything chosen, so ten neighbours read as one patch. */
  function outline(data, codes) {
    var n = {};
    codes.forEach(function (c) { var s = data.byCode[c]; if (s) s.rings.forEach(function (r) { r.forEach(function (i) { i = i < 0 ? ~i : i; n[i] = (n[i] || 0) + 1; }); }); });
    return Object.keys(n).filter(function (i) { return n[i] === 1; }).map(function (i) { return line(data.arcs[i], true); }).join('');
  }

  var fold = function (v) { return String(v || '').toLowerCase().replace(/\bmt\b/g, 'mount').replace(/[^a-z ]+/g, '').replace(/\s+/g, ' ').trim(); };
  /** Suburbs then council areas. A name that starts with the words comes before one that contains them. */
  function search(data, words, max) {
    var q = fold(words);
    if (!q) return [];
    var rank = function (name) { var n = fold(name); return n === q ? 0 : n.indexOf(q) === 0 ? 1 : (' ' + n).indexOf(' ' + q) >= 0 ? 2 : n.indexOf(q) >= 0 && q.length > 2 ? 3 : 9; };
    var pick = function (list, top) {
      return list.filter(function (x) { return x.rank < 9; }).sort(function (a, b) { return a.rank - b.rank || a.name.localeCompare(b.name); }).slice(0, top);
    };
    return pick(data.list.map(function (s) { return { kind: 'suburb', name: s.name, codes: [s.code], hint: s.councils.join(' and ') + ' · ' + data.regions[s.region], rank: rank(s.name) }; }), max || 8)
      .concat(pick(Object.keys(data.councils).map(function (c) { return { kind: 'council', name: c, codes: data.councils[c], hint: 'Council area, all ' + data.councils[c].length + ' suburbs', rank: rank(c) }; }), 3));
  }

  /**
   * A council opens into its suburbs once most are big enough to name and press.
   * Until then it is one place with one name.
   */
  function isOpen(area, k) {
    return area.codes.length === 1 || area.usual * k >= 34;
  }

  /** What one suburb or council holds, in words. */
  /**
   * The portal's broad areas, roughly: the middle, then half the width and
   * height, in map units of about 10 m. Round on purpose. A broad area has no
   * agreed edge, so it must never look like a list of suburbs.
   */
  var ZONES = {
    north_of_river: [29900, 196700, 2000, 2500], south_of_river: [30300, 201500, 2100, 2200], central_perth: [30150, 199180, 380, 380],
    peel: [32800, 207000, 4200, 4600], wheatbelt: [52000, 196000, 20000, 21000], south_west: [31500, 221000, 9500, 9500], goldfields: [107000, 160000, 46000, 46000],
    mid_west: [55000, 135000, 45000, 40000], pilbara: [85000, 87000, 65000, 20000], albany: [50008, 235000, 3000, 3000],
    kununurra: [158097, 22475, 3000, 3000], halls_creek: [146292, 49396, 3000, 3000], derby: [107006, 40922, 3000, 3000], broome: [92848, 46684, 3000, 3000], fitzroy_crossing: [125722, 48947, 3000, 3000] };
  var PERTH = ['north_of_river', 'south_of_river', 'central_perth'];
  /** [{ key, label }] → the circles to draw. All three parts of Perth are one. An area with no place here is left to the words, never guessed. */
  function zonesOf(areas) {
    var list = (areas || []).filter(function (a) { return ZONES[a.key]; }), has = function (k) { return list.some(function (a) { return a.key === k; }); };
    var out = list.map(function (a) { return { key: a.key, label: a.label, at: ZONES[a.key] }; });
    if (!PERTH.every(has)) return out;
    return [{ key: 'perth_metro', label: 'Perth metro', at: [30000, 199000, 2600, 5000] }].concat(out.filter(function (z) { return PERTH.indexOf(z.key) < 0; }));
  }
  function describe(name, cover, office) {
    var parts = [], c = cover || [0, 0], o = office || [0, 0];
    if (c[0]) parts.push(c[0] + (c[0] === 1 ? ' covers it' : ' cover it'));
    if (c[1]) parts.push(c[1] + ' to check');
    if (o[0] + o[1]) parts.push((o[0] + o[1]) + (o[0] + o[1] === 1 ? ' office here' : ' offices here') + (o[1] ? ' (' + o[1] + ' to check)' : ''));
    return { name: name, text: parts.join(' · ') || 'Nobody recorded here' };
  }

  var api = { decode: decode, search: search, outline: outline, describe: describe, isOpen: isOpen, zonesOf: zonesOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  // ── The file, read once ────────────────────────────────────────────────────

  var FILE = '/referral-suburbs.json?v=1', waiting = null;
  function load() {
    if (!waiting) {
      waiting = fetch(FILE).then(function (r) { if (!r.ok) throw new Error('map ' + r.status); return r.json(); }).then(decode);
      waiting.catch(function () { waiting = null; }); // the next look tries again
    }
    return waiting;
  }

  // ── The map ────────────────────────────────────────────────────────────────

  var NS = 'http://www.w3.org/2000/svg';
  // The towns named on the website's map.
  var TOWNS = { Perth: 2, Broome: 1, Kununurra: 1, Derby: 1, 'Halls Creek': 1, 'Fitzroy Crossing': 0, Wyndham: 0, 'Port Hedland': 0, Karratha: 0, Newman: 0, Exmouth: 0, Carnarvon: 0, Meekatharra: 0, Geraldton: 0, Northam: 0, Kalgoorlie: 0, Bunbury: 0, Albany: 0, Esperance: 0 };

  function node(tag, attrs, parent) {
    var el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(el);
    return el;
  }
  var ruler = document.createElement('canvas').getContext('2d');
  function widthOf(text, size, spacing) { ruler.font = '700 ' + size + 'px Inter, system-ui, sans-serif'; return ruler.measureText(text).width + text.length * (spacing || 0); }

  function create(on) {
    var el = document.createElement('div');
    el.className = 'rm';
    el.innerHTML = '<div class="rm-tools"><button type="button" data-z="in" aria-label="Zoom in" title="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out" title="Zoom out">−</button></div>'
      + '<div class="rm-jump"><button type="button" data-z="all">All of WA</button><button type="button" data-z="perth">Perth</button></div>'
      + '<div class="rm-bar" hidden></div><div class="rm-tip" hidden></div><div class="rm-note" hidden></div>';
    var svg = node('svg', { id: 'rm-svg', class: 'rm-svg', tabindex: '0', role: 'group', 'aria-label': 'Map of Western Australia by suburb. It shows councils first, and their suburbs closer in. Arrow keys move it, plus and minus zoom. To choose a suburb with the keyboard, use the suburb search.' });
    el.insertBefore(svg, el.firstChild);
    var tip = el.querySelector('.rm-tip'), note = el.querySelector('.rm-note'), bar = el.querySelector('.rm-bar');
    var world = node('g', {}, svg), top = node('g', { class: 'rm-top' }, svg);
    var data = null, paths = {}, ring, glow, hover, halo, sure, check, areas, circles = [], opened = {}, size = [0, 0], view = null, before = null, frame = 0, anim = 0;
    var state = { selected: [], counts: null, basis: 'coverage', company: null };

    function build(d) {
      data = d;
      halo = node('path', { class: 'rm-halo', d: '' }, world);
      var land = node('g', {}, world);
      d.list.forEach(function (s) { paths[s.code] = node('path', { d: ringPath(d, s.rings), 'data-c': s.code, class: 'rm-s rm-' + s.region }, land); });
      areas = node('g', { class: 'rm-zones' }, world);
      sure = node('path', { class: 'rm-sure' }, world); check = node('path', { class: 'rm-check' }, world);
      node('path', { class: 'rm-council', d: d.lines.map(function (i) { return line(d.arcs[i], true); }).join('') }, world);
      node('path', { class: 'rm-border', d: d.borders.map(function (i) { return line(d.arcs[i], true); }).join('') }, world);
      glow = node('path', { class: 'rm-glow' }, world); ring = node('path', { class: 'rm-ring' }, world); hover = node('path', { class: 'rm-hover' }, world);
      halo.setAttribute('d', d.borders.map(function (i) { return line(d.arcs[i], true); }).join(''));
      measure(); paint();
    }

    // ── View ─────────────────────────────────────────────────────────────────

    function fitK() { return Math.min(size[0] / (data.box[2] - data.box[0]), size[1] / (data.box[3] - data.box[1])) * 0.94; }
    function fitTo(b, pad) {
      if (!(b[2] >= b[0] && b[3] >= b[1])) return view; // a box round nothing: stay, never fly off the map
      var k = Math.min(size[0] / Math.max(1, b[2] - b[0]), size[1] / Math.max(1, b[3] - b[1])) * (pad || 0.9);
      return clamp({ k: k, x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 });
    }
    /** x and y are the place at the middle of the view. */
    function clamp(v) {
      var k = Math.max(fitK(), Math.min(2.4, v.k)), hw = size[0] / 2 / k, hh = size[1] / 2 / k;
      var hold = function (at, lo, hi, half) { return hi - lo <= half * 2 ? (lo + hi) / 2 : Math.max(lo + half * 0.5, Math.min(hi - half * 0.5, at)); };
      return { k: k, x: hold(v.x, data.box[0], data.box[2], hw), y: hold(v.y, data.box[1], data.box[3], hh) };
    }
    /** Any movement puts the label away: it belonged to what was under the pointer. */
    function show(v) { tipFor(null); view = clamp(v); if (!frame) frame = requestAnimationFrame(function () { frame = 0; draw(); }); }
    function still() { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) || document.hidden; }
    function glide(to) {
      if (!view) return;
      cancelAnimationFrame(anim);
      to = clamp(to);
      if (still()) { show(to); return; }
      var from = view, began = performance.now(), zoom = Math.log(to.k / from.k);
      (function step(now) {
        var t = Math.max(0, Math.min(1, (now - began) / 420)), e = 1 - Math.pow(1 - t, 3), k = from.k * Math.exp(zoom * e);
        // Move at the pace of the zoom, so the target stays in sight.
        var m = Math.abs(zoom) < 0.01 ? e : (1 / from.k - 1 / k) / (1 / from.k - 1 / to.k);
        show({ k: k, x: from.x + (to.x - from.x) * m, y: from.y + (to.y - from.y) * m });
        if (t < 1) anim = requestAnimationFrame(step);
      })(began);
    }
    /**
     * A longer trip: out, across and in again, so it is clear where the place is.
     * The path is van Wijk and Nuij's "smooth and efficient zooming and panning".
     */
    function fly(to) {
      if (!view) return;
      cancelAnimationFrame(anim);
      to = clamp(to);
      if (still()) { show(to); return; }
      var r = 1.3, from = view, w0 = size[0] / from.k, w1 = size[0] / to.k, dx = to.x - from.x, dy = to.y - from.y, d2 = dx * dx + dy * dy, d = Math.sqrt(d2), path, S;
      if (d < w1 * 1e-3) { S = Math.log(w1 / w0) / r; path = function (s) { return [0, w0 * Math.exp(r * s)]; }; }
      else {
        var b0 = (w1 * w1 - w0 * w0 + Math.pow(r, 4) * d2) / (2 * w0 * r * r * d), b1 = (w1 * w1 - w0 * w0 - Math.pow(r, 4) * d2) / (2 * w1 * r * r * d);
        var r0 = -Math.asinh(b0), r1 = -Math.asinh(b1);
        S = (r1 - r0) / r;
        path = function (s) { return [w0 / (r * r * d) * (Math.cosh(r0) * Math.tanh(r * s + r0) - Math.sinh(r0)), w0 * Math.cosh(r0) / Math.cosh(r * s + r0)]; };
      }
      var began = performance.now(), ms = Math.max(450, Math.min(1300, Math.abs(S) * 380));
      (function step(now) {
        var t = Math.max(0, Math.min(1, (now - began) / ms)), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(2 - 2 * t, 3) / 2, at = path(S * e);
        show(t < 1 ? { k: size[0] / at[1], x: from.x + dx * at[0], y: from.y + dy * at[0] } : to);
        if (t < 1) anim = requestAnimationFrame(step);
      })(began);
    }
    function toWorld(px, py) { return [view.x + (px - size[0] / 2) / view.k, view.y + (py - size[1] / 2) / view.k]; }
    function zoomAt(px, py, by, smooth) {
      var w = toWorld(px, py), k = Math.max(fitK(), Math.min(2.4, view.k * by));
      (smooth ? glide : show)({ k: k, x: w[0] - (px - size[0] / 2) / k, y: w[1] - (py - size[1] / 2) / k });
    }
    function measure() {
      var w = el.clientWidth, h = el.clientHeight;
      if (!w || !h || !data) return;
      var first = !view, whole = view && view.k <= fitK() * 1.01;
      if (w === size[0] && h === size[1] && !first) return;
      size = [w, h];
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      show(first || whole ? { k: 0, x: 0, y: 0 } : view);
    }
    var watch = new ResizeObserver(measure);
    watch.observe(el);

    // ── Drawing ──────────────────────────────────────────────────────────────

    function countsFor(kind) { return (state.counts && state.counts[kind]) || { suburbs: {}, councils: {}, regions: {} }; }

    function shapes(codes) { return codes.map(function (c) { return paths[c] ? paths[c].getAttribute('d') : ''; }).join(''); }
    /** One company, everywhere it works. Suburbs are drawn as they are; a broad area is only a soft dashed circle. */
    function light() {
      var c = state.company;
      el.classList.toggle('has-company', !!c);
      sure.setAttribute('d', c ? shapes(c.sure) : ''); check.setAttribute('d', c ? shapes(c.check) : '');
      circles = c ? zonesOf(c.areas) : [];
      areas.replaceChildren();
      circles.forEach(function (z) { z.el = node('ellipse', { class: 'rm-zone', cx: z.at[0], cy: z.at[1] }, areas); });
    }

    /** Colours. Only when the numbers or the choice change, never while moving. */
    function paint() {
      if (!data) return;
      var here = countsFor(state.basis).suburbs, chosen = {};
      state.selected.forEach(function (c) { chosen[c] = 1; });
      el.classList.toggle('is-office', state.basis === 'office');
      data.list.forEach(function (s) {
        var n = here[s.code];
        paths[s.code].setAttribute('class', 'rm-s rm-' + s.region + (n && n[0] ? ' has' : n ? ' maybe' : '') + (chosen[s.code] ? ' is-on' : '') + (opened[s.councils[0]] === false ? ' is-shut' : ''));
      });
      light();
      var d = outline(data, state.selected);
      ring.setAttribute('d', d); glow.setAttribute('d', d);
      if (view) draw();
    }

    function draw() {
      if (!view || !data) return;
      var k = view.k, ox = size[0] / 2 - view.x * k, oy = size[1] / 2 - view.y * k, far = k < fitK() * 3.2;
      world.setAttribute('transform', 'translate(' + ox + ' ' + oy + ') scale(' + k + ')');
      halo.style.display = k < fitK() * 2 ? '' : 'none';
      el.classList.toggle('is-near', !far);
      Object.keys(data.areas).forEach(function (n) {
        var is = k > fitK() * 1.3 && isOpen(data.areas[n], k); // the whole state is councils only
        if (opened[n] === is) return;
        opened[n] = is;
        data.areas[n].codes.forEach(function (c) { paths[c].classList.toggle('is-shut', !is); });
      });
      var taken = [], out = document.createDocumentFragment();
      var at = function (p) { return [p[0] * k + ox, p[1] * k + oy]; };
      var free = function (b, force) {
        if (b[2] < 0 || b[3] < 0 || b[0] > size[0] || b[1] > size[1]) return false;
        if (!force && taken.some(function (t) { return b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]; })) return false;
        taken.push(b);
        return true;
      };
      taken.push([size[0] - 48, 0, size[0], 88], [0, 0, 168, 42]); // the buttons

      // A town's circle never shrinks to nothing, and its label says what it is.
      circles.forEach(function (z) {
        z.el.setAttribute('rx', Math.max(z.at[2], 15 / k)); z.el.setAttribute('ry', Math.max(z.at[3], 15 / k));
        var p = at(z.at), w = Math.max(widthOf(z.label, 13), widthOf('broad area, not exact', 11)), half = w / 2 + 6, r = Math.max(z.at[3] * k, 15);
        var spot = [0, -r - 20, r + 20].find(function (d) { return (d || r > 26) && free([p[0] - half, p[1] + d - 17, p[0] + half, p[1] + d + 17]); });
        if (spot === undefined) return;
        var g = node('g', { class: 'rm-zone-name', transform: 'translate(' + Math.max(half, Math.min(size[0] - half, p[0])) + ' ' + (p[1] + spot) + ')' }, out);
        node('text', { y: -2, 'font-size': 13 }, g).textContent = z.label;
        node('text', { y: 12, 'font-size': 11, class: 'is-soft' }, g).textContent = 'broad area, not exact';
      });
      if (far) sea(out, at);
      if (far && !state.company) {
        // Regions with contacts get their label first, nudged up or down when it is tight.
        var held = countsFor(state.basis).regions, many = function (r) { return held[r] ? held[r][0] + held[r][1] : 0; };
        Object.keys(data.regions).sort(function (a, b) { return many(b) - many(a); }).forEach(function (r) {
          var c = held[r], n = c ? c[0] + c[1] : 0, label = data.regions[r].toUpperCase(), w = widthOf(label, 10.5, 1.3) + 18 + (n ? 20 : 0), p = at(pillAt(r));
          var x = Math.max(4, Math.min(size[0] - w - 4, p[0] - w / 2)), y = p[1] - 11;
          var up = [0, 26, -26, 52].find(function (d) { return free([x, y + d - 2, x + w, y + d + 24]); });
          if (up === undefined) return;
          y += up;
          var g = node('g', { class: 'rm-pill' + (n ? ' has' : ''), 'data-r': r, transform: 'translate(' + x + ' ' + y + ')' }, out);
          node('rect', { width: w, height: 22, rx: 11 }, g);
          node('text', { x: 9, y: 15 }, g).textContent = label;
          if (n) { node('circle', { cx: w - 13, cy: 11, r: 8 }, g); node('text', { class: 'rm-n', x: w - 13, y: 14.5 }, g).textContent = n; }
        });
      }

      var here = countsFor(state.basis).suburbs, chosen = {};
      state.selected.forEach(function (c) { chosen[c] = 1; });
      var lit = {};
      if (state.company) state.company.sure.concat(state.company.check).forEach(function (c) { lit[c] = 1; });
      // A company's small suburbs still show from far out, as a dot each.
      if (state.company) [['sure', 'rm-spark'], ['check', 'rm-spark maybe']].forEach(function (x) {
        state.company[x[0]].forEach(function (c) {
          var s = data.byCode[c], p = s && at(s.at);
          if (!s || p[0] < 0 || p[1] < 0 || p[0] > size[0] || p[1] > size[1]) return;
          if (Math.min(s.box[2] - s.box[0], s.box[3] - s.box[1]) * k < 14) node('circle', { class: x[1], cx: p[0], cy: p[1], r: 6.5 }, out);
        });
      });

      // Councils that are still closed: one name and one number each.
      var perCouncil = countsFor(state.basis).councils || {}, named = {};
      if (k > fitK() * 1.3) Object.keys(data.areas).map(function (n) { return data.areas[n]; }).filter(function (a) { return !opened[a.name]; }).sort(function (a, b) {
        return (perCouncil[b.name] ? 1e9 : 0) - (perCouncil[a.name] ? 1e9 : 0) || (b.box[2] - b.box[0]) - (a.box[2] - a.box[0]);
      }).forEach(function (a) {
        var p = at(a.at), n = !state.company && perCouncil[a.name], w = widthOf(a.name, 12), total = w + (n ? 24 : 0), x = p[0] - total / 2;
        if (!n && (a.box[2] - a.box[0]) * k < w * 0.7) return;
        if (!free([x - 2, p[1] - 11, x + total + 2, p[1] + 11])) return;
        named[a.name] = 1;
        var g = node('g', { class: 'rm-area', transform: 'translate(' + x + ' ' + p[1] + ')' }, out);
        if (n) { node('circle', { class: 'rm-badge' + (n[0] ? '' : ' maybe'), cx: 10, cy: 0, r: 9.5 }, g); node('text', { class: 'rm-n' + (n[0] ? '' : ' maybe'), x: 10, y: 3.8 }, g).textContent = n[0] ? n[0] + n[1] : n[1] + '?'; }
        node('text', { class: 'rm-name', x: n ? 24 : 0, y: 4, 'font-size': 12 }, g).textContent = a.name;
      });

      var seen = data.list.filter(function (s) { var a = at([s.box[0], s.box[1]]), b = at([s.box[2], s.box[3]]); s._w = Math.min(b[0] - a[0], (b[1] - a[1]) * 1.6); return b[0] > 0 && b[1] > 0 && a[0] < size[0] && a[1] < size[1]; });
      var weight = function (s) { return (lit[s.code] ? 2e6 : 0) + (chosen[s.code] ? 1e6 : 0) + (here[s.code] ? 1e5 : 0) + (TOWNS[s.name] !== undefined ? 5e4 + TOWNS[s.name] * 1e4 : 0) + Math.min(9000, s._w * 10); };
      seen.sort(function (a, b) { return weight(b) - weight(a); }).slice(0, far ? 90 : 420).forEach(function (s) {
        // While its council is closed a town is one dot: the council or region carries the number.
        var city = (far || !opened[s.councils[0]]) && !chosen[s.code];
        var p = at(s.at), n = !city && here[s.code], town = TOWNS[s.name] !== undefined, chosenOne = chosen[s.code];
        var big = town && TOWNS[s.name], text = Math.min(13, big || chosenOne ? 13 : 11.5), w = widthOf(s.name, text);
        var shut = !opened[s.councils[0]];
        if (named[s.name] || (shut && !chosenOne && !lit[s.code] && !(far && town))) return;
        // While one company is lit, only its own suburbs are named beside the towns.
        if (state.company) n = null;
        var fits = s._w > w * 0.86 || town && far || chosenOne || lit[s.code] || n;
        if (!fits) return;
        // Number or dot at the place itself, name under it.
        var r = n ? 10 : lit[s.code] ? 7 : town && far ? 4 : 0;
        if (r && !free([p[0] - r, p[1] - r, p[0] + r, p[1] + r])) return;
        var g = node('g', { class: 'rm-place' + (chosenOne ? ' is-on' : '') + (big || lit[s.code] ? ' is-big' : ''), transform: 'translate(' + p[0] + ' ' + p[1] + ')' }, out);
        if (n) {
          node('circle', { class: 'rm-badge' + (n[0] ? '' : ' maybe'), cx: 0, cy: 0, r: 9.5 }, g);
          node('text', { class: 'rm-n' + (n[0] ? '' : ' maybe'), x: 0, y: 3.8 }, g).textContent = n[0] ? n[0] + n[1] : n[1] + '?';
        } else if (r && !lit[s.code]) node('circle', { class: 'rm-dot', r: big ? 4 : 2.6 }, g);
        var spots = r ? [[0, r + 11, 'middle', -w / 2], [r + 5, 4, 'start', 0], [-r - 5, 4, 'end', -w]] : [[0, 4, 'middle', -w / 2]];
        for (var i = 0; i < spots.length; i += 1) {
          var t = spots[i], x0 = p[0] + t[0] + t[3];
          if (x0 < 2 || x0 + w > size[0] - 2 || !free([x0 - 2, p[1] + t[1] - 11, x0 + w + 2, p[1] + t[1] + 3])) continue;
          node('text', { class: 'rm-name', x: t[0], y: t[1], 'text-anchor': t[2], 'font-size': text }, g).textContent = s.name;
          break;
        }
      });
      top.replaceChildren(out);
    }

    /** The same open spots the website uses, off the towns. */
    var PILLS = { east_kimberley: [140000, 62000], west_kimberley: [80000, 24000], pilbara: [98000, 83000], mid_west: [50000, 112000], goldfields: [112000, 131000], south_coast: [104000, 212000], peel: [12000, 211000], south_west: [12000, 224000], perth_metro: [12000, 198000], wheatbelt: [60000, 187000] };
    function pillAt(r) { return PILLS[r]; }

    function sea(out, at) {
      var p = at([24000, 40000]);
      node('text', { class: 'rm-sea', x: p[0], y: p[1] }, out).textContent = 'INDIAN OCEAN';
      [[36000, 22000], [20000, 66000], [9000, 150000], [68000, 232000]].forEach(function (w) {
        var q = at(w);
        node('path', { class: 'rm-wave', transform: 'translate(' + q[0] + ' ' + q[1] + ')', d: 'M0 0q6-6 12 0t12 0M8 8q6-6 12 0t12 0' }, out);
      });
    }

    function regionBox(r) {
      return data.list.filter(function (s) { return s.region === r; }).reduce(function (b, s) { return [Math.min(b[0], s.box[0]), Math.min(b[1], s.box[1]), Math.max(b[2], s.box[2]), Math.max(b[3], s.box[3])]; }, [1e9, 1e9, -1e9, -1e9]);
    }
    /** The city's councils: from the coast to the hills, without Rottnest and the far edges. */
    function perth() { return fitTo(boxOf(['Burns Beach', 'Kwinana Beach', 'Parkerville'].map(function (n) { var s = data.list.find(function (x) { return x.name === n; }); return s && s.code; }).filter(Boolean)), 0.98); }
    function boxOf(codes) {
      return codes.map(function (c) { return data.byCode[c]; }).filter(Boolean).reduce(function (b, s) { return [Math.min(b[0], s.box[0]), Math.min(b[1], s.box[1]), Math.max(b[2], s.box[2]), Math.max(b[3], s.box[3])]; }, [1e9, 1e9, -1e9, -1e9]);
    }

    // ── One company ──────────────────────────────────────────────────────────

    /**
     * Where it works: every suburb it is recorded as covering and every broad
     * area. Never its office. Null, and the map stays put, when neither is known.
     */
    function placeOf(c) {
      var codes = c.sure.concat(c.check).filter(function (x) { return data.byCode[x]; }), zones = zonesOf(c.areas);
      if (!codes.length && !zones.length) return null;
      var b = zones.reduce(function (o, z) { var a = z.at; return [Math.min(o[0], a[0] - a[2]), Math.min(o[1], a[1] - a[3]), Math.max(o[2], a[0] + a[2]), Math.max(o[3], a[1] + a[3])]; }, boxOf(codes));
      var one = codes.length === 1 && !zones.length, v = fitTo(b, one ? 0.3 : zones.length ? 0.7 : 0.78);
      if (!one) return v;
      // Close enough that the suburb is drawn, not only its council.
      var a = data.areas[data.byCode[codes[0]].councils[0]];
      return isOpen(a, v.k) ? v : { k: 34.5 / a.usual, x: v.x, y: v.y };
    }

    // ── Hands ────────────────────────────────────────────────────────────────

    var fingers = {}, drag = null, noteTimer;
    function place(e) { var b = svg.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
    function hint(text) { note.textContent = text; note.hidden = false; clearTimeout(noteTimer); noteTimer = setTimeout(function () { note.hidden = true; }, 1400); }
    function tipFor(code, p) {
      if (!code) { tip.hidden = true; hover.removeAttribute('d'); hover._c = null; return; }
      var s = data.byCode[code], area = data.areas[s.councils[0]], shut = !opened[area.name], level = shut ? 'councils' : 'suburbs', key = shut ? area.name : code;
      var t = describe(shut ? area.name + ' council' : s.name, state.basis === 'coverage' && countsFor('coverage')[level][key], state.basis === 'office' && countsFor('office')[level][key]);
      if (shut) t.text += ' · press to see its ' + area.codes.length + ' suburbs';
      if (hover._c !== key) { hover._c = key; hover.setAttribute('d', shut ? outline(data, area.codes) : paths[code].getAttribute('d')); tip.innerHTML = '<b></b><span></span>'; tip.firstChild.textContent = t.name; tip.lastChild.textContent = t.text; }
      tip.hidden = false;
      tip.style.left = Math.max(6, Math.min(size[0] - tip.offsetWidth - 6, p[0] + 14)) + 'px';
      tip.style.top = (p[1] + 18 + tip.offsetHeight > size[1] ? p[1] - tip.offsetHeight - 10 : p[1] + 18) + 'px';
    }

    svg.addEventListener('pointerdown', function (e) {
      if (!view || e.button) return;
      cancelAnimationFrame(anim); before = null;
      fingers[e.pointerId] = place(e);
      drag = { from: place(e), view: view, moved: Object.keys(fingers).length > 1, target: e.target, gap: 0 };
      var two = Object.keys(fingers).map(function (k) { return fingers[k]; });
      if (two.length === 2) { drag.gap = Math.hypot(two[0][0] - two[1][0], two[0][1] - two[1][1]); drag.from = [(two[0][0] + two[1][0]) / 2, (two[0][1] + two[1][1]) / 2]; drag.world = toWorld(drag.from[0], drag.from[1]); }
    });
    svg.addEventListener('pointermove', function (e) {
      if (!view) return;
      var p = place(e);
      if (!fingers[e.pointerId]) { var c = e.target.getAttribute && e.target.getAttribute('data-c'); if (e.pointerType === 'mouse') tipFor(c, p); return; }
      fingers[e.pointerId] = p;
      var two = Object.keys(fingers).map(function (k) { return fingers[k]; });
      if (two.length === 2 && drag.gap) {
        var mid = [(two[0][0] + two[1][0]) / 2, (two[0][1] + two[1][1]) / 2], k = Math.max(fitK(), Math.min(2.4, drag.view.k * Math.hypot(two[0][0] - two[1][0], two[0][1] - two[1][1]) / drag.gap));
        show({ k: k, x: drag.world[0] - (mid[0] - size[0] / 2) / k, y: drag.world[1] - (mid[1] - size[1] / 2) / k });
        return;
      }
      var dx = p[0] - drag.from[0], dy = p[1] - drag.from[1];
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      if (!drag.moved) { drag.moved = true; tipFor(null); el.classList.add('is-dragging'); try { svg.setPointerCapture(e.pointerId); } catch (x) { /* already gone */ } }
      show({ k: drag.view.k, x: drag.view.x - dx / drag.view.k, y: drag.view.y - dy / drag.view.k });
    });
    function lift(e) {
      var d = drag, mine = fingers[e.pointerId];
      delete fingers[e.pointerId];
      if (Object.keys(fingers).length) { drag = { from: fingers[Object.keys(fingers)[0]], view: view, moved: true, gap: 0 }; return; }
      drag = null; el.classList.remove('is-dragging');
      if (e.type !== 'pointerup' || !d || !mine || d.moved) return;
      var pill = d.target.closest('[data-r]'), code = d.target.getAttribute('data-c');
      if (pill) { bar.hidden = true; glide(pill.getAttribute('data-r') === 'perth_metro' ? perth() : fitTo(regionBox(pill.getAttribute('data-r')), 0.92)); return; }
      if (!code) return;
      var s = data.byCode[code], area = data.areas[s.councils[0]];
      if (opened[area.name]) { on.toggle(code); return; }
      // From the whole state a city council is a speck: go to the city first.
      if (Math.max(area.box[2] - area.box[0], area.box[3] - area.box[1]) * view.k < 24) { glide(area.region === 'perth_metro' ? perth() : fitTo(regionBox(area.region), 0.92)); return; }
      openCouncil(area);
    }
    ['pointerup', 'pointercancel'].forEach(function (t) { svg.addEventListener(t, lift); });
    svg.addEventListener('pointerleave', function (e) { tipFor(null); if (!drag || !drag.moved) { delete fingers[e.pointerId]; } });
    svg.addEventListener('wheel', function (e) {
      if (!view) return;
      // Plain scrolling belongs to the page. A pinch on a trackpad arrives with ctrlKey.
      if (!e.ctrlKey && !e.metaKey) { hint((/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl') + ' and scroll to zoom the map'); return; }
      e.preventDefault(); cancelAnimationFrame(anim); before = null; note.hidden = true;
      var p = place(e), by = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(p[0], p[1], Math.exp(-Math.max(-60, Math.min(60, by)) * 0.012));
    }, { passive: false });
    svg.addEventListener('keydown', function (e) {
      if (!view || e.metaKey || e.ctrlKey || e.altKey) return;
      before = null;
      var step = 70 / view.k, go = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (go) glide({ k: view.k, x: view.x + go[0], y: view.y + go[1] });
      else if (e.key === '+' || e.key === '=') button('in'); else if (e.key === '-') button('out'); else if (e.key === '0') button('all'); else return;
      e.preventDefault();
    });
    function openCouncil(a) {
      var v = fitTo(a.box, 0.9);
      // A council of many small suburbs may need to go closer than its own edges.
      glide(isOpen(a, v.k) ? v : { k: 34.5 / a.usual, x: a.at[0], y: a.at[1] });
      bar.innerHTML = '<span><b></b><span></span></span><button type="button" data-all></button><button type="button" data-shut aria-label="Close">×</button>';
      bar.querySelector('b').textContent = a.name; bar.querySelector('span span').textContent = ' council, ' + a.codes.length + (a.codes.length === 1 ? ' suburb' : ' suburbs');
      bar.querySelector('[data-all]').textContent = a.codes.length === 1 ? 'Choose it' : 'Choose all';
      bar._codes = a.codes; bar.hidden = false;
    }
    bar.addEventListener('click', function (e) { if (e.target.closest('[data-all]')) on.choose(bar._codes); if (e.target.closest('button')) { bar.hidden = true; svg.focus({ preventScroll: true }); } });
    function button(z) {
      if (!view) return;
      before = null;
      if (z === 'all' || z === 'perth') bar.hidden = true;
      if (z === 'all') glide({ k: 0, x: 0, y: 0 }); else if (z === 'perth') glide(perth());
      else zoomAt(size[0] / 2, size[1] / 2, z === 'in' ? 2 : 0.5, true);
    }
    el.addEventListener('click', function (e) { var b = e.target.closest('[data-z]'); if (b) button(b.getAttribute('data-z')); });

    load().then(build, function () { el.classList.add('is-broken'); note.textContent = 'The map could not be loaded. Refresh the page to try again. The filters still work.'; note.hidden = false; });

    return {
      el: el,
      set: function (next) { tipFor(null); Object.assign(state, next); paint(); }, // redrawn under a still pointer, no "leave" arrives
      /**
       * Light one company up, or none: { sure, check } as suburb codes, and
       * areas, its broad ones, as [{ key, label }]. With
       * `look` the map flies to it, and back again when it is let go, unless
       * the map has been moved by hand since.
       */
      company: function (c, look) {
        state.company = c;
        if (!data) return;
        light();
        if (look && c && view) {
          var to = placeOf(c);
          bar.hidden = true;
          if (to) { before = before || view; fly(to); }
          else if (before) { fly(before); before = null; } // nothing to show: not left on somebody else's area
        } else if (!c) {
          if (look && before) fly(before);
          before = null;
        }
        if (view) draw();
      },
      /** Bring these into view, when they are not already easy to see. */
      reveal: function (codes) {
        if (!view || !codes.length) return;
        var b = boxOf(codes), a = [(b[0] - view.x) * view.k + size[0] / 2, (b[1] - view.y) * view.k + size[1] / 2], z = [(b[2] - view.x) * view.k + size[0] / 2, (b[3] - view.y) * view.k + size[1] / 2];
        var ready = codes.every(function (c) { var x = data.byCode[c]; return !x || opened[x.councils[0]]; });
        if (ready && a[0] > 0 && a[1] > 44 && z[0] < size[0] && z[1] < size[1] && Math.max(z[0] - a[0], z[1] - a[1]) > 40) return;
        glide(fitTo(b, codes.length > 1 ? 0.8 : 0.35));
      },
    };
  }

  global.ReferralMap = Object.assign({ load: load, create: create }, api);
})(typeof window !== 'undefined' ? window : globalThis);
