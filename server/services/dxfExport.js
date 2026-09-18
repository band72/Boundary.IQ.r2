import fs from 'fs';
import path from 'path';
import * as bp from './Scripting/bearingParser.js';
import { createChildLogger } from '../logger.js';

const log = createChildLogger('dxfExport');

// Supported output formats. R12 (AC1009) is the maximally-compatible default;
// R2000 (AC1015) preserves mixed-case / long layer names and emits LWPOLYLINE.
export const DXF_VERSIONS = { R12: 'AC1009', R2000: 'AC1015' };

function normalizeDxfVersion(v) {
  const key = String(v || 'R12').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key === 'R2000' || key === 'AC1015' || key === '2000') return 'R2000';
  return 'R12';
}

class Drawing {
  static ACI = {
    RED: 1,
    YELLOW: 2,
    GREEN: 3,
    CYAN: 4,
    BLUE: 5,
    MAGENTA: 6,
    WHITE: 7
  };

  constructor(opts = {}) {
    this.layers = {};
    this.activeLayer = '0';
    this.entities = [];
    this.version = normalizeDxfVersion(opts.version ?? opts.dxfVersion);
    this.addLayer('0', 7);
  }

  /** R12 requires uppercase, spaceless layer names; R2000 preserves them. */
  layerName(name) {
    return this.version === 'R12' ? String(name).toUpperCase() : String(name);
  }

  addLayer(name, color, lineType = 'CONTINUOUS') {
    let colorVal = 7;
    if (typeof color === 'number') {
      colorVal = color;
    } else if (color && typeof color === 'string') {
      colorVal = Drawing.ACI[color.toUpperCase()] || 7;
    } else if (color && color.value !== undefined) {
      colorVal = color.value;
    }
    
    this.layers[name] = {
      color: colorVal,
      lineType: String(lineType || 'CONTINUOUS').toUpperCase() === 'DASHED' ? 'DASHED' : 'CONTINUOUS'
    };
    return this;
  }

  setActiveLayer(name) {
    this.activeLayer = name;
    if (!this.layers[name]) {
      this.addLayer(name, 7);
    }
    return this;
  }

  drawCircle(x, y, radius) {
    this.entities.push({
      type: 'CIRCLE',
      layer: this.activeLayer,
      x: parseFloat(x) || 0,
      y: parseFloat(y) || 0,
      r: parseFloat(radius) || 1
    });
    return this;
  }

  drawText(x, y, height, rotation, text) {
    this.entities.push({
      type: 'TEXT',
      layer: this.activeLayer,
      x: parseFloat(x) || 0,
      y: parseFloat(y) || 0,
      height: parseFloat(height) || 1,
      rotation: parseFloat(rotation) || 0,
      text: String(text || '')
    });
    return this;
  }

  drawLine(x1, y1, x2, y2) {
    this.entities.push({
      type: 'LINE',
      layer: this.activeLayer,
      x1: parseFloat(x1) || 0,
      y1: parseFloat(y1) || 0,
      x2: parseFloat(x2) || 0,
      y2: parseFloat(y2) || 0
    });
    return this;
  }

  drawPolyline(points, closed = false) {
    this.entities.push({
      type: 'POLYLINE',
      layer: this.activeLayer,
      points: points.map(pt => ({ x: parseFloat(pt[0]) || 0, y: parseFloat(pt[1]) || 0 })),
      closed: !!closed
    });
    return this;
  }

  /**
   * True circular arc. Angles are degrees CCW from +X (DXF convention).
   * Valid since R12, so it round-trips radius/delta in any CAD reader.
   */
  drawArc(cx, cy, radius, startAngDeg, endAngDeg) {
    this.entities.push({
      type: 'ARC',
      layer: this.activeLayer,
      x: parseFloat(cx) || 0,
      y: parseFloat(cy) || 0,
      r: parseFloat(radius) || 1,
      start: parseFloat(startAngDeg) || 0,
      end: parseFloat(endAngDeg) || 0,
    });
    return this;
  }

