/**
 * ─── PLSS Aliquot Mathematical & Geometric Solver ───────────────────────────
 * Decomposes sectionalized land descriptions using strict right-to-left hierarchy,
 * Cartesian section coordinates (5280' x 5280'), Boolean difference for
 * "Less & Except" exclusions, and Chain-of-Thought (CoT) derivation.
 */

const SECTION_SIZE = 5280; // Standard 1-mile section = 5280 ft
const SQFT_PER_ACRE = 43560;

/**
 * Normalizes fraction tokens into standard representation.
 */
function normalizeFraction(token) {
  const t = token.toUpperCase().trim();
  if (/NORTHWEST|NW|N\.W\./.test(t) && /QUARTER|¼|1\/4/.test(t)) return 'NW 1/4';
  if (/NORTHEAST|NE|N\.E\./.test(t) && /QUARTER|¼|1\/4/.test(t)) return 'NE 1/4';
  if (/SOUTHWEST|SW|S\.W\./.test(t) && /QUARTER|¼|1\/4/.test(t)) return 'SW 1/4';
  if (/SOUTHEAST|SE|S\.E\./.test(t) && /QUARTER|¼|1\/4/.test(t)) return 'SE 1/4';
  if (/NORTH|N\./.test(t) && /HALF|½|1\/2/.test(t)) return 'N 1/2';
  if (/SOUTH|S\./.test(t) && /HALF|½|1\/2/.test(t)) return 'S 1/2';
  if (/EAST|E\./.test(t) && /HALF|½|1\/2/.test(t)) return 'E 1/2';
  if (/WEST|W\./.test(t) && /HALF|½|1\/2/.test(t)) return 'W 1/2';
  return token;
}

/**
 * Extract tokens from an aliquot phrase in written order (left-to-right).
 * e.g. "The Northwest Quarter of the Southeast Quarter" -> ["NW 1/4", "SE 1/4"]
 */
function extractAliquotTokens(phrase) {
  const clean = phrase.replace(/\s+/g, ' ');
  const tokens = [];

  // Match words like "Northwest Quarter", "NW 1/4", "North Half", "N 1/2", etc.
  const regex = /\b(?:THE\s+)?(NORTHWEST|NORTHEAST|SOUTHWEST|SOUTHEAST|NORTH|SOUTH|EAST|WEST|NW|NE|SW|SE|N|S|E|W)\s*(?:QUARTER|HALF|1\/4|1\/2|¼|½)\b/gi;
  let match;
  while ((match = regex.exec(clean)) !== null) {
    tokens.push(normalizeFraction(match[0]));
  }
  return tokens;
}

/**
 * Parse dimensional footage strip (e.g. "the North 300 feet", "the East 150 feet of the South 400 feet").
 */
function parseDimensionalStrips(phrase) {
  const strips = [];
  const regex = /\b(?:THE\s+)?(NORTH|SOUTH|EAST|WEST)\s+(\d+(?:\.\d+)?)\s*(?:FEET|FT)\b/gi;
  let match;
  while ((match = regex.exec(phrase)) !== null) {
    strips.push({
      direction: match[1].toUpperCase(),
      distance: parseFloat(match[2])
    });
  }
  return strips;
}

/**
 * Decomposes a parent container bounds given aliquot tokens right-to-left.
 * @param {Array<string>} tokens - Written order tokens (e.g. ["NW 1/4", "SE 1/4"])
 * @param {[number, number, number, number]} initialBounds - [minX, minY, maxX, maxY]
 * @param {Array<string>} cotSteps - Output array to append CoT explanation steps
 */
function reduceBoundsRightToLeft(tokens, initialBounds, cotSteps = []) {
  let [minX, minY, maxX, maxY] = initialBounds;

  // Process right-to-left (from largest container to smallest aliquot parcel)
  const reversed = [...tokens].reverse();

  for (const token of reversed) {
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    switch (token) {
      case 'NW 1/4':
        maxX = midX;
        minY = midY;
        break;
      case 'NE 1/4':
        minX = midX;
        minY = midY;
        break;
      case 'SW 1/4':
        maxX = midX;
        maxY = midY;
        break;
      case 'SE 1/4':
        minX = midX;
        maxY = midY;
        break;
      case 'N 1/2':
        minY = midY;
        break;
      case 'S 1/2':
        maxY = midY;
        break;
      case 'E 1/2':
        minX = midX;
        break;
      case 'W 1/2':
        maxX = midX;
        break;
    }

    const acres = ((maxX - minX) * (maxY - minY)) / SQFT_PER_ACRE;
    cotSteps.push(
      `Apply '${token}'. Bounds reduce to X=[${minX.toFixed(1)}, ${maxX.toFixed(1)}], Y=[${minY.toFixed(1)}, ${maxY.toFixed(1)}], containing ${acres.toFixed(2)} acres.`
    );
  }

  return [minX, minY, maxX, maxY];
}

