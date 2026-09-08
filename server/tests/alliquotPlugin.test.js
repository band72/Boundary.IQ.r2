import { describe, it, expect, beforeEach } from 'vitest';
import { PluginRegistry, AlliquotPlugin, PLSSDeedManager, solveSectionalDeed, PLSS_SYSTEM_PROMPT, buildPlssQueryPrompt } from '../plugins/index.js';

describe('Alliquot Plugin (PLSS Aliquot Resolver & Subdivider)', () => {
  let registry;
  let aliquot;

  beforeEach(async () => {
    registry = new PluginRegistry();
    aliquot = new AlliquotPlugin();
    await registry.register(aliquot);
  });

  it('should parse aliquot description into structured PLSS metadata', () => {
    const rawText = 'The NW 1/4 of the SE 1/4 of Section 15, Township 2 South, Range 24 East';
    const parsed = aliquot.parse(rawText);

    expect(parsed).toBeDefined();
    expect(parsed.section).toBe(15);
    expect(parsed.township).toBe('2S');
    expect(parsed.range).toBe('24E');
    expect(parsed.nominalAcres).toBe(40);
  });

  it('should calculate correct nominal acreage for half and quarter subdivisions', () => {
    expect(aliquot.calculateNominalAcres(['NW 1/4', 'SE 1/4'])).toBe(40);
    expect(aliquot.calculateNominalAcres(['N 1/2', 'NE 1/4'])).toBe(80);
    expect(aliquot.calculateNominalAcres(['SW 1/4'])).toBe(160);
    expect(aliquot.calculateNominalAcres([])).toBe(640);
  });

  it('should solve a standard aliquot deed matching ground truth DEED_0001', () => {
    const text = 'The Southwest Quarter of the Northwest Quarter of Section 23, Township 3 N, Range 19 W, Leon County, Florida.';
    const solved = aliquot.solve(text);

    expect(solved.category).toBe('Standard Aliquot Subdivision');
    expect(solved.str.section).toBe(23);
    expect(solved.acreage).toBe(40.0);
    expect(solved.areaSqFt).toBe(1742400.0);

    // Ground truth bbox for DEED_0001: [0.0, 2640.0, 1320.0, 3960.0]
    expect(solved.bboxFeet).toEqual([0.0, 2640.0, 1320.0, 3960.0]);
    expect(solved.bboxNormalized).toEqual([0.0, 0.5, 0.25, 0.75]);
    expect(solved.breakdownStepsCot.length).toBeGreaterThan(0);
  });

  it('should solve a "Less & Except" subtraction deed matching ground truth DEED_0005', () => {
    const text = 'The Southeast Quarter of the Southeast Quarter of Section 15, Township 12 N, Range 3 W, Orange County, Florida, LESS AND EXCEPT the North 300 feet thereof.';
    const solved = aliquot.solve(text);

    expect(solved.category).toBe('Less & Except Subtraction');
    expect(solved.str.section).toBe(15);
    // Ground truth: Gross 40.00 ac - 9.0909 ac = 30.9091 ac
    expect(solved.acreage).toBeCloseTo(30.9091, 2);
    expect(solved.areaSqFt).toBe(1346400.0);

    // Ground truth bbox for DEED_0005: [3960.0, 0.0, 5280.0, 1020.0]
    expect(solved.bboxFeet).toEqual([3960.0, 0.0, 5280.0, 1020.0]);
    expect(solved.bboxNormalized[0]).toBe(0.75);
    expect(solved.bboxNormalized[1]).toBe(0.0);
    expect(solved.bboxNormalized[2]).toBe(1.0);
  });

  it('should load ground-truth dataset and generate few-shot context prompts', async () => {
    const manager = new PLSSDeedManager();
    const loaded = await manager.load();

    // The ground-truth corpus lives outside the repo (DEFAULT_DEEDS_DIR); when it
    // is not present on the machine, load() returns false and there is nothing to
    // assert. When it IS present we only check structural invariants — exact
    // acreage values are data that drifts between corpus revisions.
    if (loaded) {
      const deed1 = manager.getDeed('DEED_0001');
      expect(deed1).toBeDefined();
      expect(typeof deed1.acreage).toBe('number');
      expect(deed1.acreage).toBeGreaterThan(0);

      const fewShot = manager.getFewShotExamples('Standard Aliquot Subdivision', 2);
      expect(fewShot).toContain('DEED_0001');

      const prompt = aliquot.buildPrompt('SW 1/4 of Section 10', { useFewShot: true });
      expect(prompt).toContain('Please breakdown the following sectionalized land legal description:');
    }
  });

  it('should execute aliquot:solve hook via PluginRegistry', async () => {
    const text = 'The Southeast Quarter of Section 33, Township 13 S, Range 20 E, Leon County, Florida, LESS AND EXCEPT the East 50 feet thereof.';
    const result = await registry.executeBail('aliquot:solve', text);

    expect(result).toBeDefined();
    expect(result.str.section).toBe(33);
    expect(result.category).toBe('Less & Except Subtraction');
    expect(result.courses).toHaveLength(4);
  });
});