  toDxfString() {
    const R12 = this.version === 'R12';
    const lines = [];

    // Lazy hex handle allocator (R2000 requires handles on records + entities).
    let handleSeq = 0x100;
    const nextHandle = () => (handleSeq++).toString(16).toUpperCase();
    const emitHandle = () => { if (!R12) lines.push('  5', nextHandle()); };
    const sub = (...names) => { if (!R12) for (const n of names) lines.push('100', n); };

    // ── HEADER SECTION ──────────────────────────────────────────────────────────
    lines.push('  0', 'SECTION');
    lines.push('  2', 'HEADER');
    lines.push('  9', '$ACADVER');
    lines.push('  1', R12 ? DXF_VERSIONS.R12 : DXF_VERSIONS.R2000);
    lines.push('  9', '$INSUNITS');
    lines.push(' 70', '2'); // 2 = feet
    if (!R12) { lines.push('  9', '$HANDSEED', '  5', 'FFFF'); }
    lines.push('  0', 'ENDSEC');

    // ── TABLES SECTION ──────────────────────────────────────────────────────────
    lines.push('  0', 'SECTION');
    lines.push('  2', 'TABLES');

    // LAYER TABLE
    lines.push('  0', 'TABLE');
    lines.push('  2', 'LAYER');
    emitHandle();
    sub('AcDbSymbolTable');
    lines.push(' 70', String(Object.keys(this.layers).length));

    for (const [name, lyr] of Object.entries(this.layers)) {
      lines.push('  0', 'LAYER');
      emitHandle();
      sub('AcDbSymbolTableRecord', 'AcDbLayerTableRecord');
      lines.push('  2', this.layerName(name));
      lines.push(' 70', '0');
      lines.push(' 62', String(lyr.color));
      lines.push('  6', lyr.lineType);
    }

    lines.push('  0', 'ENDTAB');

    // LTYPE TABLE
    lines.push('  0', 'TABLE');
    lines.push('  2', 'LTYPE');
    emitHandle();
    sub('AcDbSymbolTable');
    lines.push(' 70', '2');

    // Continuous
    lines.push('  0', 'LTYPE');
    emitHandle();
    sub('AcDbSymbolTableRecord', 'AcDbLinetypeTableRecord');
    lines.push('  2', 'CONTINUOUS');
    lines.push(' 70', '64');
    lines.push('  3', 'Solid line');
    lines.push(' 72', '65');
    lines.push(' 73', '0');
    lines.push(' 40', '0.0');

    // Dashed
    lines.push('  0', 'LTYPE');
    emitHandle();
    sub('AcDbSymbolTableRecord', 'AcDbLinetypeTableRecord');
    lines.push('  2', 'DASHED');
    lines.push(' 70', '64');
    lines.push('  3', 'Dashed __ __ __ __ __ __ __ __ __ __ __ __ __ _');
    lines.push(' 72', '65');
    lines.push(' 73', '2');
    lines.push(' 40', '0.75');
    lines.push(' 49', '0.5');
    lines.push(' 49', '-0.25');

    lines.push('  0', 'ENDTAB');
    lines.push('  0', 'ENDSEC');

    // ── BLOCKS SECTION (empty but required for older AutoCAD compatibility) ───────
    lines.push('  0', 'SECTION');
    lines.push('  2', 'BLOCKS');
    lines.push('  0', 'ENDSEC');

    // ── ENTITIES SECTION ────────────────────────────────────────────────────────
    lines.push('  0', 'SECTION');
    lines.push('  2', 'ENTITIES');

    for (const ent of this.entities) {
      const lyr = this.layerName(ent.layer);

      if (ent.type === 'CIRCLE') {
        lines.push('  0', 'CIRCLE');
        emitHandle();
        sub('AcDbEntity');
        lines.push('  8', lyr);
        sub('AcDbCircle');
        lines.push(' 10', ent.x.toFixed(3));
        lines.push(' 20', ent.y.toFixed(3));
        lines.push(' 30', '0.000');
        lines.push(' 40', ent.r.toFixed(3));
      } else if (ent.type === 'ARC') {
        lines.push('  0', 'ARC');
        emitHandle();
        sub('AcDbEntity');
        lines.push('  8', lyr);
        sub('AcDbCircle');
        lines.push(' 10', ent.x.toFixed(3));
        lines.push(' 20', ent.y.toFixed(3));
        lines.push(' 30', '0.000');
        lines.push(' 40', ent.r.toFixed(3));
        sub('AcDbArc');
        lines.push(' 50', ent.start.toFixed(6));
        lines.push(' 51', ent.end.toFixed(6));
      } else if (ent.type === 'TEXT') {
        lines.push('  0', 'TEXT');
        emitHandle();
        sub('AcDbEntity');
        lines.push('  8', lyr);
        sub('AcDbText');
        lines.push(' 10', ent.x.toFixed(3));
        lines.push(' 20', ent.y.toFixed(3));
        lines.push(' 30', '0.000');
        lines.push(' 40', ent.height.toFixed(3));
        lines.push('  1', ent.text);
        if (Math.abs(ent.rotation) > 0.0001) {
          lines.push(' 50', ent.rotation.toFixed(3));
        }
      } else if (ent.type === 'LINE') {
        lines.push('  0', 'LINE');
        emitHandle();
        sub('AcDbEntity');
        lines.push('  8', lyr);
        sub('AcDbLine');
        lines.push(' 10', ent.x1.toFixed(3));
        lines.push(' 20', ent.y1.toFixed(3));
        lines.push(' 30', '0.000');
        lines.push(' 11', ent.x2.toFixed(3));
        lines.push(' 21', ent.y2.toFixed(3));
        lines.push(' 31', '0.000');
      } else if (ent.type === 'POLYLINE') {
        if (R12) {
          lines.push('  0', 'POLYLINE');
          lines.push('  8', lyr);
          lines.push(' 66', '1');
          lines.push(' 70', ent.closed ? '1' : '0');
          lines.push(' 10', '0.000');
          lines.push(' 20', '0.000');
          lines.push(' 30', '0.000');
          for (const pt of ent.points) {
            lines.push('  0', 'VERTEX');
            lines.push('  8', lyr);
            lines.push(' 10', pt.x.toFixed(3));
            lines.push(' 20', pt.y.toFixed(3));
            lines.push(' 30', '0.000');
          }
          lines.push('  0', 'SEQEND');
        } else {
          lines.push('  0', 'LWPOLYLINE');
          emitHandle();
          sub('AcDbEntity');
          lines.push('  8', lyr);
          sub('AcDbPolyline');
          lines.push(' 90', String(ent.points.length));
          lines.push(' 70', ent.closed ? '1' : '0');
          for (const pt of ent.points) {
            lines.push(' 10', pt.x.toFixed(3));
            lines.push(' 20', pt.y.toFixed(3));
          }
        }
      }
    }

    lines.push('  0', 'ENDSEC');
    lines.push('  0', 'EOF');

    return lines.join('\n');
  }
}

// NCS Layer Names (annotation / QC layers retained under the hybrid scheme).
// Parcel boundary linework now lives on the book/page layer `<prefix>_PARCEL`
// (see bookPagePrefix); the POC→POB tie lives on `<prefix>_POB`.
const LAYER_TEXT     = 'C-PROP-ANNO';     // Cyan, continuous
const LAYER_POINTS   = 'C-PROP-NODE';     // Green, continuous
const LAYER_ANNOT    = 'C-PROP-MISC';     // White, continuous
const LAYER_ERROR    = 'C-PROP-ERR-LINE'; // Red, dashed (for misclosure gap)
const LAYER_BUST     = 'C-PROP-BUST';     // Magenta, dashed (Fix #1 — OCR bust candidate)

// AutoCAD R12 (AC1009) caps layer names at 31 chars — uppercase, no spaces.
// R2000 (AC1015) allows 255 and preserves case.
const MAX_LAYER_NAME_LEN = { R12: 31, R2000: 255 };
const LONGEST_LAYER_SUFFIX = '_PARCEL'.length;

/**
 * Sanitize a single layer-name token: keep [A-Za-z0-9], collapse everything
 * else to nothing. Returns '' when the input yields no usable characters.
 */
export function sanitizeLayerToken(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim().replace(/[^A-Za-z0-9]+/g, '');
}

/** Deterministic 4-char base36 hash (djb2) — disambiguates truncated prefixes. */
function shortHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36).toUpperCase().slice(-4).padStart(4, '0');
}

/**
 * Build the per-parcel layer prefix from the deed's recording reference.
 *   { book: '1234', page: '567' }  → '1234_567'
 * Falls back to the sanitized parcel / tract id, then to 'PARCEL'. When the
 * prefix would overflow the target format's layer-name limit it is truncated
 * and a 4-char hash of the full value is appended so two long, distinct deeds
 * cannot silently collide onto one layer.
 *
 * @param {object} meta  { book, page, parcel / parcelId / parcelName / name }
 * @param {{version?: string, dxfVersion?: string}} [opts]
 * @returns {string}
 */
export function bookPagePrefix(meta = {}, opts = {}) {
  const version = normalizeDxfVersion(opts.version ?? opts.dxfVersion ?? meta.dxfVersion);
  const book = sanitizeLayerToken(meta.book ?? meta.Book ?? meta.deedBook ?? meta.DeedBook);
  const page = sanitizeLayerToken(meta.page ?? meta.Page ?? meta.deedPage ?? meta.DeedPage);

  let prefix;
  if (book && page) {
    prefix = `${book}_${page}`;
  } else {
    prefix = sanitizeLayerToken(
      meta.parcelId ?? meta.ParcelId ?? meta.parcel ?? meta.parcelName ??
      meta.name ?? meta.label ?? meta.fileName
    ) || 'PARCEL';
  }

  const room = MAX_LAYER_NAME_LEN[version] - LONGEST_LAYER_SUFFIX;
  if (prefix.length > room) {
    const full = prefix;
    prefix = `${prefix.slice(0, room - 5)}_${shortHash(full)}`;
    log.warn({ full, truncated: prefix, version }, 'DXF layer prefix truncated to fit name limit — hash suffix appended');
  }
  return version === 'R12' ? prefix.toUpperCase() : prefix;
}

export function safeText(str) {
  if (typeof str !== 'string') {
    if (str === null || str === undefined) return '';
    return String(str);
  }
  return str
    .replace(/[\r\n]+/g, ' ')
    .replace(/°/g, '%%d')
    .replace(/Δ/g, 'Delta=')
    .replace(/◄/g, '<-')
    .replace(/—/g, '-')
    .replace(/[^\x20-\x7E]/g, '');
}

