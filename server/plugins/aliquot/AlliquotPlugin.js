/**
 * ─── Alliquot (PLSS Aliquot Part Resolver & Subdivider) Plugin ───────────────
 * Provides deterministic parsing, geometry calculation, section subdivision,
 * Boolean difference for "Less & Except" exclusions, and traverse course generation
 * for Public Land Survey System (PLSS) aliquot parts.
 */

import { BasePlugin } from '../base/BasePlugin.js';
import { parsePlss, fractionsToBounds } from '../../services/plssParser.js';
import { solveSectionalDeed } from './solver.js';
import { PLSSDeedManager, DEFAULT_DEEDS_DIR } from './datasetManager.js';
import { PLSS_SYSTEM_PROMPT, buildPlssQueryPrompt } from './prompts.js';

const SECTION_FEET = 5280;

export class AlliquotPlugin extends BasePlugin {
  constructor(options = {}) {
    super({
      name: 'Alliquot',
      version: '1.0.0',
      description: 'PLSS aliquot parts parser, Cartesian coordinate generator, and section subdivision engine'
    });
    this.defaultSectionSize = options.sectionSize || SECTION_FEET;
    this.datasetManager = new PLSSDeedManager(options.datasetDir || DEFAULT_DEEDS_DIR);
  }

  async init(context) {
    await super.init(context);
    // Lazy load dataset if directory exists
    await this.datasetManager.load();
  }

  /**
   * Complete mathematical decomposition and resolution of a PLSS deed.
   * Emits CoT breakdown steps, bounding box [minX, minY, maxX, maxY], normalized [0..1] coords, and net acreage.
   * @param {string} deedText
   * @param {Object} [options]
   */
  solve(deedText, options = {}) {
    return solveSectionalDeed(deedText, options);
  }

  /**
   * Parse aliquot description text into structured PLSS metadata and normalized fractions.
   * @param {string} text
   */
  parse(text) {
    if (!text || typeof text !== 'string') return null;

    const plss = parsePlss(text);
    if (!plss) return null;

    const theoreticalAcres = this.calculateNominalAcres(plss.fractions);

    return {
      township: plss.township,
      range: plss.range,
      section: plss.section,
      fractions: plss.fractions,
      governmentLot: plss.governmentLot,
      confidence: plss.confidence,
      nominalAcres: theoreticalAcres,
      description: this.formatStandardDescription(plss)
    };
  }

  /**
   * Calculate nominal acreage for standard PLSS aliquot subdivisions.
   * A full section is 640 acres.
   * @param {string[]} fractions - e.g. ["NW 1/4", "SE 1/4"]
   * @returns {number}
   */
  calculateNominalAcres(fractions = []) {
    let acreage = 640;
    if (!fractions || fractions.length === 0) return acreage;

    for (const frac of fractions) {
      const upper = frac.toUpperCase();
      if (upper.includes('¼') || upper.includes('1/4') || upper.includes('QUARTER')) {
        acreage /= 4;
      } else if (upper.includes('½') || upper.includes('1/2') || upper.includes('HALF')) {
        acreage /= 2;
      }
    }
    return acreage;
  }

