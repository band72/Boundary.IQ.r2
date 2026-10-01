# Parcel Extraction Engine (vendored, not yet wired in)

A trimmed, self-contained vendor of the deterministic, offline cadastral
plat COGO/vectorization engine from `plat_project_2026-R0`. Python/FastAPI,
no LLM or external API dependency — intended as a future alternative to the
Gemini-vision-based extraction behind the **Parcel Extraction** tab
(`client/src/components/PlatTab.jsx` → `server/routes/plat.js`).

## Status: not wired into the app yet

The Node/Express side of this integration was not built. A real end-to-end
test against the engine's own reference plat (`Duval_Plat_Book_30_Page_82-2.pdf`,
the one its README's "0.0000 ft misclosure" results are based on) through
`/api/analyze` with `preset != "block9"` — the only path that serves an
arbitrary uploaded plat, since `block9` is a hardcoded reference solver with
the correct courses pre-written into Python source rather than derived from
OCR — originally produced:

```
note: "vectorization cross-check skipped: TypeError: 'numpy.int32' object is not iterable"
courses extracted: 2 (of what should be dozens across the real boundary)
verdict: "FAILED -- does not close -- 1060.95 ft misclosure" (perimeter ~1136 ft)
```

Two root causes were found and addressed:

1. **`numpy.int32` TypeError — fixed.** `cv2.HoughLinesP` returns shape
   `(N, 4)` on OpenCV 5.x (what `requirements.txt` installs) but the code
   assumed the older OpenCV 4.x `(N, 1, 4)` shape via `lines[:, 0]`. Fixed
   in `engine/vectorize.py`, `engine/ocr.py` (inside `deskew()`, which
   turned out to be dead code — never called from anywhere in this
   pipeline, fixed anyway), and `engine/handdrawn_extractor.py`, all with a
   version-robust `lines.reshape(-1, 4)`.

