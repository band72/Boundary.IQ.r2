/**
 * commencement.js — derive the Point-of-Commencement → Point-of-Beginning tie
 * geometry for the currently-active tract from a solve/compute result.
 *
 * The three data sources, in priority order:
 *   1. the active tract's own `traverse` object (multi-tract `/deed/solve`)
 *   2. the top-level result (single-parcel `/traverse/compute`)
 *   3. `manualCommencement` — the segments captured from the last parsed deed,
 *      re-sent on a manual recompute because the regex path returns no tracts.
 */
export function deriveActiveCommencement(result, activeTractIndex = 0, manualCommencement = {}) {
  const tractSrc = result?.tracts?.[activeTractIndex];
  const trav = tractSrc?.traverse || result?.traverse || result || {};
  const segs = tractSrc?.commencementSegments
    ?? result?.commencementSegments
    ?? manualCommencement.segments
    ?? [];

  return {
    referencePoint: trav.referencePoint ?? null,
    commencementPath: Array.isArray(trav.commencementPath) ? trav.commencementPath : [],
    commencementCourses: Array.isArray(trav.commencementCourses) ? trav.commencementCourses : [],
    commencementSegments: Array.isArray(segs) ? segs : [],
    referencePointName: tractSrc?.referencePointName
      ?? result?.referencePointName
      ?? manualCommencement.referencePointName
      ?? null,
  };
}
