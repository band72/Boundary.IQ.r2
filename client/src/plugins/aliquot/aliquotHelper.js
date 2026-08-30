/**
 * ─── Client Aliquot Helper ─────────────────────────────────────────────────
 * Lightweight client-side PLSS aliquot breakdown calculator.
 */

export function calculateAliquotAcres(fractions = []) {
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

export function parseQuickAliquot(text = '') {
  const secMatch = text.match(/\bSec(?:tion)?\s*\.?\s*(\d{1,2})\b/i);
  const tMatch = text.match(/\bT(?:ownship)?\s*\.?\s*(\d{1,3})\s*\.?\s*([NS](?:orth|outh)?)\b/i);
  const rMatch = text.match(/\bR(?:ange)?\s*\.?\s*(\d{1,3})\s*\.?\s*([EW](?:ast|est)?)\b/i);

  if (!secMatch || !tMatch || !rMatch) return null;

  return {
    section: parseInt(secMatch[1]),
    township: `${tMatch[1]}${tMatch[2][0].toUpperCase()}`,
    range: `${rMatch[1]}${rMatch[2][0].toUpperCase()}`,
  };
}