2. **Severe under-extraction — root-caused, partially addressed, hit a real
   OCR-accuracy ceiling.** The reference plat's overall boundary isn't in a
   ruled call table at all — visually inspecting the rendered page shows
   the boundary is a prose "CAPTION" legal-description paragraph (COMMENCE
   ... THENCE run North X feet; THENCE ...) in a stylized/italic plat
   typeface, same structure as a deed's legal description. `extract_call_table()`
   only looks for a ruled grid and had no fallback for this — confirmed by
   checking every module in `engine/`: nothing anywhere parsed prose
   "thence" text. Added `engine/caption_text.py`, wired into
   `plat_pipeline.solve_uploaded_plat()` as a fallback when the table
   approach returns fewer than 4 rows. It correctly locates and OCRs the
   caption region and parses THENCE-delimited bearing/distance/curve
   clauses (ported conceptually from boundary.iq.r2's own
   `parseFromTextFallback` in `geminiVision.js`), with several rounds of
   hardening against real OCR noise observed on this sheet (spelled-out
   North/South/East/West instead of abbreviated N/S/E/W, "East"/"West"
   itself misread as "Fast"/"Cast"/"Nest"/"bsst" etc. almost every time,
   digit groups with stray injected characters, even approximate/fuzzy
   regex matching via the `regex` package).
   
   None of that closed the gap: Tesseract's raw character-level accuracy on
   this specific cursive/italic typeface is low enough, and the corruption
   patterns varied enough instance-to-instance, that even fuzzy matching
   recovers only 2 of the ~18+ real courses. This is a **hard OCR-accuracy
   ceiling on this document**, not a parsing bug — no further regex
   engineering fixes it; it would need a fundamentally better reader for
   this font (a vision-LLM, the same category of tool the current
   Gemini-based Parcel Extraction tab already uses, or a Tesseract model
   fine-tuned on this specific plat era's lettering style).

The deterministic COGO math itself is sound (proven by the hardcoded
`block9` solver, and by `caption_text.py` correctly parsing every course it
received clean input for). The generic OCR pipeline now has real, working
support for prose-caption plats and not just ruled-table ones, and the
vectorization cross-check no longer crashes -- but it's still not reliable
enough on a real scan with a stylized typeface to replace the current
Gemini-based Parcel Extraction tab without a real risk of under-extraction
on documents like this one. A plat with a clean ruled call table in a
standard typeface would very likely fare much better; not tested here since
only one reference document was available.

## What's here

- `engine/` — the full COGO/curve-solving/DXF-writing engine (788K, ~32
  modules). Self-contained: no `easyocr`/PyTorch dependency (the upstream
  project lists those, but the actual code path used here —
  `engine/plat_pipeline.py`'s `solve_uploaded_plat`, called from
  `web/server.py`'s `/api/analyze` — shells out to the system `tesseract`
  binary via `subprocess`, not the Python OCR bindings. `easyocr`/`pytesseract`
  are only imported by `engine/handdrawn_extractor.py` and
  `engine/street_extraction.py`, neither on this path).
- `scripts/solve_block9_cogo.py` — needed by `web/server.py`'s imports
  (`build_agents`, `render_plot`, `write_checksheets_dxf`,
  `write_production_dxf`); powers the hardcoded Block 9 reference demo only.
- `web/server.py` — the FastAPI app. Two POST endpoints matter for
  integration: `POST /api/upload` (multipart file → `{filename}`), then
  `POST /api/analyze` (form fields, `preset` anything other than `"block9"`
  routes to the generic pipeline) → `{parcels: [{courses: [...]}], ...}`.
- `requirements.txt` — trimmed (numpy, opencv-python-headless,
  scikit-image, matplotlib, fastapi, uvicorn, python-multipart). Needs the
  `tesseract` system binary installed separately (`apt install tesseract-ocr`).

## Running it locally (for further debugging/iteration)

```bash
cd parcel-engine
python3 -m venv .venv  # or: pip install --user virtualenv && python3 -m virtualenv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 -m uvicorn web.server:app --host 127.0.0.1 --port 8088
```

Then, e.g.:
```bash
curl -X POST http://127.0.0.1:8088/api/upload -F "file=@/path/to/plat.pdf"
curl -X POST http://127.0.0.1:8088/api/analyze \
  -d "preset=custom" -d "uploaded_filename=plat.pdf" \
  -d "pob_northing=5000" -d "pob_easting=5000" -d "extract_individual_lots=true"
```

## Next steps, if picked back up

1. Try a better OCR engine/model for the caption-paragraph path specifically
   (`engine/caption_text.py`) — e.g. a vision-LLM call just for that one
   region, or a Tesseract model fine-tuned on this plat era's stylized
   typeface. Hand-tuning the regex further is very unlikely to help; see
   the "Status" section above for what was already tried.
2. Test against a plat with a clean ruled call table in a standard
   (non-italic) typeface — only one reference document was available here,
   and it happened to be the hardest case (prose caption + stylized font).
   The table-OCR path (`extract_call_table`) may already be reliable on a
   more typical sheet.
3. Once it reliably closes on real plats, build `server/plugins/parcelextract/ParcelExtractPlugin.js`
   (extends `BasePlugin`, same pattern as `server/plugins/aliquot/AlliquotPlugin.js`)
   wrapping the two endpoints above over HTTP (`PARCEL_EXTRACT_URL` env var,
   default `http://127.0.0.1:8088`), shaped as a drop-in replacement for
   `services/geminiVision.js`'s `extractBoundary()` return value so
   `server/routes/plat.js`'s existing traverse/QC pipeline needs no changes.
4. Deployment: this needs to run as a separate always-on process/service
   (sidecar) — the current Dockerfile/Cloud Run/Fly setup is Node-only.
   Decide sidecar vs. subprocess-per-request, and whether it's a second
   Cloud Run service or folded into one container, before touching
   `Dockerfile`/`cloudbuild.yaml`/`fly.toml`.
