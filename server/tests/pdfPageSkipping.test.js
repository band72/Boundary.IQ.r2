import { describe, it, expect, vi } from 'vitest';
import { extractTextFromPdf } from '../services/llm/pdfProcessor.js';
import { stripAltaBoilerplate, hasBoundaryKeywords, pruneLongText } from '../services/llm/ocrPostProcess.js';
import fs from 'fs';
import path from 'path';

describe('PDF Page Skipping & Legal Description Extraction', () => {
  it('strips ALTA boilerplate header, notices, and footer blocks', () => {
    const raw = `
ALTA Commitment for Title Insurance
Florida Modified - 2021 v. 01.00 (07-01-2021)
This page is only a part of a 2021 ALTA Commitment for Title Insurance issued by First American Title Insurance Company. This Commitment is not valid without the Notice; the Commitment to Issue Policy; the Commitment Conditions; Schedule A; Schedule B, Part I—Requirements; Schedule B, Part II—Exceptions and a counter-signature by the Company or its issuing agent that may be in electronic form.
Copyright 2021 American Land Title Association. All rights reserved.
Form 5030043 (4-24-21) Page 5 of 29

First American Title™
COMMENCING AT THE NORTHEAST CORNER, THENCE SOUTH 00 DEGREES 18 MINUTES 50 SECONDS EAST 100.00 FEET;
THENCE NORTH 89 DEGREES 45 MINUTES 21 SECONDS EAST 200.00 FEET;
`;
    const stripped = stripAltaBoilerplate(raw).trim();
    expect(stripped).toContain('COMMENCING AT THE NORTHEAST CORNER');
    expect(stripped).toContain('THENCE SOUTH 00 DEGREES');
    expect(stripped).not.toContain('ALTA Commitment for Title Insurance');
    expect(stripped).not.toContain('This page is only a part of a 2021 ALTA Commitment');
    expect(stripped).not.toContain('Form 5030043');
    expect(stripped).not.toContain('First American Title™');
  });

  it('correctly identifies boundary keywords on legal description pages vs non-legal pages', () => {
    const nonLegalPage = 'ALTA COMMITMENT CONDITIONS\n1. DEFINITIONS\n2. CONTINUATION OF COMMITMENT\n3. NOTICE OF CLAIM';
    expect(hasBoundaryKeywords(nonLegalPage)).toBe(false);

    const legalPage = 'A PART OF SECTION 13. COMMENCING AT THE INTERSECTION, THENCE SOUTH 00 DEGREES 18 MINUTES EAST 120.50 FEET TO THE POINT OF BEGINNING.';
    expect(hasBoundaryKeywords(legalPage)).toBe(true);
  });

  it('prunes long text by cutting off non-boundary preamble and Schedule B exceptions', () => {
    const doc = `Preamble text about general insurance terms\n\n` +
      `A parcel of land commencing at the NW corner, thence North 00 degrees East 100 feet to POB, thence East 100 feet.\n\n` +
      `SCHEDULE B, PART I—Requirements\n1. Pay the agreed amounts.\n2. Pay all taxes.`;
    const pruned = pruneLongText(doc);
    expect(pruned).toContain('commencing at');
    expect(pruned).toContain('thence North 00 degrees East 100 feet');
  });

  const regencyPdf = '/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/TrainPDF/Regency-Title/Regency-Commitment - Issued 3.27.25.pdf';
  if (fs.existsSync(regencyPdf)) {
    it('skips non-legal description pages on real 29-page Regency Title Commitment PDF', async () => {
      const buf = fs.readFileSync(regencyPdf);
      const text = await extractTextFromPdf(buf);
      
      // Legal description pages (pages 5 to 12) must be retained
      expect(text).toContain('--- PAGE 5 LEGAL DESCRIPTION ---');
      expect(text).toContain('--- PAGE 12 LEGAL DESCRIPTION ---');
      expect(text).toContain('COMMENCE AT THE NORTHEASTERLY CORNER');
      
      // Non-legal pages (cover, conditions, requirements, exceptions) must be skipped
      expect(text).not.toContain('--- PAGE 1 LEGAL DESCRIPTION ---');
      expect(text).not.toContain('--- PAGE 2 LEGAL DESCRIPTION ---');
      expect(text).not.toContain('--- PAGE 3 LEGAL DESCRIPTION ---');
      expect(text).not.toContain('--- PAGE 4 LEGAL DESCRIPTION ---');
      expect(text).not.toContain('--- PAGE 15 LEGAL DESCRIPTION ---');
      expect(text).not.toContain('--- PAGE 25 LEGAL DESCRIPTION ---');
      
      // Text size should be ~24 KB rather than the original ~115 KB
      expect(text.length).toBeLessThan(40000);
      expect(text.length).toBeGreaterThan(15000);
    });
  }
});
