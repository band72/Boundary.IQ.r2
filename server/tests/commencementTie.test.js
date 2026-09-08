// commencementTie.test.js — Point of Commencement → Point of Beginning tie run
// and the DXF `<book>_<page>_parcel` / `<book>_<page>_pob` layer naming.

import { describe, it, expect } from 'vitest';
import * as traverse from '../services/Scripting/traverse.js';
import {
  bookPagePrefix,
  sanitizeLayerToken,
  generateDxf,
  generateCombinedDxf,
} from '../services/dxfExport.js';
import { generateGeoJson, generateLandXml } from '../services/exportService.js';
import { extractRecordingReference } from '../services/Scripting/deedTextSolver.js';

// A simple ~square boundary (closure is irrelevant for these assertions).
const SQUARE_STATIONS = [
  { easting: 5000, northing: 5000 },
  { easting: 5150, northing: 5000 },
  { easting: 5150, northing: 5150 },
  { easting: 5000, northing: 5150 },
];
const SQUARE_COURSES = [
  { type: 'Line', bearing: 'N45°00\'00"E', distance: 150 },
  { type: 'Line', bearing: 'N45°00\'00"W', distance: 150 },
  { type: 'Line', bearing: 'S45°00\'00"W', distance: 150 },
  { type: 'Line', bearing: 'S45°00\'00"E', distance: 150 },
];

// From server/services/Scripting/interceptors.js — a real commencement run.
const RIDGECREST_COURSES = [
  { type: 'Line', bearing: 'N04°49\'00"E', distance: 128.01 },
  { type: 'Line', bearing: 'S86°00\'00"E', distance: 56.00 },
  { type: 'Line', bearing: 'S25°45\'37"E', distance: 147.44 },
  { type: 'Line', bearing: 'N86°00\'00"W', distance: 131.00 },
];
const RIDGECREST_COMMENCEMENT = [
  { type: 'Line', bearing: 'S04°12\'00"W', distance: 712.80 },
  { type: 'Line', bearing: 'N86°00\'00"W', distance: 336.50 },
];

describe('sanitizeLayerToken', () => {
  it('keeps only alphanumerics', () => {
    expect(sanitizeLayerToken('Bk 1234')).toBe('Bk1234');
    expect(sanitizeLayerToken(' 567/A ')).toBe('567A');
    expect(sanitizeLayerToken('O.R. 88')).toBe('OR88');
  });
  it('returns empty string for nullish input', () => {
    expect(sanitizeLayerToken(null)).toBe('');
    expect(sanitizeLayerToken(undefined)).toBe('');
    expect(sanitizeLayerToken('—')).toBe('');
  });
});

describe('bookPagePrefix', () => {
  it('joins sanitized book and page', () => {
    expect(bookPagePrefix({ book: '1234', page: '567' })).toBe('1234_567');
    expect(bookPagePrefix({ book: '4021', page: '88' })).toBe('4021_88');
    // Non-alphanumerics are stripped; letters the user typed are kept + uppercased.
    expect(bookPagePrefix({ book: 'Bk 1234', page: '567/A' })).toBe('BK1234_567A');
  });
  it('falls back to the parcel id when book/page is incomplete', () => {
    expect(bookPagePrefix({ parcel: 'Lot 14, Block B' })).toBe('LOT14BLOCKB');
    expect(bookPagePrefix({ book: '1234' })).toBe('PARCEL'); // page missing
    expect(bookPagePrefix({})).toBe('PARCEL');
  });
  it('truncates so `${prefix}_PARCEL` fits the R12 31-char layer limit', () => {
    const p = bookPagePrefix({ book: '1'.repeat(20), page: '2'.repeat(20) });
    expect(p.length).toBe(31 - '_PARCEL'.length); // 24
    expect(`${p}_PARCEL`.length).toBeLessThanOrEqual(31);
  });
});