export function getSafeCoord(val) {
  const num = parseFloat(val);
  return (Number.isNaN(num) || !Number.isFinite(num)) ? 0 : num;
}

/**
 * Draw the Point-of-Commencement → Point-of-Beginning tie run onto its own
 * layer (`<book>_<page>_pob`). Renders nothing when the deed begins directly at
 * the POB (empty / single-point path).
 *
 * @param {Drawing}  d
 * @param {string}   layerName
 * @param {Array<{northing:number,easting:number}>} path  POC … POB, ≥ 2 points
 * @param {object[]} commCourses  resolved commencement courses (for labels)
 * @param {object|null} refPoint  { name, northing, easting }
 * @param {{textScale:number, nodeRadius:number}} opts
 * @returns {boolean} true when geometry was drawn
 */
export function drawCommencementTie(d, layerName, path, commCourses, refPoint, opts) {
  if (!Array.isArray(path) || path.length < 2) return false;
  const { textScale, nodeRadius } = opts;
  const pts = path.map(p => ({ x: getSafeCoord(p.easting ?? p.x), y: getSafeCoord(p.northing ?? p.y) }));

  d.setActiveLayer(layerName);

  // Dashed tie polyline POC → … → POB
  d.drawPolyline(pts.map(p => [p.x, p.y]), false);

  // POC marker — open triangle (a "found monument / reference" convention)
  const poc = pts[0];
  const triR = Math.max(nodeRadius * 2.2, textScale * 0.5);
  d.drawPolyline([
    [poc.x, poc.y + triR],
    [poc.x - triR * 0.87, poc.y - triR * 0.5],
    [poc.x + triR * 0.87, poc.y - triR * 0.5],
    [poc.x, poc.y + triR],
  ], true);
  let pocName = (refPoint && refPoint.name) ? String(refPoint.name).replace(/\s+/g, ' ').trim() : 'POINT OF COMMENCEMENT';
  const MAX_POC_LABEL = 60;
  if (pocName.length > MAX_POC_LABEL) pocName = pocName.slice(0, MAX_POC_LABEL - 3).trimEnd() + '...';
  d.drawText(poc.x + triR * 1.4, poc.y + triR * 1.4, textScale * 0.9, 0, safeText(`P.O.C.  ${pocName}`));

  // POB end label
  const pob = pts[pts.length - 1];
  d.drawText(pob.x + nodeRadius * 1.6, pob.y - nodeRadius * 3.2, textScale * 0.85, 0,
    safeText('P.O.B. (start of boundary)'));

  // Per-segment bearing / distance labels
  const courses = Array.isArray(commCourses) ? commCourses : [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy) || 1e-9;
    const perpX = -dy / segLen * textScale * 0.85;
    const perpY = dx / segLen * textScale * 0.85;

    const c = courses[i] || {};
    const brg = c.bearing || c.chordBearing || '';
    const dist = c.distance != null ? `${Number(c.distance).toFixed(2)}'`
      : (c.chordDistance != null ? `${Number(c.chordDistance).toFixed(2)}'` : `${segLen.toFixed(2)}'`);

    let ang = 90.0 - Math.atan2(dx, dy) * 180.0 / Math.PI;
    while (ang > 90) ang -= 180;
    while (ang < -90) ang += 180;

    const lbl = `TIE ${i + 1}  ${brg}  ${dist}`.replace(/\s+/g, ' ').trim();
    d.drawText((a.x + b.x) / 2 + perpX, (a.y + b.y) / 2 + perpY, textScale * 0.8, ang, safeText(lbl));
  }
  return true;
}

/**
 * Generate a DXF string from traverse results.
 * @param {object[]} stations
 * @param {object[]} adjusted
 * @param {object[]} courses
 * @param {object} meta   { parcel, county, state, units, areaAcres, perimeter, basisOfBearings, book, page }
 * @param {number|object|null} opts  Back-compat: a number/null is treated as `bustCourseIndex`.
 *   Object form: { bustCourseIndex, referencePoint, commencementPath, commencementCourses, dxfVersion }
 * @returns {string} DXF file content
 */
