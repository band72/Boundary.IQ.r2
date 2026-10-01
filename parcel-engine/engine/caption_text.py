"""
caption_text.py -- fallback extraction for plats whose overall boundary is
written as a prose legal-description "CAPTION" paragraph (COMMENCE ...
THENCE run North X feet; THENCE ...) rather than a ruled call table.

Common on older/historical subdivision plats (e.g. the Beachwood Unit Two
reference sheet this project ships) where the only tabular geometry on the
sheet is a small curve-data box for one or two street curves, and the
actual boundary traverse is spelled out as a paragraph instead.
engine.plat_pipeline's extract_call_table() looks for a ruled grid and has
nothing to fall back to on this style of sheet -- confirmed by running it
against the project's own reference plat, where it extracted only 2 of the
~20 real boundary courses (table_method="regex_fallback", scanning the
whole mixed drawing+text region as if it were one noisy table). This
module is the fallback for that case.

Same return contract as engine.plat_pipeline.extract_call_table(): a
(curves, lines) pair of dicts keyed by synthetic row ID, in prose/walk
order (no numeric-ID reordering heuristic needed, since "thence" clause
order IS walk order), consumable by plat_pipeline.order_courses()
unchanged.
"""
from __future__ import annotations

import math
import re

from engine.ocr import BEARING_PAT, DELTA_PAT, _fix_digits, _pre_normalize, normalize_bearing, ocr_region

# Caption paragraphs are prose, not table cells -- the tight digit/NSEW
# character whitelist engine.ocr.SURVEY_WHITELIST uses for table OCR
# suppresses the letters tesseract's dictionary/LSTM model needs for
# context on a stylized/italic plat typeface, and was measured to produce
# WORSE digit accuracy here, not better (e.g. bearing degrees reading as
# "87°95'" instead of "87°35'"). This path deliberately runs with no
# whitelist and a heavier upscale than table OCR, since caption text runs
# smaller and in a stylized/italic typeface compared to table cells.
CAPTION_PSM = 6
CAPTION_UPSCALE = 3

# Prose distances aren't always written with a decimal ("100 feet" is as
# common as "762.64 feet") -- engine.ocr.NUM_PAT requires one, so this is a
# separate, looser pattern for prose distances specifically. Deliberately
# NOT anchored on the word "feet"/"ft" immediately following: real OCR
# output on a stylized plat typeface corrupts that word constantly ("feer",
# "feed", "Leet", "7ee" all observed on the same sheet) -- requiring it
# verbatim silently dropped distances that were actually present and
# correctly read. The number immediately after the bearing is reliably the
# distance in this clause structure regardless of what the unit word OCR'd
# as, so that positional rule is used instead (see _extract_distance).
DIST_PAT = re.compile(r"(\d{1,4}(?:\.\d{1,2})?)")

# Caption prose spells bearings out as "North 87 degrees 35 minutes 30
# seconds East" / "North 87°35'30" East", not the abbreviated "N87°35'30"E"
# form a ruled call-table row uses -- engine.ocr.BEARING_PAT only matches
# the abbreviated form (reasonably, since that's what's in a table cell),
# so prose needs its own pattern with full direction words. Tolerates a
# missing apostrophe between minutes and seconds (observed OCR output:
# "2° 2430"" for "2°24'30"") by allowing minutes+seconds as one run of
# digits as well as two separate groups.
#
# The degree/minute/second span is captured as one loosely-bounded blob
# (group 2) rather than three strictly-separated digit groups: real OCR
# output on this typeface sometimes drops a spurious extra character mid-
# number (e.g. "87°95' G0"" for "87°35'00"", where "G0" is noise inserted
# where "00" should be) which breaks a rigid "digits, punctuation, digits,
# punctuation, digits" structure at the first unexpected character.
# _normalize_word_bearing below pulls digit runs out of the blob
# positionally (1st = degrees, 2nd = minutes, 3rd = seconds) instead of
# relying on separator characters surviving OCR intact.
#
# The trailing direction word is likewise captured loosely (any 3-7 letter
# run, not literally "East"/"West") and classified by edit distance in
# _normalize_word_bearing. Measured necessary: on the one real plat this
# was built against, OCR misread "East"/"West" on this stylized/italic
# typeface as "Fast", "Cast", "Exs?", "Nest", "bsst", "blest" and more --
# never the literal word itself in most instances -- while "North"/"South"
# came through correctly every time. Requiring the literal word dropped
# nearly every course; North/South plus a fuzzy-matched trailing word
# recovers them.
BEARING_PAT_WORDS = re.compile(
    r"\b(North|South)\s+([0-9OIl°*o0'\"`\s]{2,20}?)\s*([A-Za-z]{3,7})\b",
    re.IGNORECASE)


def _levenshtein(a: str, b: str) -> int:
    a, b = a.lower(), b.lower()
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i] + [0] * len(b)
        for j, cb in enumerate(b, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb))
        prev = cur
    return prev[-1]


