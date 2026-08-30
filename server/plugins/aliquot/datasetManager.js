/**
 * ─── PLSS Dataset Manager ──────────────────────────────────────────────────
 * Loads and manages ground-truthed PLSS deeds dataset located at
 * /home/artwalk/Downloads/PLSS-STR-DEEDS/deeds
 */

import fs from 'fs';
import path from 'path';
import { createChildLogger } from '../../logger.js';

const log = createChildLogger('plssDataset');

export const DEFAULT_DEEDS_DIR = '/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds';

export class PLSSDeedManager {
  constructor(baseDir = DEFAULT_DEEDS_DIR) {
    this.baseDir = baseDir;
    this.metadataPath = path.join(baseDir, 'deeds_metadata.json');
    this.sftPath = path.join(baseDir, 'train_sft_dataset.jsonl');
    this.imagesDir = path.join(baseDir, 'images');
    this.svgDir = path.join(baseDir, 'svg');

    this.records = [];
    this.lookup = new Map();
    this.loaded = false;
  }

  /**
   * Load dataset records into memory.
   */
  async load() {
    if (this.loaded) return true;

    try {
      if (!fs.existsSync(this.metadataPath)) {
        log.warn({ path: this.metadataPath }, 'PLSS deeds metadata file not found');
        return false;
      }

      const content = await fs.promises.readFile(this.metadataPath, 'utf-8');
      this.records = JSON.parse(content);
      this.lookup.clear();

      for (const rec of this.records) {
        this.lookup.set(rec.id, rec);
      }

      this.loaded = true;
      log.info({ count: this.records.length }, 'Loaded PLSS ground-truthed deeds dataset');
      return true;
    } catch (err) {
      log.error({ err: err.message }, 'Failed to load PLSS deeds metadata');
      return false;
    }
  }

  /**
   * Get a deed record by its ID (e.g. 'DEED_0001', 'DEED_0042').
   * @param {string} deedId
   */
  getDeed(deedId) {
    const rec = this.lookup.get(deedId);
    if (!rec) return null;

    return {
      ...rec,
      fullPngPath: path.join(this.baseDir, rec.sketch_png_path || `images/${deedId}.png`),
      fullSvgPath: path.join(this.baseDir, rec.sketch_svg_path || `svg/${deedId}.svg`),
    };
  }

  /**
   * Filter records by category.
   * @param {string} category
   */
  getByCategory(category) {
    if (!category) return this.records;
    return this.records.filter(r => r.category?.toLowerCase() === category.toLowerCase());
  }

  /**
   * Generate formatted few-shot examples for in-context LLM reasoning.
   * @param {string} [category]
   * @param {number} [k=3]
   */
  getFewShotExamples(category = null, k = 3) {
    const samples = (category ? this.getByCategory(category) : this.records).slice(0, k);
    if (samples.length === 0) return '';

    const examples = samples.map(s => {
      const cotText = (s.breakdown_steps_cot || []).map(step => `  ${step}`).join('\n');
      return `### Example [${s.id}] (${s.category}):\n` +
             `Legal Description: "${s.legal_description_formal}"\n` +
             `Breakdown Steps:\n${cotText}\n` +
             `Bounding Box (ft): [${s.bbox_feet.join(', ')}]\n` +
             `Net Acreage: ${s.acreage} Acres`;
    });

    return examples.join('\n\n');
  }

  /**
   * Load JSONL training dataset pairs for model fine-tuning and validation.
   */
  async loadSftDataset() {
    if (!fs.existsSync(this.sftPath)) return [];
    try {
      const content = await fs.promises.readFile(this.sftPath, 'utf-8');
      return content
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line));
    } catch (err) {
      log.error({ err: err.message }, 'Failed to load SFT dataset');
      return [];
    }
  }
}
