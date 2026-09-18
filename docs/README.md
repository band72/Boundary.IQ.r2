# Boundary.IQ Documentation & Benchmark Summaries

This directory contains architectural diagrams, benchmark evaluation reports, and model comparison summaries for Boundary.IQ.

## Structure

- **`summaries/`**: Markdown summaries of deed batch processing runs across different LLM backends:
  - `deed_batch_summary.md`: Latest default summary
  - `deed_batch_summary_deepseek-r1_8b.md`
  - `deed_batch_summary_deepseek-r1_14b.md`
  - `deed_batch_summary_gemma3_4b.md`
  - `deed_batch_summary_gemma4_26b.md`
  - `deed_batch_summary_llama3_2_3b.md`
- **`reports/`**: Detailed raw JSON execution reports containing per-deed statuses, linear errors, precision ratios, and courses:
  - `deed_batch_report.json`: Latest default JSON report
  - `deed_batch_report_*.json`: Per-model benchmark run results
- **`conceptual_map.svg`**: Mathematical vector map diagram reference.
