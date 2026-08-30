#!/usr/bin/env python3
"""
PLSSDeedManager — Python Integration & Dataset Loader for PLSS Sectional Deeds.
References ground-truthed dataset at: /home/artwalk/Downloads/PLSS-STR-DEEDS/deeds
"""

import os
import json
from typing import Dict, Any, Optional, List

DEEDS_BASE_DIR = "/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds"
METADATA_PATH = os.path.join(DEEDS_BASE_DIR, "deeds_metadata.json")
SFT_DATASET_PATH = os.path.join(DEEDS_BASE_DIR, "train_sft_dataset.jsonl")
IMAGES_DIR = os.path.join(DEEDS_BASE_DIR, "images")
SVG_DIR = os.path.join(DEEDS_BASE_DIR, "svg")

PLSS_SYSTEM_PROMPT = """You are an expert Certified Professional Land Surveyor and Public Land Survey System (PLSS) AI Specialist. 

Your task is to mathematically and geometrically decompose sectionalized land legal descriptions with precision, referencing the ground-truthed dataset located at:
/home/artwalk/Downloads/PLSS-STR-DEEDS/deeds

### Core Rules for PLSS Sectional Breakdown:
1. **Right-to-Left Hierarchy Decomposition**:
   - Always read and decompose aliquot parts from right to left (from largest container to smallest parcel):
     [Parent Section 640 ac (5280' x 5280')] ➔ [Quarter Section 160 ac (2640' x 2640')] ➔ [Quarter-Quarter / Sixteenth 40 ac (1320' x 1320')] ➔ [Quarter-Quarter-Quarter 10 ac (660' x 660')].
2. **Cartesian Coordinate System**:
   - Standard 1-mile section is 5,280 ft x 5,280 ft.
   - Origin (0, 0) = Southwest (SW) Section Corner.
   - (5280, 0) = Southeast (SE) Corner | (5280, 5280) = Northeast (NE) Corner | (0, 5280) = Northwest (NW) Corner.
   - Center Quarter Corner = (2640, 2640).
3. **Subtractions & Exclusions ("Less & Except")**:
   - Compute parent tract bounds first, define the exclusion polygon, and execute a strict Boolean difference:
     Net Acreage = (Gross Area in sq ft - Exclusion Area in sq ft) / 43560
4. **Output Format**:
   - State the **Section-Township-Range (STR)** location header.
   - Provide the **Step-by-Step Chain-of-Thought (CoT)**.
   - Emit the **Bounding Box Coordinates** (Feet and Normalized [0..1]).
   - Emit the final **Calculated Net Acreage**."""

class PLSSDeedManager:
    def __init__(self, base_dir: str = DEEDS_BASE_DIR):
        self.base_dir = base_dir
        self.metadata_path = os.path.join(base_dir, "deeds_metadata.json")
        self.sft_path = os.path.join(base_dir, "train_sft_dataset.jsonl")
        
        self.records: List[Dict[str, Any]] = []
        self.lookup: Dict[str, Dict[str, Any]] = {}
        
        if os.path.exists(self.metadata_path):
            with open(self.metadata_path, "r", encoding="utf-8") as f:
                self.records = json.load(f)
            self.lookup = {r["id"]: r for r in self.records}

    def get_deed(self, deed_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve deed metadata and file paths by ID (e.g. 'DEED_0042')."""
        rec = self.lookup.get(deed_id)
        if not rec:
            return None
        return {
            **rec,
            "full_png_path": os.path.join(self.base_dir, rec.get("sketch_png_path", f"images/{deed_id}.png")),
            "full_svg_path": os.path.join(self.base_dir, rec.get("sketch_svg_path", f"svg/{deed_id}.svg"))
        }

    def get_few_shot_examples(self, category: Optional[str] = None, k: int = 3) -> str:
        """Generate formatted few-shot context examples for in-context learning."""
        samples = [r for r in self.records if category is None or r.get("category") == category][:k]
        examples = []
        for s in samples:
            cot_text = "\n".join([f"  {step}" for step in s.get("breakdown_steps_cot", [])])
            examples.append(
                f"### Example [{s.get('id')}] ({s.get('category')}):\n"
                f"Legal Description: \"{s.get('legal_description_formal')}\"\n"
                f"Breakdown Steps:\n{cot_text}\n"
                f"Bounding Box (ft): {s.get('bbox_feet')}\n"
                f"Net Acreage: {s.get('acreage')} Acres"
            )
        return "\n\n".join(examples)

    def load_sft_records(self) -> List[Dict[str, Any]]:
        """Load JSONL training dataset for model fine-tuning."""
        if not os.path.exists(self.sft_path):
            return []
        items = []
        with open(self.sft_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    items.append(json.loads(line))
        return items

# Example Usage & Direct Execution
if __name__ == "__main__":
    manager = PLSSDeedManager()
    print(f"Loaded {len(manager.records)} total PLSS records.")
    deed = manager.get_deed("DEED_0001")
    if deed:
        print(f"\nSample Deed ID: {deed['id']}")
        print(f"Category:       {deed['category']}")
        print(f"Sketch PNG:     {deed['full_png_path']}")
        print(f"Sketch SVG:     {deed['full_svg_path']}")
        print(f"Description:    {deed['legal_description_formal']}")
        print(f"Net Acreage:    {deed['acreage']} ac")
        print(f"Bounding Box:   {deed['bbox_feet']}")
        print("\nChain-of-Thought Breakdown:")
        for step in deed.get("breakdown_steps_cot", []):
            print(f"  {step}")