/**
 * Main solver function to decompose and calculate sectional deeds.
 * @param {string} deedText
 * @param {Object} [options]
 */
export function solveSectionalDeed(deedText, options = {}) {
  if (!deedText || typeof deedText !== 'string') {
    throw new Error('Deed text is required for PLSS sectional solving.');
  }

  const cotSteps = [];
  const text = deedText.replace(/\s+/g, ' ').trim();

  // 1. Extract Section, Township, Range
  const secMatch = text.match(/\bSec(?:tion)?\s*\.?\s*(\d{1,2})\b/i);
  const tMatch = text.match(/\bT(?:ownship)?\s*\.?\s*(\d{1,3})\s*\.?\s*([NS](?:orth|outh)?)\b/i) || text.match(/\bT\.?(\d{1,3})\s*([NS])\.?\b/i);
  const rMatch = text.match(/\bR(?:ange)?\s*\.?\s*(\d{1,3})\s*\.?\s*([EW](?:ast|est)?)\b/i) || text.match(/\bR\.?(\d{1,3})\s*([EW])\.?\b/i);

  const section = secMatch ? parseInt(secMatch[1]) : 1;
  const township = tMatch ? `${tMatch[1]}${tMatch[2][0].toUpperCase()}` : '1N';
  const range = rMatch ? `${rMatch[1]}${rMatch[2][0].toUpperCase()}` : '1E';

  cotSteps.push(`Step 1: Start with Section ${section} encompassing 640.00 acres (5280 ft x 5280 ft).`);

  // 2. Check for "Less and Except" exclusions
  const splitRegex = /\b(?:LESS\s+AND\s+EXCEPT|LESS\s+&\s+EXCEPT|EXCEPTING|EXCEPT|SAVING\s+AND\s+EXCEPTING)\b/i;
  const parts = text.split(splitRegex);
  const parentText = parts[0];
  const exceptionText = parts.length > 1 ? parts.slice(1).join(' ') : null;

  // 3. Decompose Parent Tract
  const parentTokens = extractAliquotTokens(parentText);
  let [minX, minY, maxX, maxY] = reduceBoundsRightToLeft(
    parentTokens,
    [0, 0, SECTION_SIZE, SECTION_SIZE],
    cotSteps
  );

  const grossAreaSqFt = (maxX - minX) * (maxY - minY);
  const grossAcres = grossAreaSqFt / SQFT_PER_ACRE;

  let netAreaSqFt = grossAreaSqFt;
  let netAcres = grossAcres;

  // 4. Process Exclusions ("Less & Except")
  if (exceptionText) {
    const excTokens = extractAliquotTokens(exceptionText);
    const excStrips = parseDimensionalStrips(exceptionText);

    if (excStrips.length > 0) {
      // Process dimensional strip exclusions (e.g. "the North 300 feet")
      // Right-to-left if multiple strips (e.g. "the North 400 feet of the East 250 feet")
      let excMinX = minX, excMaxX = maxX, excMinY = minY, excMaxY = maxY;
      const reversedStrips = [...excStrips].reverse();

      for (const strip of reversedStrips) {
        if (strip.direction === 'NORTH') {
          excMinY = Math.max(minY, maxY - strip.distance);
          maxY = Math.max(minY, maxY - strip.distance); // Crop bounding box
        } else if (strip.direction === 'SOUTH') {
          excMaxY = Math.min(maxY, minY + strip.distance);
          minY = Math.min(maxY, minY + strip.distance);
        } else if (strip.direction === 'EAST') {
          excMinX = Math.max(minX, maxX - strip.distance);
          maxX = Math.max(minX, maxX - strip.distance);
        } else if (strip.direction === 'WEST') {
          excMaxX = Math.min(maxX, minX + strip.distance);
          minX = Math.min(maxX, minX + strip.distance);
        }
      }

      const excAreaSqFt = (excMaxX - excMinX) * (excMaxY - excMinY);
      const excAcres = excAreaSqFt / SQFT_PER_ACRE;
      netAreaSqFt = (maxX - minX) * (maxY - minY);
      netAcres = netAreaSqFt / SQFT_PER_ACRE;

      cotSteps.push(`Define strip exclusion: ${excStrips.map(s => `${s.direction} ${s.distance} ft`).join(' of ')} (${excAcres.toFixed(3)} acres).`);
      cotSteps.push(`Perform Boolean Difference: [Parent ${grossAcres.toFixed(3)} ac] - [Exclusion ${excAcres.toFixed(3)} ac] = Net Acreage of ${netAcres.toFixed(3)} Acres.`);
    } else if (excTokens.length > 0) {
      // Sub-aliquot cutout (e.g. "LESS AND EXCEPT the Northeast Quarter thereof")
      const [eMinX, eMinY, eMaxX, eMaxY] = reduceBoundsRightToLeft(
        excTokens,
        [minX, minY, maxX, maxY],
        []
      );
      const excAreaSqFt = (eMaxX - eMinX) * (eMaxY - eMinY);
      const excAcres = excAreaSqFt / SQFT_PER_ACRE;
      netAreaSqFt = grossAreaSqFt - excAreaSqFt;
      netAcres = netAreaSqFt / SQFT_PER_ACRE;

      cotSteps.push(`Define aliquot exclusion '${excTokens.join(' of ')}' (${excAcres.toFixed(3)} acres).`);
      cotSteps.push(`Perform Boolean Difference: [Parent ${grossAcres.toFixed(3)} ac] - [Exclusion ${excAcres.toFixed(3)} ac] = Net Acreage of ${netAcres.toFixed(3)} Acres.`);
    }
  }

  // 5. Build Bounding Box & GeoJSON coordinates
  const bboxFeet = [
    Number(minX.toFixed(2)),
    Number(minY.toFixed(2)),
    Number(maxX.toFixed(2)),
    Number(maxY.toFixed(2))
  ];

  const bboxNormalized = [
    Number((minX / SECTION_SIZE).toFixed(5)),
    Number((minY / SECTION_SIZE).toFixed(5)),
    Number((maxX / SECTION_SIZE).toFixed(5)),
    Number((maxY / SECTION_SIZE).toFixed(5))
  ];

  // Vertices (SW -> NW -> NE -> SE -> SW)
  const vertices = [
    { northing: minY, easting: minX },
    { northing: maxY, easting: minX },
    { northing: maxY, easting: maxX },
    { northing: minY, easting: maxX },
    { northing: minY, easting: minX }
  ];

  const dEW = maxX - minX;
  const dNS = maxY - minY;

  const courses = [
    { courseNumber: 1, bearing: 'North 00°00\'00" East', distance: Number(dNS.toFixed(2)), fromPoint: 'SW Corner', toPoint: 'NW Corner' },
    { courseNumber: 2, bearing: 'North 90°00\'00" East', distance: Number(dEW.toFixed(2)), fromPoint: 'NW Corner', toPoint: 'NE Corner' },
    { courseNumber: 3, bearing: 'South 00°00\'00" East', distance: Number(dNS.toFixed(2)), fromPoint: 'NE Corner', toPoint: 'SE Corner' },
    { courseNumber: 4, bearing: 'South 90°00\'00" West', distance: Number(dEW.toFixed(2)), fromPoint: 'SE Corner', toPoint: 'SW Corner' }
  ];

  return {
    str: {
      section,
      township,
      range,
      strHeader: `Section ${section}, Township ${township}, Range ${range}`
    },
    category: exceptionText ? 'Less & Except Subtraction' : 'Standard Aliquot Subdivision',
    legalDescription: text,
    breakdownStepsCot: cotSteps,
    bboxFeet,
    bboxNormalized,
    acreage: Number(netAcres.toFixed(4)),
    areaSqFt: Number(netAreaSqFt.toFixed(2)),
    grossAcreage: Number(grossAcres.toFixed(4)),
    vertices,
    courses,
    geojson: {
      type: 'Polygon',
      coordinates: [[
        [minX, minY],
        [minX, maxY],
        [maxX, maxY],
        [maxX, minY],
        [minX, minY]
      ]]
    }
  };
}
