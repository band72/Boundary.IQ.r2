import { describe, it, expect } from 'vitest';
import { deriveActiveCommencement } from './commencement.js';

const TIE = [
  { northing: 4700, easting: 5000 },
  { northing: 5000, easting: 5000 },
];

describe('deriveActiveCommencement', () => {
  it('returns empty geometry for a null result', () => {
    const d = deriveActiveCommencement(null);
    expect(d.referencePoint).toBeNull();
    expect(d.commencementPath).toEqual([]);
    expect(d.commencementCourses).toEqual([]);
    expect(d.commencementSegments).toEqual([]);
  });

  it('reads the active tract\'s traverse object first', () => {
    const result = {
      tracts: [
        { traverse: { referencePoint: { name: 'A' }, commencementPath: [], commencementCourses: [] }, commencementSegments: [{ bearing: 'N' }] },
        { traverse: { referencePoint: { name: 'B' }, commencementPath: TIE, commencementCourses: [{ bearing: 'S' }] }, commencementSegments: [{ bearing: 'S' }], referencePointName: 'B corner' },
      ],
    };
    const d = deriveActiveCommencement(result, 1);
    expect(d.referencePoint.name).toBe('B');
    expect(d.commencementPath).toBe(TIE);
    expect(d.referencePointName).toBe('B corner');
    expect(d.commencementSegments).toEqual([{ bearing: 'S' }]);
  });

  it('falls back to the top-level result (single-parcel compute)', () => {
    const result = { referencePoint: { name: 'Sec cor' }, commencementPath: TIE, commencementCourses: [], referencePointName: 'Sec cor' };
    const d = deriveActiveCommencement(result, 0);
    expect(d.commencementPath).toBe(TIE);
    expect(d.referencePoint.name).toBe('Sec cor');
  });

  it('falls back to manualCommencement segments for the regex path', () => {
    const result = { stations: [1, 2], commencementPath: [] };
    const manual = { segments: [{ bearing: 'N00°00\'00"E', distance: 250 }], referencePointName: 'Monument 4' };
    const d = deriveActiveCommencement(result, 0, manual);
    expect(d.commencementSegments).toBe(manual.segments);
    expect(d.referencePointName).toBe('Monument 4');
    expect(d.commencementPath).toEqual([]); // no computed path yet
  });

  it('coerces non-array geometry to []', () => {
    const d = deriveActiveCommencement({ traverse: { commencementPath: 'nope', commencementCourses: null } });
    expect(d.commencementPath).toEqual([]);
    expect(d.commencementCourses).toEqual([]);
  });
});