def _classify_direction_word(word: str) -> str | None:
    """East/West, by edit distance to the two possible words -- tolerates
    OCR substitutions/drops without needing an exhaustive list of observed
    corruptions. Max distance 2 keeps this from matching an unrelated word
    that happens to be 3-7 letters (most false positives in surrounding
    prose -- "feet", "said", "along" -- sit at distance 3+ from both)."""
    de = _levenshtein(word, "east")
    dw = _levenshtein(word, "west")
    if de <= 2 and de < dw:
        return "E"
    if dw <= 2 and dw < de:
        return "W"
    return None


def _normalize_word_bearing(m) -> str | None:
    """Rebuild a canonical bearing string from a BEARING_PAT_WORDS match,
    same output convention as engine.ocr.normalize_bearing. Pulls digit
    runs out of the DMS blob (group 2) positionally -- see the pattern's
    comment above for why that's more robust than relying on separator
    characters (degree sign, apostrophe, quote) surviving OCR intact."""
    try:
        ns_word, dms_blob, ew_word = m.groups()
        ns = "N" if ns_word[0].upper() == "N" else "S"
        ew = _classify_direction_word(ew_word)
        if ew is None:
            return None
        runs = re.findall(r"[0-9OIl]+", dms_blob)
        if not runs:
            return None
        runs = [_fix_digits(r) for r in runs]
        d = runs[0]
        mi = runs[1] if len(runs) > 1 else "0"
        se = runs[2] if len(runs) > 2 else "0"
        # A run of >2 digits where a separator was dropped (e.g. "2430" for
        # minutes+seconds "24'30") -- split it MM + SS.
        if len(mi) > 2 and len(runs) == 2:
            mi, se = mi[:-2], mi[-2:]
        di, mii, sei = int(d), int(mi), int(se)
        if di > 90 or mii > 59 or sei > 59:
            return None
        return f"{ns}{di:02d}°{mii:02d}'{sei:02d}\"{ew}"
    except Exception:
        return None

# "...a curve to the left having a radius of 894.08 feet, a chord bearing
# South 57°53'59" East and a chord distance of 99.98 feet..."
CURVE_CLAUSE = re.compile(
    r"curve\s+to\s+the\s+(left|right).{0,40}?radius\s+of\s+(\d{1,4}(?:\.\d{1,2})?)\s*feet"
    r".{0,80}?chord\s+bearing\s+(.{0,40}?)\s+and\s+a?\s*chord\s+dist(?:ance)?\s+of\s+(\d{1,4}(?:\.\d{1,2})?)\s*feet",
    re.IGNORECASE | re.DOTALL,
)


def _top_band(img, frac: float = 0.35) -> tuple[int, int, int, int]:
    """Caption paragraphs conventionally run under the sheet title, above
    the drawing -- not a guarantee, just the common case this targets
    first. A caller can pass an explicit rect to override."""
    h, w = img.shape[:2]
    return (0, 0, w, int(h * frac))


def ocr_caption_band(img, rect=None) -> str:
    if rect is None:
        rect = _top_band(img)
    return ocr_region(img, rect=rect, psm=CAPTION_PSM, whitelist=None, upscale=CAPTION_UPSCALE)


def _extract_bearing(clause: str):
    """Returns (normalized_bearing, match) so callers can anchor the
    distance search to where the bearing ended, not search the whole
    clause (which can contain other numbers -- lot/block refs, adjoiner
    distances mentioned in passing, etc). Tries the abbreviated N/S/E/W
    form first (engine.ocr.BEARING_PAT), then the spelled-out
    North/South/East/West form prose actually uses."""
    m = BEARING_PAT.search(clause)
    if m:
        bearing = normalize_bearing(m)
        if bearing:
            return bearing, m
    m = BEARING_PAT_WORDS.search(clause)
    if m:
        bearing = _normalize_word_bearing(m)
        if bearing:
            return bearing, m
    return None, None


def _extract_distance(clause: str, after: int = 0) -> float | None:
    m = DIST_PAT.search(clause, pos=after)
    if not m:
        return None
    try:
        return float(_fix_digits(m.group(1)))
    except ValueError:
        return None


def _find_curve_matches(text: str) -> list[dict]:
    """All curve clauses in the text, with their character span so the
    line-course scan below can skip over them (a curve clause's own chord
    bearing would otherwise also match as a spurious standalone line) and
    so both can be merged back into one in-order sequence."""
    found = []
    for cm in CURVE_CLAUSE.finditer(text):
        _direction, radius, chord_bearing_raw, chord = cm.groups()
        chord_bearing, _cb_m = _extract_bearing(chord_bearing_raw)
        clause = text[cm.start():cm.end()]
        dm = DELTA_PAT.search(clause)
        delta = None
        if dm:
            a, b, c = (int(_fix_digits(g)) for g in dm.groups())
            if a <= 360 and b <= 59 and c <= 59:
                delta = a + b / 60 + c / 3600
        try:
            radius_f = float(_fix_digits(radius))
            chord_f = float(_fix_digits(chord))
        except ValueError:
            continue
        if not chord_bearing or radius_f <= 0:
            continue
        # Arc length isn't stated in this clause style -- back it out from
        # chord+radius via the standard L = 2R*asin(C/2R) relation when
        # delta wasn't OCR'd either. engine.repair's existing inverse-
        # solve/consensus machinery (already wired into
        # plat_pipeline._attempt_repair) reconciles this against closure
        # the same way it already does for OCR'd call-table curves -- this
        # fallback doesn't need to get it exactly right.
        length = radius_f * 2 * math.asin(min(1.0, chord_f / (2 * radius_f)))
        found.append(dict(
            start=cm.start(), end=cm.end(),
            rec=dict(length=length, radius=radius_f, delta=delta or 0.0,
                     chord_bearing=chord_bearing, chord=chord_f, raw=clause.strip()[:160]),
        ))
    return found


