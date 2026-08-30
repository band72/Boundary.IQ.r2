import { describe, it, expect } from 'vitest';
import {
  calculateShoelaceArea,
  splitParcelByBearing,
  splitParcelByTargetArea,
  clipParcelExceptions
} from '../services/Scripting/traverse.js';

describe('COGO Parcel Splitting & Topology Engine', () => {

  describe('1. Shoelace Area Calculation', () => {
    it('calculates area of a 100x100 ft square as 10,000 sq ft (0.22956 acres)', () => {
      const square = [
        { northing: 0, easting: 0 },
        { northing: 100, easting: 0 },
        { northing: 100, easting: 100 },
        { northing: 0, easting: 100 }
      ];
      const res = calculateShoelaceArea(square);
      expect(res.areaSqFt).toBeCloseTo(10000, 2);
      expect(res.areaAcres).toBeCloseTo(10000 / 43560, 4);
    });

    it('calculates area of a 200x200 ft square as 40,000 sq ft', () => {
      const square = [
        { northing: 5000, easting: 5000 },
        { northing: 5200, easting: 5000 },
        { northing: 5200, easting: 5200 },
        { northing: 5000, easting: 5200 }
      ];
      const res = calculateShoelaceArea(square);
      expect(res.areaSqFt).toBeCloseTo(40000, 2);
    });
  });

  describe('2. Split Parcel By Bearing (Line Cut)', () => {
    it('splits a 100x100 square in half vertically with a North-South cut line at E=50', () => {
      const square = [
        { northing: 0, easting: 0 },
        { northing: 100, easting: 0 },
        { northing: 100, easting: 100 },
        { northing: 0, easting: 100 }
      ];
      const pivot = { northing: 50, easting: 50 };
      const res = splitParcelByBearing(square, pivot, 'N00°00\'00"E');

      expect(res.parcelA).toBeDefined();
      expect(res.parcelB).toBeDefined();
      expect(res.parcelA.areaSqFt + res.parcelB.areaSqFt).toBeCloseTo(10000, 1);
      expect(res.parcelA.areaSqFt).toBeCloseTo(5000, 1);
      expect(res.parcelB.areaSqFt).toBeCloseTo(5000, 1);
    });

    it('splits a 200x200 square horizontally with an East-West cut line at N=5100', () => {
      const square = [
        { northing: 5000, easting: 5000 },
        { northing: 5200, easting: 5000 },
        { northing: 5200, easting: 5200 },
        { northing: 5000, easting: 5200 }
      ];
      const pivot = { northing: 5100, easting: 5100 };
      const res = splitParcelByBearing(square, pivot, 'N90°00\'00"E');

      expect(res.parcelA.areaSqFt).toBeCloseTo(20000, 1);
      expect(res.parcelB.areaSqFt).toBeCloseTo(20000, 1);
    });
  });

  describe('3. Split Parcel By Target Acreage', () => {
    it('splits a 435,600 sq ft (10 acre) parcel to extract exactly 4.00 acres', () => {
      // 660 ft x 660 ft square = 435,600 sq ft = 10.0 acres
      const square10Acres = [
        { northing: 0, easting: 0 },
        { northing: 660, easting: 0 },
        { northing: 660, easting: 660 },
        { northing: 0, easting: 660 }
      ];

      const res = splitParcelByTargetArea(square10Acres, 0, 4.0);

      expect(res.targetAreaAcres).toBe(4.0);
      expect(res.parcelA.areaAcres).toBeCloseTo(4.0, 2);
      expect(res.parcelB.areaAcres).toBeCloseTo(6.0, 2);
      expect(res.parcelA.areaSqFt + res.parcelB.areaSqFt).toBeCloseTo(435600, 1);
    });
  });

  describe('4. Clip Parcel Exceptions (Less & Except Net Area)', () => {
    it('calculates net acreage after subtracting exception polygons', () => {
      const parentParcel = [
        { northing: 0, easting: 0 },
        { northing: 1000, easting: 0 },
        { northing: 1000, easting: 1000 },
        { northing: 0, easting: 1000 }
      ]; // 1,000,000 sq ft = 22.9568 acres

      const exception1 = [
        { northing: 100, easting: 100 },
        { northing: 200, easting: 100 },
        { northing: 200, easting: 200 },
        { northing: 100, easting: 200 }
      ]; // 10,000 sq ft exception

      const exception2 = [
        { northing: 500, easting: 500 },
        { northing: 600, easting: 500 },
        { northing: 600, easting: 600 },
        { northing: 500, easting: 600 }
      ]; // 10,000 sq ft exception

      const res = clipParcelExceptions(parentParcel, [exception1, exception2]);

      expect(res.parentAreaSqFt).toBeCloseTo(1000000, 1);
      expect(res.totalExceptionAreaSqFt).toBeCloseTo(20000, 1);
      expect(res.netAreaSqFt).toBeCloseTo(980000, 1);
      expect(res.netAreaAcres).toBeCloseTo(980000 / 43560, 4);
    });
  });
});