export function generateDxf(stations, adjusted, courses, meta, opts = null) {
  const {
    bustCourseIndex = null,
    referencePoint = null,
    commencementPath = [],
    commencementCourses = [],
    dxfVersion = (meta && meta.dxfVersion),
  } = (opts !== null && typeof opts === 'object') ? opts : { bustCourseIndex: opts };
  const version = normalizeDxfVersion(dxfVersion);
  // Prefer adjusted stations; fall back to raw
  const pts = (adjusted?.length >= 2)
    ? adjusted.map(r => ({ x: getSafeCoord(r.easting), y: getSafeCoord(r.northing) }))
    : (stations?.length >= 2 ? stations.map(r => ({ x: getSafeCoord(r.easting), y: getSafeCoord(r.northing) })) : null);

  if (!pts || pts.length < 2)
    throw new Error('Need at least 2 stations to generate DXF.');

  const d = new Drawing({ version });

  // Bounding box calculation for dynamic scaling
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const rangeX = maxX - minX;
  const rangeY = maxY - minY;
  const maxRange = Math.max(rangeX, rangeY) || 1.0;

  // Dynamic Scale Coefficients (Surveyor Draft Aesthetics)
  const textScale = Math.max(maxRange * 0.015, 1.2);
  const nodeRadius = textScale * 0.25;
  const offsetDistance = textScale * 0.85;

  // Widen the annotation placement box to include the commencement tie so the
  // north arrow / scale bar / title block never land on top of it.
  const tieDrawable = Array.isArray(commencementPath) && commencementPath.length >= 2;
  if (tieDrawable) {
    for (const p of commencementPath) {
      const tx = getSafeCoord(p.easting), ty = getSafeCoord(p.northing);
      if (tx < minX) minX = tx; if (tx > maxX) maxX = tx;
      if (ty < minY) minY = ty; if (ty > maxY) maxY = ty;
    }
  }

  // Book/Page geometry layers (hybrid scheme: NCS layers keep the annotation).
  const prefix = bookPagePrefix(meta || {}, { version });
  const parcelLayer = `${prefix}_PARCEL`;
  const tieLayer = `${prefix}_POB`;

  // Setup NCS-compliant annotation layers + the book/page geometry layer(s)
  d.addLayer(parcelLayer,   Drawing.ACI.RED,   'CONTINUOUS');
  d.addLayer(LAYER_TEXT,     Drawing.ACI.CYAN, 'CONTINUOUS');
  d.addLayer(LAYER_POINTS,   Drawing.ACI.GREEN, 'CONTINUOUS');
  d.addLayer(LAYER_ANNOT,    Drawing.ACI.WHITE, 'CONTINUOUS');
  d.addLayer(LAYER_ERROR,    Drawing.ACI.RED, 'DASHED');
  d.addLayer(LAYER_BUST,     Drawing.ACI.MAGENTA, 'DASHED');  // Fix #1
  if (tieDrawable) d.addLayer(tieLayer, Drawing.ACI.YELLOW, 'DASHED');

  let lineCount = 0, curveCount = 0;

  for (let i = 0; i < courses.length; i++) {
    const course = courses[i];
    const p1 = i < pts.length ? pts[i] : pts[pts.length - 1];
    const p2 = (i + 1) < pts.length ? pts[i + 1] : pts[0];

    // Compute unit progress and perpendicular vectors
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1e-9;

    // Perpendicular vector pushed left (outwards for clockwise traverse)
    const perpX = -dy / len * offsetDistance;
    const perpY = dx / len * offsetDistance;

    // Fix #1: Determine active boundary layer for this course
    const isBustCourse = bustCourseIndex != null && i === bustCourseIndex;
    const activeBoundaryLayer = isBustCourse ? LAYER_BUST : parcelLayer;

    // Corner pin marker
    const cornerLbl = i === 0 ? 'POB' : `PT-${i + 1}`;
    d.setActiveLayer(LAYER_POINTS);
    d.drawCircle(p1.x, p1.y, nodeRadius);
    // Offset corner point text slightly
    d.drawText(p1.x + nodeRadius * 1.5, p1.y + nodeRadius * 1.5, textScale * 0.9, 0, safeText(cornerLbl));

    if ((course.type || '').toLowerCase() !== 'curve') {
      // ── Line segment
      lineCount++;
      d.setActiveLayer(activeBoundaryLayer);
      const heavyWidth = textScale * 0.12;
      d.drawPolyline([[p1.x, p1.y], [p2.x, p2.y]], false, heavyWidth, heavyWidth);

      // Midpoint perpendicular offset for clean labeling
      const midX = (p1.x + p2.x) / 2 + perpX;
      const midY = (p1.y + p2.y) / 2 + perpY;

      const brg = course.bearing || '??';
      const dist = course.distance != null ? `${course.distance.toFixed(2)}'` : '?';
      const bustTag = isBustCourse ? ' ◄ OCR BUST?' : '';
      const lbl = `L${lineCount}  ${brg}  ${dist}${bustTag}`;

      // Align text parallel to line segment and ensure it is never upside down
      const azRad = Math.atan2(dx, dy);
      let angDeg = 90.0 - azRad * 180.0 / Math.PI;
      while (angDeg > 90) angDeg -= 180;
      while (angDeg < -90) angDeg += 180;

      d.setActiveLayer(LAYER_TEXT);
      d.drawText(midX, midY - (textScale * 0.4), textScale, angDeg, safeText(lbl));

      // Fix #1: Extra bust label on a second offset line for visibility
      if (isBustCourse) {
        d.setActiveLayer(LAYER_BUST);
        d.drawText(midX, midY + (textScale * 0.5), textScale * 0.9, angDeg, safeText('OCR BUST CANDIDATE'));
      }
    } else {
      // ── Arc segment
      curveCount++;
      const r = getSafeCoord(course.radius);
      let solved = false;

      if (r > 0.001) {
        try {
          const cx = (p1.x + p2.x) / 2;
          const cy = (p1.y + p2.y) / 2;
          const chord = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
          const halfChord = chord / 2;
          let dSq = r * r - halfChord * halfChord;
          if (dSq < 0) dSq = 0;
          const dd = Math.sqrt(dSq);

          const chordLen = chord > 1e-9 ? chord : 1e-9;
          const perpChordX = -(p2.y - p1.y) / chordLen;
          const perpChordY = (p2.x - p1.x) / chordLen;

          const curveLeft = (course.curveDirection || '').toLowerCase() === 'left';
          const sign = curveLeft ? 1 : -1;
          const centX = cx + sign * perpChordX * dd;
          const centY = cy + sign * perpChordY * dd;

          let startAng = Math.atan2(p1.y - centY, p1.x - centX) * 180 / Math.PI;
          let endAng = Math.atan2(p2.y - centY, p2.x - centX) * 180 / Math.PI;
          if (startAng < 0) startAng += 360;
          if (endAng < 0) endAng += 360;

          if (!curveLeft) { [startAng, endAng] = [endAng, startAng]; }

          d.setActiveLayer(activeBoundaryLayer);
          if (d.version === 'R2000') {
            // True ARC entity — radius/delta survive a CAD round-trip.
            d.drawArc(centX, centY, r, startAng, endAng);
          } else {
            const arcPoints = [];
            const numSteps = Math.max(16, Math.min(100, Math.ceil((r * Math.abs(endAng - startAng) * Math.PI / 180) / (textScale * 0.4))));
            const startRad = startAng * Math.PI / 180;
            const endRad = endAng * Math.PI / 180;
            let diffRad = endRad - startRad;
            if (diffRad < 0) diffRad += 2 * Math.PI;
            for (let step = 0; step <= numSteps; step++) {
              const currentRad = startRad + (diffRad * step / numSteps);
              arcPoints.push([centX + r * Math.cos(currentRad), centY + r * Math.sin(currentRad)]);
            }
            d.drawPolyline(arcPoints, false);
          }

          // Curve label midpoints & aligned chord angle
          const midX = cx + perpX;
          const midY = cy + perpY;

          const delta = course.delta != null ? `Δ=${course.delta.toFixed(2)}°` : '';
          const arcL = course.arcLength != null ? `L=${course.arcLength.toFixed(2)}'` : '';
          const radS = `R=${r.toFixed(2)}'`;
          const chd = course.chordDistance != null ? `CH=${course.chordDistance.toFixed(2)}'` : '';
          const bustTag = isBustCourse ? ' ◄ BUST?' : '';
          const curveLbl = `C${curveCount}  ${delta}  ${arcL}  ${radS}  ${chd}${bustTag}`.trim();

          const chordAzRad = Math.atan2(dx, dy);
          let chordAngDeg = 90.0 - chordAzRad * 180.0 / Math.PI;
          while (chordAngDeg > 90) chordAngDeg -= 180;
          while (chordAngDeg < -90) chordAngDeg += 180;

          d.setActiveLayer(LAYER_TEXT);
          d.drawText(midX, midY - (textScale * 0.4), textScale * 0.9, chordAngDeg, safeText(curveLbl));
          solved = true;
        } catch { /* fall through to chord fallback */ }
      }

      if (!solved) {
        d.setActiveLayer(activeBoundaryLayer);
        const heavyWidth = textScale * 0.12;
        d.drawPolyline([[p1.x, p1.y], [p2.x, p2.y]], false, heavyWidth, heavyWidth);
        const midX = (p1.x + p2.x) / 2 + perpX;
        const midY = (p1.y + p2.y) / 2 + perpY;

        const chordAzRad = Math.atan2(dx, dy);
        let chordAngDeg = 90.0 - chordAzRad * 180.0 / Math.PI;
        while (chordAngDeg > 90) chordAngDeg -= 180;
        while (chordAngDeg < -90) chordAngDeg += 180;

        d.setActiveLayer(LAYER_TEXT);
        d.drawText(midX, midY - (textScale * 0.4), textScale * 0.9, chordAngDeg, safeText(`C${curveCount} [CHORD-APPROX]`));
      }
    }
  }

  // Draw visual error misclosure gap line
  const lastPt = pts[pts.length - 1];
  const firstPt = pts[0];
  const closeGap = Math.hypot(lastPt.y - firstPt.y, lastPt.x - firstPt.x);
  if (closeGap > 0.05) {
    d.setActiveLayer(LAYER_ERROR);
    d.drawLine(lastPt.x, lastPt.y, firstPt.x, firstPt.y);

    const errMidX = (lastPt.x + firstPt.x) / 2;
    const errMidY = (lastPt.y + firstPt.y) / 2;
    const errDx = firstPt.x - lastPt.x;
    const errDy = firstPt.y - lastPt.y;
    const errLen = Math.hypot(errDx, errDy) || 1e-9;
    const errPerpX = -errDy / errLen * offsetDistance;
    const errPerpY = errDx / errLen * offsetDistance;

    d.setActiveLayer(LAYER_TEXT);
    d.drawText(errMidX + errPerpX, errMidY + errPerpY, textScale * 0.85, 0, safeText(`MISCLOSURE GAP: ${closeGap.toFixed(4)}'`));

    // Fix #6: Arrowhead at the closure endpoint showing direction of travel to close
    const arrowTip = { x: firstPt.x, y: firstPt.y };
    const arrowLen = textScale * 1.8;
    const arrowHalfAngle = 20.0 * Math.PI / 180.0;
    // Reverse direction (toward lastPt from firstPt) for arrowhead wings
    const revAz = Math.atan2(-errDy, -errDx);
    d.setActiveLayer(LAYER_ERROR);
    d.drawLine(arrowTip.x, arrowTip.y,
      arrowTip.x + arrowLen * Math.cos(revAz + arrowHalfAngle),
      arrowTip.y + arrowLen * Math.sin(revAz + arrowHalfAngle));
    d.drawLine(arrowTip.x, arrowTip.y,
      arrowTip.x + arrowLen * Math.cos(revAz - arrowHalfAngle),
      arrowTip.y + arrowLen * Math.sin(revAz - arrowHalfAngle));
  }

  // Closing POB node circle
  d.setActiveLayer(LAYER_POINTS);
  d.drawCircle(pts[0].x, pts[0].y, nodeRadius * 1.5);

  // Point of Commencement → Point of Beginning tie run on `<prefix>_POB`.
  // Nothing is drawn when the deed begins directly at the POB.
  if (tieDrawable) {
    drawCommencementTie(d, tieLayer, commencementPath, commencementCourses, referencePoint, { textScale, nodeRadius });
  }

  // Annotations North Arrow
  d.setActiveLayer(LAYER_ANNOT);
  const naX = maxX + rangeX * 0.08 + (textScale * 5);
  const naY = maxY;
  const naLen = textScale * 6;
  d.drawLine(naX, naY - naLen, naX, naY + naLen);
  // Arrowheads
  d.drawLine(naX, naY + naLen, naX - (textScale * 1.2), naY + (textScale * 3.5));
  d.drawLine(naX, naY + naLen, naX + (textScale * 1.2), naY + (textScale * 3.5));
  d.drawText(naX - (textScale * 0.6), naY + naLen + (textScale * 1.5), textScale * 2.0, 0, safeText('N'));

  // Scale bar
  let sbLen = Math.round(maxRange / 4 / 10) * 10;
  if (Number.isNaN(sbLen) || !Number.isFinite(sbLen) || sbLen < 10) sbLen = 10;
  const sbX = minX;
  const sbY = minY - rangeY * 0.08 - (textScale * 5);
  d.drawLine(sbX, sbY, sbX + sbLen, sbY);
  d.drawLine(sbX, sbY, sbX, sbY + textScale * 1.2);
  d.drawLine(sbX + sbLen / 2, sbY, sbX + sbLen / 2, sbY + textScale * 1.2);
  d.drawLine(sbX + sbLen, sbY, sbX + sbLen, sbY + textScale * 1.2);
  d.drawText(sbX, sbY - (textScale * 1.8), textScale * 0.85, 0, safeText('0'));
  d.drawText(sbX + sbLen / 2, sbY - (textScale * 1.8), textScale * 0.85, 0, safeText(`${sbLen / 2}`));
  d.drawText(sbX + sbLen, sbY - (textScale * 1.8), textScale * 0.85, 0, safeText(`${sbLen} ${meta.units || 'Feet'}`));

  // NCS Surveyor Title block
  const tbX = maxX + rangeX * 0.08 + (textScale * 1.5);
  const tbY = minY;
  const ts = textScale * 1.1;
  const titleLines = [
    'BOUNDARY.IQ PLATFORM',
    `PARCEL: ${safeText(meta.parcel || 'SUBJECT PARCEL')}`,
    `COUNTY: ${safeText(meta.county || '-')}`,
    `STATE:  ${safeText(meta.state || '-')}`,
    `BK/PG:  ${safeText((meta.book || meta.page) ? `${meta.book || '-'} / ${meta.page || '-'}` : (meta.instrumentNumber ? `INST ${meta.instrumentNumber}` : '-'))}`,
    `AREA:   ${(getSafeCoord(meta.areaAcres) || 0).toFixed(4)} AC`,
    `PERIM:  ${(getSafeCoord(meta.perimeter) || 0).toFixed(2)} FT`,
    `BASIS:  ${safeText(meta.basisOfBearings || 'DEED OF RECORD')}`,
    `LAYERS: ${safeText(parcelLayer)}${tieDrawable ? ` + ${safeText(tieLayer)}` : ''}`,
    `DATE:   ${new Date().toISOString().slice(0, 10)}`,
    'MATH COMPILATION ONLY.',
    'NO FIELD SURVEY PERFORMED.',
  ];
  if (bustCourseIndex != null) {
    titleLines.push(`WARN: COURSE ${bustCourseIndex + 1} FLAGGED - OCR BUST CANDIDATE`);
  }
  for (let ti = 0; ti < titleLines.length; ti++) {
    d.drawText(tbX, tbY + ti * ts * 1.6, ts, 0, safeText(titleLines[ti]));
  }

  return d.toDxfString();
}