describe('traverse.compute — commencement geometry', () => {
  const pob = { northing: 5000, easting: 5000 };

  it('surfaces referencePoint + commencementPath ending exactly at the POB', () => {
    const r = traverse.compute({
      pointOfBeginning: pob,
      courses: RIDGECREST_COURSES.map(c => ({ ...c })),
      units: 'Feet',
      isOpenEnded: false,
      commencementSegments: RIDGECREST_COMMENCEMENT.map(c => ({ ...c })),
      referencePointName: 'Southeast corner of Lot 1, Block 2, Ridgecrest',
    });

    expect(Array.isArray(r.commencementPath)).toBe(true);
    expect(r.commencementPath).toHaveLength(RIDGECREST_COMMENCEMENT.length + 1);

    const end = r.commencementPath[r.commencementPath.length - 1];
    expect(Math.hypot(end.northing - pob.northing, end.easting - pob.easting)).toBeLessThan(1e-6);

    expect(r.referencePoint).toBeTruthy();
    expect(r.referencePoint.name).toBe('Southeast corner of Lot 1, Block 2, Ridgecrest');
    // The POR is a meaningful distance away from the POB.
    expect(Math.hypot(r.referencePoint.northing - pob.northing, r.referencePoint.easting - pob.easting))
      .toBeGreaterThan(100);

    expect(r.commencementCourses).toHaveLength(RIDGECREST_COMMENCEMENT.length);
  });

  it('returns null / [] when the deed begins directly at the POB', () => {
    const r = traverse.compute({
      pointOfBeginning: pob,
      courses: RIDGECREST_COURSES.map(c => ({ ...c })),
      units: 'Feet',
    });
    expect(r.referencePoint).toBeNull();
    expect(r.commencementPath).toEqual([]);
    expect(r.commencementCourses).toEqual([]);
  });

  it('rejects a degenerate commencement run that collapses onto the POB', () => {
    const r = traverse.compute({
      pointOfBeginning: pob,
      courses: RIDGECREST_COURSES.map(c => ({ ...c })),
      units: 'Feet',
      commencementSegments: [{ type: 'Line', bearing: 'N00°00\'00"E', distance: 0 }],
      referencePointName: 'Zero-length tie',
    });
    expect(r.referencePoint).toBeNull();
    expect(r.commencementPath).toEqual([]);
  });

  it('handles a curve in the commencement run and still lands on the POB', () => {
    const r = traverse.compute({
      pointOfBeginning: pob,
      courses: RIDGECREST_COURSES.map(c => ({ ...c })),
      units: 'Feet',
      commencementSegments: [
        { type: 'Line', bearing: 'S10°00\'00"W', distance: 300 },
        { type: 'Curve', radius: 500, delta: '20°00\'00"', arcLength: 174.53, curveDirection: 'Left' },
        { type: 'Line', bearing: 'S30°00\'00"W', distance: 120 },
      ],
      referencePointName: 'Curved tie',
    });
    expect(r.commencementPath.length).toBeGreaterThanOrEqual(2);
    const end = r.commencementPath[r.commencementPath.length - 1];
    expect(Math.hypot(end.northing - pob.northing, end.easting - pob.easting)).toBeLessThan(1e-6);
    expect(r.referencePoint).toBeTruthy();
  });
});

describe('generateDxf — book/page layers', () => {
  const meta = { parcel: 'TEST PARCEL', book: '1234', page: '567', units: 'Feet' };

  it('draws the boundary on `<book>_<page>_PARCEL` and no _POB layer without a tie', () => {
    const dxf = generateDxf(SQUARE_STATIONS, [], SQUARE_COURSES, meta, {});
    expect(dxf).toContain('1234_567_PARCEL');
    expect(dxf).not.toContain('1234_567_POB');
  });

  it('draws the tie polyline on `<book>_<page>_POB` when a commencement path is supplied', () => {
    const commencementPath = [
      { northing: 4750, easting: 5000 },
      { northing: 5000, easting: 5000 },
    ];
    const dxf = generateDxf(SQUARE_STATIONS, [], SQUARE_COURSES, meta, {
      commencementPath,
      commencementCourses: [{ bearing: 'N00°00\'00"E', distance: 250 }],
      referencePoint: { name: 'SE COR SEC 12', northing: 4750, easting: 5000 },
    });
    expect(dxf).toContain('1234_567_POB');
    // A POLYLINE entity must sit on the _POB layer.
    expect(dxf).toMatch(/POLYLINE\n\s*8\n1234_567_POB/);
    // Layer table entry + at least one entity reference.
    expect((dxf.match(/1234_567_POB/g) || []).length).toBeGreaterThan(1);
  });

  it('keeps the legacy numeric 5th argument working (bustCourseIndex)', () => {
    const dxf = generateDxf(SQUARE_STATIONS, [], SQUARE_COURSES, meta, 1);
    expect(dxf).toContain('C-PROP-BUST');
    expect(dxf).toContain('1234_567_PARCEL');
  });

  it('falls back to a parcel-id layer name when book/page is absent', () => {
    const dxf = generateDxf(SQUARE_STATIONS, [], SQUARE_COURSES, { parcel: 'Lot 9', units: 'Feet' }, {});
    expect(dxf).toContain('LOT9_PARCEL');
  });
});