  /**
   * Convert an aliquot parcel into deterministic COGO boundary courses (traverse).
   * @param {Object} plssData - Parsed PLSS object or raw text
   * @param {Object} [options]
   */
  generateTraverse(plssData, options = {}) {
    const data = typeof plssData === 'string' ? this.parse(plssData) : plssData;
    if (!data || !data.section) {
      throw new Error('Invalid PLSS data provided for aliquot traverse generation.');
    }

    const originN = options.originNorthing ?? 5000;
    const originE = options.originEasting ?? 5000;
    const width = options.sectionWidth ?? this.defaultSectionSize;
    const height = options.sectionHeight ?? this.defaultSectionSize;

    // 1. Compute section bounding box
    const sectionBounds = {
      minN: originN,
      maxN: originN + height,
      minE: originE,
      maxE: originE + width,
    };

    // 2. Subdivide bounding box based on aliquot fractions
    const { vertices, areaSqFt, areaAcres } = fractionsToBounds(data.fractions || [], sectionBounds);

    // 3. Generate closed COGO traverse courses from the 4 parcel corners
    const pSW = vertices[0];
    const pNW = vertices[1];
    const pNE = vertices[2];
    const pSE = vertices[3];

    const dEastWest = Math.abs(pNE.easting - pNW.easting);
    const dNorthSouth = Math.abs(pNW.northing - pSW.northing);

    const courses = [
      {
        courseNumber: 1,
        bearing: 'North 00°00\'00" East',
        distance: Number(dNorthSouth.toFixed(2)),
        fromPoint: 'POB (SW Corner)',
        toPoint: 'NW Corner'
      },
      {
        courseNumber: 2,
        bearing: 'North 90°00\'00" East',
        distance: Number(dEastWest.toFixed(2)),
        fromPoint: 'NW Corner',
        toPoint: 'NE Corner'
      },
      {
        courseNumber: 3,
        bearing: 'South 00°00\'00" East',
        distance: Number(dNorthSouth.toFixed(2)),
        fromPoint: 'NE Corner',
        toPoint: 'SE Corner'
      },
      {
        courseNumber: 4,
        bearing: 'South 90°00\'00" West',
        distance: Number(dEastWest.toFixed(2)),
        fromPoint: 'SE Corner',
        toPoint: 'POB (SW Corner)'
      }
    ];

    return {
      classification: 'SECTION_BREAKDOWN',
      pob: { northing: pSW.northing, easting: pSW.easting },
      vertices,
      courses,
      perimeter: Number(((dEastWest + dNorthSouth) * 2).toFixed(2)),
      areaSqFt: Number(areaSqFt.toFixed(2)),
      areaAcres: Number(areaAcres.toFixed(4)),
      nominalAcres: data.nominalAcres,
      legalDescription: this.generateLegalDescription(data, courses, areaAcres)
    };
  }

  /**
   * Format standard surveyor PLSS legal description string.
   */
  formatStandardDescription(plss) {
    const parts = [];
    if (plss.fractions && plss.fractions.length > 0) {
      parts.push(plss.fractions.join(' of the '));
      parts.push('of');
    }
    if (plss.governmentLot) {
      parts.push(`Government Lot ${plss.governmentLot} of`);
    }
    parts.push(`Section ${plss.section},`);
    parts.push(`Township ${plss.township},`);
    parts.push(`Range ${plss.range}`);
    return parts.join(' ');
  }

  /**
   * Produce survey-grade legal description text.
   */
  generateLegalDescription(plssData, courses, areaAcres) {
    const header = `A parcel of land situated in Section ${plssData.section}, Township ${plssData.township}, Range ${plssData.range}, described as follows:`;
    const body = courses.map((c, i) => {
      const prefix = i === 0 ? 'COMMENCING at the Point of Beginning; THENCE' : 'THENCE';
      return `${prefix} ${c.bearing}, a distance of ${c.distance.toFixed(2)} feet;`;
    }).join(' ');

    return `${header} ${body} to the Point of Beginning. Said aliquot tract containing ${areaAcres.toFixed(2)} acres, more or less.`;
  }

  /**
   * Get system prompt for PLSS AI breakdown.
   */
  getSystemPrompt() {
    return PLSS_SYSTEM_PROMPT;
  }

  /**
   * Build query prompt with optional few-shot examples from dataset.
   * @param {string} legalDescription
   * @param {Object} [options]
   */
  buildPrompt(legalDescription, options = {}) {
    const fewShot = options.useFewShot ? this.datasetManager.getFewShotExamples(options.category, options.k || 3) : '';
    return buildPlssQueryPrompt(legalDescription, fewShot);
  }

  getHooks() {
    return {
      /**
       * Full mathematical and geometric solver hook
       */
      'aliquot:solve': (deedText) => {
        return this.solve(deedText);
      },

      /**
       * Parse text for PLSS aliquot parts
       */
      'aliquot:parse': (text) => {
        return this.parse(text);
      },

      /**
       * Generate COGO courses and closure for an aliquot description
       */
      'aliquot:toTraverse': (payload) => {
        const { text, options } = typeof payload === 'string' ? { text: payload, options: {} } : payload;
        return this.generateTraverse(text, options);
      },

      /**
       * Hook into document classification pipeline to identify pure PLSS aliquot deeds
       */
      'doc:classify': (text) => {
        const parsed = this.parse(text);
        if (parsed && parsed.confidence >= 0.8) {
          return {
            classification: 'SECTION_BREAKDOWN',
            metadata: parsed
          };
        }
        return undefined;
      }
    };
  }
}