/**
 * Generate a combined DXF string containing multiple spatially-positioned parcels.
 * Each parcel is drawn relative to its own POB coordinates (which are spatially aligned).
 * Each parcel's boundary lands on its own `<book>_<page>_PARCEL` layer; a shared
 * prefix (main + its exception, say) is disambiguated with an `_EXC` / `_EASE` /
 * numeric suffix so no two parcels silently collide onto one layer.
 * @param {object[]} parcels - Array of parcel objects
 * @param {{dxfVersion?: string}} [opts]
 * @returns {string} Combined DXF file content
 */
export function generateCombinedDxf(parcels, opts = {}) {
  if (!parcels || parcels.length === 0)
    throw new Error('No parcels provided to combine.');

  const version = normalizeDxfVersion(opts.dxfVersion ?? opts.version ?? parcels[0]?.dxfVersion);
  const d = new Drawing({ version });
  const usedBoundaryLayers = new Set();
  const usedTieLayers = new Set();

  // 1. Align coordinates of adjacent lots sharing boundary segments
  const positionedParcels = [];
  for (const parcel of parcels) {
    const stations = parcel.adjustedStations || parcel.stations || [];
    const pts = stations.map(s => ({ x: getSafeCoord(s.easting), y: getSafeCoord(s.northing) }));
    const courses = parcel.courses || [];
    
    let offsetX = 0;
    let offsetY = 0;
    
    if (pts.length >= 2) {
      if (positionedParcels.length > 0) {
        outerLoop:
        for (const posParcel of positionedParcels) {
          for (let i = 0; i < courses.length; i++) {
            const c1 = courses[i];
            const len1 = c1.distance;
            if (!len1 || len1 < 0.1) continue;
            
            for (let j = 0; j < posParcel.courses.length; j++) {
              const c2 = posParcel.courses[j];
              const len2 = c2.distance;
              if (!len2 || len2 < 0.1) continue;
              
              if (Math.abs(len1 - len2) < 0.5) {
                try {
                  const b1 = bp.parse(c1.bearing || c1.chordBearing || '');
                  const b2 = bp.parse(c2.bearing || c2.chordBearing || '');
                  if (b1 && b2) {
                    const diff = Math.abs(b1.azimuthDeg - b2.azimuthDeg) % 360;
                    const isSameDir = diff < 2.0 || diff > 358.0;
                    const isOppDir = Math.abs(diff - 180.0) < 2.0;
                    
                    if (isSameDir || isOppDir) {
                      const q_r = pts[i];
                      const p_k = posParcel.pts[j];
                      const p_kp1 = posParcel.pts[(j + 1) % posParcel.pts.length];
                      
                      if (isSameDir) {
                        offsetX = p_k.x - q_r.x;
                        offsetY = p_k.y - q_r.y;
                      } else {
                        offsetX = p_kp1.x - q_r.x;
                        offsetY = p_kp1.y - q_r.y;
                      }
                      break outerLoop;
                    }
                  }
                } catch {
                  // ignore parsing failure
                }
              }
            }
          }
        }
      }
      
      const alignedPts = pts.map(p => ({ x: p.x + offsetX, y: p.y + offsetY }));
      positionedParcels.push({
        parcelName: parcel.parcelName,
        courses,
        pts: alignedPts
      });

      parcel.alignedStations = alignedPts.map((p, pIdx) => ({
        ...stations[pIdx],
        easting: p.x,
        northing: p.y
      }));

      // Shift the POC→POB tie by the same alignment offset.
      if (Array.isArray(parcel.commencementPath) && parcel.commencementPath.length >= 2) {
        parcel.alignedCommencementPath = parcel.commencementPath.map(p => ({
          northing: getSafeCoord(p.northing) + offsetY,
          easting: getSafeCoord(p.easting) + offsetX,
        }));
      }
    } else {
      parcel.alignedStations = stations;
      parcel.alignedCommencementPath = Array.isArray(parcel.commencementPath) ? parcel.commencementPath : [];
    }
  }

  // Bounding box calculation for the overall group of aligned parcels
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let totalPerimeter = 0;
  let totalArea = 0;
  let hasValidPt = false;

  for (const parcel of parcels) {
    const stations = parcel.alignedStations || [];
    const pts = stations.map(s => ({ x: getSafeCoord(s.easting), y: getSafeCoord(s.northing) }));
    for (const p of pts) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      hasValidPt = true;
    }
    const tiePath = parcel.alignedCommencementPath || parcel.commencementPath || [];
    for (const p of tiePath) {
      const tx = getSafeCoord(p.easting), ty = getSafeCoord(p.northing);
      if (tx < minX) minX = tx; if (tx > maxX) maxX = tx;
      if (ty < minY) minY = ty; if (ty > maxY) maxY = ty;
    }
    totalPerimeter += getSafeCoord(parcel.perimeter) || 0;
    totalArea += getSafeCoord(parcel.areaAcres) || 0;
  }

  if (!hasValidPt)
    throw new Error('No valid station coordinates found in any parcel.');

  const rangeX = maxX - minX;
  const rangeY = maxY - minY;
  const maxRange = Math.max(rangeX, rangeY) || 1.0;

  // Group Dynamic Scale Coefficients
  const textScale = Math.max(maxRange * 0.015, 1.2);
  const nodeRadius = textScale * 0.25;
  const offsetDistance = textScale * 0.85;

  // Standard group annotation layer
  d.addLayer(LAYER_ANNOT, Drawing.ACI.WHITE, 'CONTINUOUS');

  // Cycle through distinct ACI color indexes for clean boundary visual separation
  const colors = [
    Drawing.ACI.RED,
    Drawing.ACI.YELLOW,
    Drawing.ACI.GREEN,
    Drawing.ACI.CYAN,
    Drawing.ACI.BLUE,
    Drawing.ACI.MAGENTA,
  ];

  parcels.forEach((parcel, parcelIdx) => {
    // Human-readable name (used for the centroid label) + book/page layer prefix.
    const rawName = parcel.parcelId || parcel.ParcelId || parcel.parcelName || parcel.name || parcel.label || parcel.fileName || `PARCEL_${parcelIdx + 1}`;
    const prefix = bookPagePrefix(parcel, { version });
    const safeName = prefix;

    const isException = parcel.isException || parcel.role === 'exception' || safeName.includes('EXCEPTION') || safeName.includes('LESS');
    const isEasement = parcel.isEasement || parcel.role === 'easement' || safeName.includes('EASEMENT');

    // Per the book/page spec every parcel's boundary is `<prefix>_PARCEL`.
    // Only disambiguate when a distinct parcel resolves to a name already taken
    // (e.g. a deed's main tract and its own exception share one book/page).
    let layerBoundary = `${prefix}_PARCEL`;
    if (usedBoundaryLayers.has(layerBoundary)) {
      const tag = isException ? 'EXC' : (isEasement ? 'EASE' : '2');
      layerBoundary = `${prefix}_${tag}`;
      let n = 2;
      while (usedBoundaryLayers.has(layerBoundary)) layerBoundary = `${prefix}_${tag}${++n}`;
    }
    usedBoundaryLayers.add(layerBoundary);

    // Same collision-avoidance as layerBoundary — a parcel and its own
    // exception/easement can share a book/page prefix, and both may have
    // distinct commencement ties that need separable POB layers.
    let layerTie = `${prefix}_POB`;
    if (usedTieLayers.has(layerTie)) {
      const tag = isException ? 'EXC' : (isEasement ? 'EASE' : '2');
      layerTie = `${prefix}_${tag}_POB`;
      let tieN = 2;
      while (usedTieLayers.has(layerTie)) layerTie = `${prefix}_${tag}${++tieN}_POB`;
    }
    usedTieLayers.add(layerTie);
    const layerText = `C-PROP-ANNO-${safeName}`;
    const layerPoints = `C-PROP-NODE-${safeName}`;
    const layerError = `C-PROP-ERR-${safeName}`;

    // Select color and linetype for boundary
    const isOverallBoundary = safeName.includes('OVERALL_BOUNDARY') || safeName.includes('OUTER_BOUNDARY');
    let boundaryColor = isOverallBoundary ? Drawing.ACI.WHITE : colors[parcelIdx % colors.length];
    let lineType = 'CONTINUOUS';

    if (isException) {
      boundaryColor = Drawing.ACI.RED;
      lineType = 'DASHED';
    } else if (isEasement) {
      boundaryColor = Drawing.ACI.MAGENTA;
      lineType = 'DASHED';
    }

    d.addLayer(layerBoundary, boundaryColor, lineType);
    d.addLayer(layerText, Drawing.ACI.CYAN, 'CONTINUOUS');
    d.addLayer(layerPoints, Drawing.ACI.GREEN, 'CONTINUOUS');
    d.addLayer(layerError, Drawing.ACI.RED, 'DASHED');

    const tiePath = parcel.alignedCommencementPath || parcel.commencementPath || [];
    const tieDrawable = Array.isArray(tiePath) && tiePath.length >= 2;
    if (tieDrawable) d.addLayer(layerTie, Drawing.ACI.YELLOW, 'DASHED');

    const stations = parcel.alignedStations || [];
    const pts = stations.map(s => ({ x: getSafeCoord(s.easting), y: getSafeCoord(s.northing) }));
    const courses = parcel.courses || [];

    if (pts.length < 2) return;

    let lineCount = 0, curveCount = 0;
    const heavyWidth = textScale * 0.12;

    for (let i = 0; i < courses.length; i++) {
      const course = courses[i];
      const p1 = i < pts.length ? pts[i] : pts[pts.length - 1];
      const p2 = (i + 1) < pts.length ? pts[i + 1] : pts[0];

      // Unit and perp vectors for annotation offset
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1e-9;
      const perpX = -dy / len * offsetDistance;
      const perpY = dx / len * offsetDistance;

      // Draw corner point marker
      const cornerLbl = i === 0 ? `POB-${safeName}` : `PT-${i + 1}-${safeName}`;
      d.setActiveLayer(layerPoints);
      d.drawCircle(p1.x, p1.y, nodeRadius);
      d.drawText(p1.x + nodeRadius * 1.5, p1.y + nodeRadius * 1.5, textScale * 0.8, 0, safeText(cornerLbl));

      if ((course.type || '').toLowerCase() !== 'curve') {
        // Draw line
        lineCount++;
        d.setActiveLayer(layerBoundary);
        d.drawPolyline([[p1.x, p1.y], [p2.x, p2.y]], false, heavyWidth, heavyWidth);

        const midX = (p1.x + p2.x) / 2 + perpX;
        const midY = (p1.y + p2.y) / 2 + perpY;

        const brg = course.bearing || '??';
        const dist = course.distance != null ? `${course.distance.toFixed(2)}'` : '?';
        const lbl = `L${lineCount}  ${brg}  ${dist}`;

        // Text rotation alignment
        const azRad = Math.atan2(dx, dy);
        let angDeg = 90.0 - azRad * 180.0 / Math.PI;
        while (angDeg > 90) angDeg -= 180;
        while (angDeg < -90) angDeg += 180;

        d.setActiveLayer(layerText);
        d.drawText(midX, midY - (textScale * 0.4), textScale, angDeg, safeText(lbl));
      } else {
        // Draw curve
        curveCount++;
        const r = getSafeCoord(course.radius);
        let solved = false;

        if (r > 0.001) {
          try {
            const cx = (p1.x + p2.x) / 2;
            const cy = (p1.y + p2.y) / 2;
            const chord = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
            const halfChord = chord / 2;
            let dSq = r * r - halfChord * halfChord;
            if (dSq < 0) dSq = 0;
            const dd = Math.sqrt(dSq);

            const chordLen = chord > 1e-9 ? chord : 1e-9;
            const perpChordX = -(p2.y - p1.y) / chordLen;
            const perpChordY = (p2.x - p1.x) / chordLen;

            const curveLeft = (course.curveDirection || '').toLowerCase() === 'left';
            const sign = curveLeft ? 1 : -1;
            const centX = cx + sign * perpChordX * dd;
            const centY = cy + sign * perpChordY * dd;

            let startAng = Math.atan2(p1.y - centY, p1.x - centX) * 180 / Math.PI;
            let endAng = Math.atan2(p2.y - centY, p2.x - centX) * 180 / Math.PI;
            if (startAng < 0) startAng += 360;
            if (endAng < 0) endAng += 360;

            if (!curveLeft) { [startAng, endAng] = [endAng, startAng]; }

            d.setActiveLayer(layerBoundary);
            if (d.version === 'R2000') {
              d.drawArc(centX, centY, r, startAng, endAng);
            } else {
              const arcPoints = [];
              const numSteps = Math.max(16, Math.min(100, Math.ceil((r * Math.abs(endAng - startAng) * Math.PI / 180) / (textScale * 0.4))));
              const startRad = startAng * Math.PI / 180;
              const endRad = endAng * Math.PI / 180;
              let diffRad = endRad - startRad;
              if (diffRad < 0) diffRad += 2 * Math.PI;
              for (let step = 0; step <= numSteps; step++) {
                const currentRad = startRad + (diffRad * step / numSteps);
                arcPoints.push([centX + r * Math.cos(currentRad), centY + r * Math.sin(currentRad)]);
              }
              d.drawPolyline(arcPoints, false);
            }

            const midX = cx + perpX;
            const midY = cy + perpY;

            const delta = course.delta != null ? `Δ=${course.delta.toFixed(2)}°` : '';
            const arcL = course.arcLength != null ? `L=${course.arcLength.toFixed(2)}'` : '';
            const radS = `R=${r.toFixed(2)}'`;
            const chd = course.chordDistance != null ? `CH=${course.chordDistance.toFixed(2)}'` : '';
            const curveLbl = `C${curveCount}  ${delta}  ${arcL}  ${radS}  ${chd}`.trim();

            const chordAzRad = Math.atan2(dx, dy);
            let chordAngDeg = 90.0 - chordAzRad * 180.0 / Math.PI;
            while (chordAngDeg > 90) chordAngDeg -= 180;
            while (chordAngDeg < -90) chordAngDeg += 180;

            d.setActiveLayer(layerText);
            d.drawText(midX, midY - (textScale * 0.4), textScale * 0.9, chordAngDeg, safeText(curveLbl));
            solved = true;
          } catch { /* fallback to chord */ }
        }

        if (!solved) {
          d.setActiveLayer(layerBoundary);
          d.drawPolyline([[p1.x, p1.y], [p2.x, p2.y]], false, heavyWidth, heavyWidth);
          const midX = (p1.x + p2.x) / 2 + perpX;
          const midY = (p1.y + p2.y) / 2 + perpY;

          const chordAzRad = Math.atan2(dx, dy);
          let chordAngDeg = 90.0 - chordAzRad * 180.0 / Math.PI;
          while (chordAngDeg > 90) chordAngDeg -= 180;
          while (chordAngDeg < -90) chordAngDeg += 180;

          d.setActiveLayer(layerText);
          d.drawText(midX, midY - (textScale * 0.4), textScale * 0.9, chordAngDeg, safeText(`C${curveCount} [CHORD-APPROX]`));
        }
      }
    }

    // Draw visual error misclosure gap line per parcel
    const lastPt = pts[pts.length - 1];
    const firstPt = pts[0];
    const closeGap = Math.hypot(lastPt.y - firstPt.y, lastPt.x - firstPt.x);
    if (closeGap > 0.05) {
      d.setActiveLayer(layerError);
      d.drawLine(lastPt.x, lastPt.y, firstPt.x, firstPt.y);

      const errMidX = (lastPt.x + firstPt.x) / 2;
      const errMidY = (lastPt.y + firstPt.y) / 2;
      const errDx = firstPt.x - lastPt.x;
      const errDy = firstPt.y - lastPt.y;
      const errLen = Math.hypot(errDx, errDy) || 1e-9;
      const errPerpX = -errDy / errLen * offsetDistance;
      const errPerpY = errDx / errLen * offsetDistance;

      d.setActiveLayer(layerText);
      d.drawText(errMidX + errPerpX, errMidY + errPerpY, textScale * 0.75, 0, safeText(`${safeName} GAP: ${closeGap.toFixed(4)}'`));
    }

    // Closing POB node circle
    d.setActiveLayer(layerPoints);
    d.drawCircle(pts[0].x, pts[0].y, nodeRadius * 1.5);

    // POC → POB tie run on this parcel's `<prefix>_POB` layer (if any).
    if (tieDrawable) {
      drawCommencementTie(
        d, layerTie, tiePath, parcel.commencementCourses,
        parcel.referencePoint || (parcel.referencePointName ? { name: parcel.referencePointName } : null),
        { textScale, nodeRadius }
      );
    }

    // Centroid Lot Labeling (draw the text label at centroid if pts.length >= 3)
    if (pts.length >= 3) {
      let sumX = 0, sumY = 0;
      for (const p of pts) {
        sumX += p.x;
        sumY += p.y;
      }
      const centX = sumX / pts.length;
      const centY = sumY / pts.length;
      d.setActiveLayer(layerText);
      // Place the label in the center of the lot with a slightly larger font size for readability
      d.drawText(centX, centY, textScale * 1.5, 0, safeText(rawName));
    }
  });

  // Annotations North Arrow
  d.setActiveLayer(LAYER_ANNOT);
  const naX = maxX + rangeX * 0.08 + (textScale * 5);
  const naY = maxY;
  const naLen = textScale * 6;
  d.drawLine(naX, naY - naLen, naX, naY + naLen);
  d.drawLine(naX, naY + naLen, naX - (textScale * 1.2), naY + (textScale * 3.5));
  d.drawLine(naX, naY + naLen, naX + (textScale * 1.2), naY + (textScale * 3.5));
  d.drawText(naX - (textScale * 0.6), naY + naLen + (textScale * 1.5), textScale * 2.0, 0, safeText('N'));

  // Scale bar
  let sbLen = Math.round(maxRange / 4 / 10) * 10;
  if (Number.isNaN(sbLen) || !Number.isFinite(sbLen) || sbLen < 10) sbLen = 10;
  const sbX = minX;
  const sbY = minY - rangeY * 0.08 - (textScale * 5);
  d.drawLine(sbX, sbY, sbX + sbLen, sbY);
  d.drawLine(sbX, sbY, sbX, sbY + textScale * 1.2);
  d.drawLine(sbX + sbLen / 2, sbY, sbX + sbLen / 2, sbY + textScale * 1.2);
  d.drawLine(sbX + sbLen, sbY, sbX + sbLen, sbY + textScale * 1.2);
  d.drawText(sbX, sbY - (textScale * 1.8), textScale * 0.85, 0, safeText('0'));
  d.drawText(sbX + sbLen / 2, sbY - (textScale * 1.8), textScale * 0.85, 0, safeText(`${sbLen / 2}`));
  d.drawText(sbX + sbLen, sbY - (textScale * 1.8), textScale * 0.85, 0, safeText(`${sbLen} Feet`));

  // Combined Surveyor Title block
  const tbX = maxX + rangeX * 0.08 + (textScale * 1.5);
  const tbY = minY;
  const ts = textScale * 1.1;
  const titleLines = [
    'BOUNDARY.IQ PLATFORM',
    'SPATIALLY ALIGNED BLUEPRINT',
    `TOTAL PARCELS: ${parcels.length}`,
    `TOTAL AREA:    ${(getSafeCoord(totalArea) || 0).toFixed(4)} AC`,
    `TOTAL PERIM:   ${(getSafeCoord(totalPerimeter) || 0).toFixed(2)} FT`,
    `REF MONUMENT:  ${safeText(parcels[0].referencePointName || 'SHARED LOCAL REF')}`,
    `DATE:          ${new Date().toISOString().slice(0, 10)}`,
    'MATH COMPILATION ONLY.',
    'NO FIELD SURVEY PERFORMED.',
  ];
  for (let ti = 0; ti < titleLines.length; ti++) {
    d.drawText(tbX, tbY + ti * ts * 1.6, ts, 0, safeText(titleLines[ti]));
  }

  return d.toDxfString();
}