describe('generateCombinedDxf — per-parcel book/page layers', () => {
  it('names each parcel layer from its own book/page and draws its tie', () => {
    const parcels = [
      {
        parcelName: 'Parcel A',
        book: '900', page: '11',
        stations: SQUARE_STATIONS,
        adjustedStations: SQUARE_STATIONS,
        courses: SQUARE_COURSES,
        commencementPath: [
          { northing: 4800, easting: 5000 },
          { northing: 5000, easting: 5000 },
        ],
        commencementCourses: [{ bearing: 'N00°00\'00"E', distance: 200 }],
        referencePointName: 'NW corner',
      },
    ];
    const dxf = generateCombinedDxf(parcels);
    expect(dxf).toContain('900_11_PARCEL');
    expect(dxf).toContain('900_11_POB');
    expect(dxf).toMatch(/POLYLINE\n\s*8\n900_11_POB/);
  });
});

describe('extractRecordingReference', () => {
  it('reads O.R. / Deed Book + Page forms', () => {
    expect(extractRecordingReference('... recorded in O.R. Book 1234, Page 567, of the Public Records ...'))
      .toEqual({ book: '1234', page: '567', instrumentNumber: null });
    expect(extractRecordingReference('being the land conveyed in Deed Book 4021 Page 88'))
      .toMatchObject({ book: '4021', page: '88' });
    expect(extractRecordingReference('Official Records Volume 12 Page 3'))
      .toMatchObject({ book: '12', page: '3' });
  });

  it('reads Liber / Folio (NY, MD, MI)', () => {
    expect(extractRecordingReference('recorded in Liber 4567, Folio 89'))
      .toMatchObject({ book: '4567', page: '89' });
  });

  it('reads a bare "Book N, Page N" but never a Plat / Map / Condominium book', () => {
    expect(extractRecordingReference('as described in Book 900, Page 11'))
      .toMatchObject({ book: '900', page: '11' });
    expect(extractRecordingReference('Lot 5 of the plat thereof recorded in Plat Book 12, Page 34'))
      .toEqual({ book: null, page: null, instrumentNumber: null });
    expect(extractRecordingReference('per Map Book 7, Page 2'))
      .toMatchObject({ book: null, page: null });
  });

  it('reads instrument / document / reception / CFN numbers', () => {
    expect(extractRecordingReference('Instrument No. 2019-004512').instrumentNumber).toBe('2019-004512');
    expect(extractRecordingReference('Reception Number 20180012345').instrumentNumber).toBe('20180012345');
    expect(extractRecordingReference('CFN 2021012345678').instrumentNumber).toBe('2021012345678');
  });

  it('returns all-null for text with no recording reference', () => {
    expect(extractRecordingReference('THENCE North 45 degrees East 100 feet to the Point of Beginning.'))
      .toEqual({ book: null, page: null, instrumentNumber: null });
    expect(extractRecordingReference(null)).toEqual({ book: null, page: null, instrumentNumber: null });
  });
});

describe('export parity — GeoJSON / LandXML commencement tie', () => {
  const stations = [
    { easting: 5000, northing: 5000 },
    { easting: 5150, northing: 5000 },
    { easting: 5150, northing: 5150 },
    { easting: 5000, northing: 5150 },
  ];
  const meta = {
    parcel: 'TEST', units: 'Feet',
    referencePoint: { name: 'SE cor Sec 12', northing: 4700, easting: 5000 },
    commencementPath: [
      { northing: 4700, easting: 5000 },
      { northing: 5000, easting: 5000 },
    ],
  };

  it('GeoJSON adds a commencement-tie LineString feature when a path is present', () => {
    const fc = JSON.parse(generateGeoJson(stations, [], [], meta));
    expect(fc.features).toHaveLength(2);
    const tie = fc.features.find(f => f.properties?.type === 'commencement-tie');
    expect(tie).toBeTruthy();
    expect(tie.geometry.type).toBe('LineString');
    expect(tie.geometry.coordinates).toHaveLength(2);
    expect(tie.properties.referencePoint).toBe('SE cor Sec 12');
  });

  it('GeoJSON omits the tie feature when the deed begins at the POB', () => {
    const fc = JSON.parse(generateGeoJson(stations, [], [], { parcel: 'TEST', units: 'Feet' }));
    expect(fc.features).toHaveLength(1);
  });

  it('LandXML adds an <Alignment> for the tie run, and omits it otherwise', () => {
    const withTie = generateLandXml(stations, [], [], meta);
    expect(withTie).toContain('<Alignments name="Commencement">');
    expect(withTie).toContain('desc="Point of Commencement to Point of Beginning tie"');

    const without = generateLandXml(stations, [], [], { parcel: 'TEST', units: 'Feet' });
    expect(without).not.toContain('<Alignments');
  });
});
