// dxfRoutes.test.js — HTTP-level tests for the DXF + traverse routes.
// Auth middleware is stubbed so the request-mapping / QC-gate / filename logic
// can be exercised directly.

import { describe, it, expect, vi, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => { req.user = { id: 1, role: 'admin' }; next(); },
  requireRole: () => (req, _res, next) => next(),
  requirePlan: () => (req, _res, next) => next(),
  trackDeedUsage: (req, _res, next) => next(),
}));

let app;

beforeAll(async () => {
  const dxfRouter = (await import('../routes/dxf.js')).default;
  const traverseRouter = (await import('../routes/traverse.js')).default;
  app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/dxf', dxfRouter);
  app.use('/api/traverse', traverseRouter);
});

const SQUARE = {
  stations: [
    { northing: 5000, easting: 5000 },
    { northing: 5000, easting: 5150 },
    { northing: 5150, easting: 5150 },
    { northing: 5150, easting: 5000 },
  ],
  courses: [
    { type: 'Line', bearing: 'N90°00\'00"E', distance: 150 },
    { type: 'Line', bearing: 'N00°00\'00"E', distance: 150 },
    { type: 'Line', bearing: 'S90°00\'00"W', distance: 150 },
    { type: 'Line', bearing: 'S00°00\'00"W', distance: 150 },
  ],
};

describe('POST /api/dxf/generate', () => {
  it('maps book/page into the layer names + Content-Disposition filename', async () => {
    const res = await request(app).post('/api/dxf/generate').send({
      ...SQUARE, parcel: 'LOT 5', book: '4021', page: '88', units: 'Feet',
      commencementPath: [
        { northing: 4800, easting: 5000 },
        { northing: 5000, easting: 5000 },
      ],
      commencementCourses: [{ bearing: 'N00°00\'00"E', distance: 200 }],
      referencePoint: { name: 'SE cor Sec 12', northing: 4800, easting: 5000 },
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('4021_88.dxf');
    expect(res.text).toContain('4021_88_PARCEL');
    expect(res.text).toContain('4021_88_POB');
  });

  it('honours dxfVersion=R2000 (AC1015 header, LWPOLYLINE, mixed case)', async () => {
    const res = await request(app).post('/api/dxf/generate').send({
      ...SQUARE, parcel: 'lot5', book: 'A', page: 'b', units: 'Feet', dxfVersion: 'R2000',
    });
    expect(res.status).toBe(200);
    expect(res.text).toContain('AC1015');
    expect(res.text).toContain('LWPOLYLINE');
    expect(res.text).toContain('A_b_PARCEL'); // case preserved at R2000
  });

  it('blocks output when closure QC fails, and forces through with the override header', async () => {
    const bad = { ...SQUARE, linearError: 12.5 };
    const blocked = await request(app).post('/api/dxf/generate').send(bad);
    expect(blocked.status).toBe(422);
    expect(blocked.body.qcFail).toBe('closureError');

    const forced = await request(app)
      .post('/api/dxf/generate')
      .set('X-Override-QC', 'true')
      .send(bad);
    expect(forced.status).toBe(200);
    expect(forced.text).toContain('EOF');
  });

  it('rejects a request with fewer than 2 stations', async () => {
    const res = await request(app).post('/api/dxf/generate').send({ stations: [{ northing: 1, easting: 1 }], courses: [] });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/traverse/compute', () => {
  it('forwards commencementSegments and returns the surfaced tie geometry', async () => {
    const res = await request(app).post('/api/traverse/compute').send({
      pointOfBeginning: { northing: 5000, easting: 5000 },
      units: 'Feet',
      courses: SQUARE.courses,
      commencementSegments: [
        { type: 'Line', bearing: 'S00°00\'00"W', distance: 250 },
      ],
      referencePointName: 'Section corner',
    });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.commencementPath)).toBe(true);
    expect(res.body.commencementPath.length).toBeGreaterThanOrEqual(2);
    const end = res.body.commencementPath[res.body.commencementPath.length - 1];
    expect(Math.hypot(end.northing - 5000, end.easting - 5000)).toBeLessThan(1e-6);
    expect(res.body.referencePoint?.name).toBe('Section corner');
  });

  it('returns null / [] tie geometry when no commencement is supplied', async () => {
    const res = await request(app).post('/api/traverse/compute').send({
      pointOfBeginning: { northing: 5000, easting: 5000 },
      units: 'Feet',
      courses: SQUARE.courses,
    });
    expect(res.status).toBe(200);
    expect(res.body.referencePoint).toBeNull();
    expect(res.body.commencementPath).toEqual([]);
  });
});
