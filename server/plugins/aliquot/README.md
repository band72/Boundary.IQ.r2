# Alliquot Plugin — PLSS Sectional Land Resolver & Training Integration

The **Alliquot Plugin** provides a complete mathematical, geometric, and AI pipeline for decomposing Public Land Survey System (PLSS) sectional legal descriptions and training AI models using the 1,000-sample ground-truthed dataset.

---

## 📍 Dataset & File References
- **Dataset Directory**: `/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds`
- **Metadata Master JSON**: `/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds/deeds_metadata.json`
- **SFT Fine-Tuning JSONL**: `/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds/train_sft_dataset.jsonl`
- **PNG Visual Sketches**: `/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds/images`
- **SVG Diagrams**: `/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds/svg`

---

## 📐 Core Surveyor Breakdown Rules
1. **Right-to-Left Hierarchy Decomposition**:
   - Container reduction from outer parent section to innermost parcel:
     $$\text{Section } (640\text{ ac}) \longrightarrow \text{Quarter } (160\text{ ac}) \longrightarrow \text{Sixteenth / Quarter-Quarter } (40\text{ ac}) \longrightarrow \text{Sixty-fourth } (10\text{ ac})$$
2. **Cartesian Coordinate System ($5,280' \times 5,280'$)**:
   - Origin $(0, 0)$ = Southwest (SW) Corner.
   - $(5280, 0)$ = Southeast (SE) Corner | $(5280, 5280)$ = Northeast (NE) Corner | $(0, 5280)$ = Northwest (NW) Corner.
   - Center Quarter Corner = $(2640, 2640)$.
3. **Subtractions & Exclusions ("Less & Except")**:
   - Computes parent tract bounds, defines exclusion polygons/strips, and executes strict Boolean difference:
     $$\text{Net Acreage} = \frac{\text{Gross Area (sq ft)} - \text{Exclusion Area (sq ft)}}{43560}$$

---

## 🤖 System Prompt for AI Models

```markdown
You are an expert Certified Professional Land Surveyor and Public Land Survey System (PLSS) AI Specialist. 

Your task is to mathematically and geometrically decompose sectionalized land legal descriptions with precision, referencing the ground-truthed dataset located at:
/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds

### Core Rules for PLSS Sectional Breakdown:
1. Right-to-Left Hierarchy Decomposition:
   - Always read and decompose aliquot parts from right to left (from largest container to smallest parcel):
     [Parent Section 640 ac (5280' x 5280')] ➔ [Quarter Section 160 ac (2640' x 2640')] ➔ [Quarter-Quarter / Sixteenth 40 ac (1320' x 1320')] ➔ [Quarter-Quarter-Quarter 10 ac (660' x 660')].
2. Cartesian Coordinate System:
   - Standard 1-mile section is 5,280 ft x 5,280 ft.
   - Origin (0, 0) = Southwest (SW) Section Corner.
   - (5280, 0) = Southeast (SE) Corner | (5280, 5280) = Northeast (NE) Corner | (0, 5280) = Northwest (NW) Corner.
   - Center Quarter Corner = (2640, 2640).
3. Subtractions & Exclusions ("Less & Except"):
   - Compute parent tract bounds first, define the exclusion polygon, and execute a strict Boolean difference:
     Net Acreage = (Gross Area in sq ft - Exclusion Area in sq ft) / 43560
4. Output Format:
   - State the Section-Township-Range (STR) location header.
   - Provide the Step-by-Step Chain-of-Thought (CoT).
   - Emit the Bounding Box Coordinates (Feet and Normalized [0..1]).
   - Emit the final Calculated Net Acreage.
```

---

## 🛠️ Python Integration Script

Run [`plss_manager.py`](file:///home/artwalk/boundary.iq.r2/server/plugins/aliquot/plss_manager.py) directly:
```bash
python3 server/plugins/aliquot/plss_manager.py
```

Or import in Python:
```python
from server.plugins.aliquot.plss_manager import PLSSDeedManager

manager = PLSSDeedManager()
deed = manager.get_deed("DEED_0005")
print(deed["legal_description_formal"])
print(f"Net Acreage: {deed['acreage']} ac")
```

---

## ⚡ JavaScript / Node.js Usage

```javascript
import { defaultRegistry } from '../plugins/index.js';

const aliquot = defaultRegistry.getPlugin('Alliquot');

// 1. Solve a deed mathematically
const result = aliquot.solve('The SE 1/4 of the SE 1/4 of Section 15, T12N, R3W, LESS AND EXCEPT the North 300 feet thereof.');

// 2. Load training sample or generate few-shot context
const fewShot = aliquot.datasetManager.getFewShotExamples('Less & Except Subtraction', 3);
```