/**
 * Helper to auto-save .dxf, _COGO.txt, and _Points.csv files alongside the source file.
 */
export function saveToSourceDir(dxfString, sourceFilePath, stations, courses, meta, hasSelfIntersection, linearError) {
  if (!sourceFilePath) return null;
  try {
    const resolvedPath = path.resolve(sourceFilePath);
    const sourceDir = path.dirname(resolvedPath);
    if (!fs.existsSync(sourceDir)) {
      return null;
    }
    const baseName = path.parse(resolvedPath).name;

    // 1. Write DXF
    const dxfPath = path.join(sourceDir, `${baseName}__B_dxf.dxf`);
    fs.writeFileSync(dxfPath, dxfString, 'utf8');

    // 2. Write COGO Script
    const cogoLines = [
      "// ================================================================",
      `// COGO SCRIPT — ${meta.parcel || baseName}`,
      `// Boundary verified: SelfIntersect=${hasSelfIntersection}, LinearError=${linearError !== null ? linearError.toFixed(4) : '0.000'} ft`,
      "// Generated by BoundaryIQ AI Agent",
      "// ================================================================",
      "",
      "// BEGIN BOUNDARY TRAVERSE",
      "// Point of Beginning: Northing=5000.000, Easting=5000.000",
      "",
    ];

    courses.forEach((c, i) => {
      if ((c.type || '').toLowerCase() === 'line') {
        cogoLines.push(`// Course ${i + 1} — Line`);
        cogoLines.push(`LINE bearing="${c.bearing || ''}" distance=${c.distance || 0}`);
      } else {
        cogoLines.push(`// Course ${i + 1} — Curve (${c.curveDirection || 'Right'})`);
        cogoLines.push(`CURVE radius=${c.radius || 0} arcLength=${c.arcLength || 0} delta="${c.delta || ''}" direction="${c.curveDirection || 'Right'}" chordBearing="${c.chordBearing || ''}" chordDist=${c.chordDistance || 0}`);
      }
      cogoLines.push("");
    });
    cogoLines.push("// END BOUNDARY TRAVERSE");
    cogoLines.push("// Return to Point of Beginning");

    const cogoPath = path.join(sourceDir, `${baseName}_COGO.txt`);
    fs.writeFileSync(cogoPath, cogoLines.join("\n"), "utf8");

    // 3. Write points list
    if (stations && stations.length > 0) {
      const ptLines = ["PT,Northing,Easting"];
      stations.forEach((s, i) => {
        ptLines.push(`${i},${s.northing.toFixed(3)},${s.easting.toFixed(3)}`);
      });
      const ptsPath = path.join(sourceDir, `${baseName}_Points.csv`);
      fs.writeFileSync(ptsPath, ptLines.join("\n"), "utf8");
    }

    console.log(`[OUTPUT MIRROR] Auto-saved files to source directory: ${sourceDir}`);
    return { dxfPath, cogoPath };
  } catch (err) {
    console.error('[OUTPUT MIRROR] Failed to save to source directory:', err.message);
    return null;
  }
}