def parse_caption_courses(text: str) -> tuple[dict, dict, list[str]]:
    """Scan the whole OCR'd caption text for (bearing, distance) pairs and
    curve clauses, in document order, and emit them as walk-ordered
    line/curve rows.

    Deliberately NOT "split on thence, parse each clause": on real OCR
    output the word "thence" itself gets dropped/corrupted often enough
    (observed: missing entirely, or mangled past recognition) that
    clause-splitting silently merges multiple real courses into one
    unparseable blob. Scanning for the (bearing, distance) pattern directly
    is robust to that, since it only depends on the two independent N/S +
    degree and E/W anchors, not on any connecting word surviving OCR
    intact.

    The FIRST bearing+distance pair found is assumed to be the
    commencement run to the POB and is dropped, matching standard legal-
    description structure (commence at a reference corner, run ONE tie
    course to the POB, then the boundary loop) -- same convention as
    boundary.iq.r2's own deed-text parser (parseFromTextFallback in
    geminiVision.js). This is a heuristic for the single-commencement-
    course case, not a certainty for every plat; flagged in the returned
    warnings so it's never presented as read-from-the-drawing fact."""
    text = _pre_normalize(text)
    warnings: list[str] = []

    curve_matches = _find_curve_matches(text)

    def _inside_a_curve(pos: int) -> bool:
        return any(c["start"] <= pos < c["end"] for c in curve_matches)

    line_matches = []
    search_from = 0
    while True:
        m = BEARING_PAT.search(text, pos=search_from) or None
        m_words = BEARING_PAT_WORDS.search(text, pos=search_from)
        # Take whichever pattern matches first in the text (abbreviated and
        # word forms can both appear on the same sheet).
        candidates = [x for x in (m, m_words) if x]
        if not candidates:
            break
        bm = min(candidates, key=lambda x: x.start())
        if _inside_a_curve(bm.start()):
            search_from = bm.end()
            continue
        bearing = normalize_bearing(bm) if bm.re is BEARING_PAT else _normalize_word_bearing(bm)
        if not bearing:
            search_from = bm.end()
            continue
        distance = _extract_distance(text, after=bm.end())
        if distance is None:
            search_from = bm.end()
            continue
        line_matches.append(dict(start=bm.start(), bearing=bearing, distance=distance,
                                  raw=text[bm.start():bm.end() + 20].strip()[:160]))
        search_from = bm.end()

    all_courses = sorted(
        [dict(kind="curve", start=c["start"], rec=c["rec"]) for c in curve_matches]
        + [dict(kind="line", start=lm["start"],
                rec=dict(length=lm["distance"], bearing=lm["bearing"], raw=lm["raw"])) for lm in line_matches],
        key=lambda c: c["start"],
    )

    if len(all_courses) < 3:  # a commencement course + at least 2 real boundary courses
        return {}, {}, [f"caption: only {len(all_courses)} bearing/distance pair(s) found in caption text"]

    # Drop the first course -- assumed to be the single commencement run to
    # the POB (see docstring above).
    all_courses = all_courses[1:]
    warnings.append(
        "caption: boundary courses extracted from prose text, not a ruled table -- "
        "the first bearing/distance pair found was assumed to be the commencement "
        "run to the POB and dropped; wrong if this plat states more than one "
        "commencement course"
    )

    lines: dict = {}
    curves: dict = {}
    li = ci = 0
    for c in all_courses:
        if c["kind"] == "curve":
            ci += 1
            curves[f"C{ci}"] = c["rec"]
        else:
            li += 1
            lines[f"L{li}"] = c["rec"]

    return curves, lines, warnings


def extract_caption_courses(img):
    """Same (curves, lines, diag) contract as
    engine.plat_pipeline.extract_call_table() -- an alternate source for
    plats whose boundary is a prose CAPTION paragraph rather than a ruled
    call table."""
    from engine.plat_pipeline import PipelineDiagnostics  # local: avoid a circular import at module load

    diag = PipelineDiagnostics()
    text = ocr_caption_band(img)
    curves, lines, warnings = parse_caption_courses(text)
    diag.table_method = "caption_prose"
    diag.table_region = _top_band(img)
    diag.raw_line_count = len(lines)
    diag.raw_curve_count = len(curves)
    diag.warnings.extend(warnings)
    return curves, lines, diag
