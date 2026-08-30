import { describe, it, expect } from 'vitest';
import * as geminiVision from '../services/geminiVision.js';
import { extractViaGemini } from '../services/llm/geminiProvider.js';

describe('Gemini 3.7 & Model Routing Support', () => {
  it('should allow setting provider to gemini with gemini-3.7-flash and gemini-3.7-pro', () => {
    geminiVision.setProvider('gemini', 'gemini-3.7-flash');
    expect(geminiVision.getActiveProvider()).toBe('gemini');
    expect(geminiVision.getActiveModel()).toBe('gemini-3.7-flash');

    geminiVision.setProvider('gemini', 'gemini-3.7-pro');
    expect(geminiVision.getActiveModel()).toBe('gemini-3.7-pro');
  });

  it('should correctly format the Gemini API URL for gemini-3.7-flash', async () => {
    let capturedUrl = null;
    const originalFetch = global.fetch;

    global.fetch = async (url, options) => {
      capturedUrl = url;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  classification: 'METES_BOUNDS',
                  courses: [
                    { courseNumber: 1, bearing: 'N 89°30\'00" E', distance: 660 },
                    { courseNumber: 2, bearing: 'S 00°15\'00" E', distance: 1320 },
                    { courseNumber: 3, bearing: 'S 89°30\'00" W', distance: 660 },
                    { courseNumber: 4, bearing: 'N 00°15\'00" W', distance: 1320 }
                  ]
                })
              }]
            }
          }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 }
        })
      };
    };

    try {
      const dummyBuffer = Buffer.from('test deed text', 'utf-8');
      const result = await extractViaGemini(dummyBuffer, 'text/plain', 'Extract courses', 'gemini-3.7-flash');
      
      expect(capturedUrl).toContain('models/gemini-3.7-flash:generateContent');
      const parsed = JSON.parse(result);
      expect(parsed.classification).toBe('METES_BOUNDS');
      expect(parsed.courses.length).toBe(4);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
