import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import EasyReaderTab from './EasyReaderTab.jsx';

beforeEach(() => {
  try { localStorage.clear(); } catch { /* jsdom */ }
});

describe('EasyReaderTab', () => {
  it('renders the three guided steps', () => {
    render(<EasyReaderTab />);
    expect(screen.getByRole('heading', { name: /Easy Reader/i })).toBeInTheDocument();
    expect(screen.getByText(/1 · Google API key/i)).toBeInTheDocument();
    expect(screen.getByText(/2 · Upload deeds/i)).toBeInTheDocument();
    expect(screen.getByText(/Choose files or drag & drop/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit/i })).toBeInTheDocument();
  });

  it('disables Submit until a key and at least one file are present', () => {
    render(<EasyReaderTab />);
    const submit = screen.getByRole('button', { name: /Submit/i });
    expect(submit).toBeDisabled();

    // key alone is not enough
    fireEvent.change(screen.getByPlaceholderText('AIza…'), { target: { value: 'AIzaTESTKEY' } });
    expect(submit).toBeDisabled();
  });

  it('persists the API key to localStorage', () => {
    render(<EasyReaderTab />);
    fireEvent.change(screen.getByPlaceholderText('AIza…'), { target: { value: 'AIzaPERSISTED' } });
    expect(localStorage.getItem('boundaryiq_easyreader_gemini_key')).toContain('AIzaPERSISTED');
  });

  it('toggles the API key visibility', () => {
    render(<EasyReaderTab />);
    const input = screen.getByPlaceholderText('AIza…');
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /Show/i }));
    expect(input).toHaveAttribute('type', 'text');
  });

  it('accepts files via the hidden input and lists them with a removable row', () => {
    const { container } = render(<EasyReaderTab />);
    const fileInput = container.querySelector('input[type="file"]');
    const pdf = new File(['%PDF-1.4'], 'lot-14.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdf] } });

    expect(screen.getByText('lot-14.pdf')).toBeInTheDocument();
    expect(screen.getByText(/1 file/i)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Remove lot-14.pdf/i));
    expect(screen.queryByText('lot-14.pdf')).toBeNull();
  });

  it('rejects unsupported file types with an error message', () => {
    const { container } = render(<EasyReaderTab />);
    const fileInput = container.querySelector('input[type="file"]');
    const exe = new File(['MZ'], 'malware.exe', { type: 'application/octet-stream' });
    fireEvent.change(fileInput, { target: { files: [exe] } });

    expect(screen.getByText(/unsupported file/i)).toBeInTheDocument();
    expect(screen.queryByText('malware.exe')).toBeNull();
  });

  it('submits files and renders multi-parcel results table correctly', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        succeeded: 2,
        failed: 0,
        totalProcessed: 1,
        results: [
          {
            fileName: 'regency.pdf',
            isMultiParcel: true,
            status: 'success',
            parcels: [
              {
                fileName: 'regency__Parcel A.pdf',
                status: 'success',
                traverse: { areaAcres: 61.7782, closure: { precisionRatio: '1:∞ (Perfect)' }, stations: [{}, {}] },
                extraction: { courses: [{}, {}, {}] },
                legalDescription: { legalDescription: 'A part of Section 24...' }
              },
              {
                fileName: 'regency__Parcel B.pdf',
                status: 'success',
                traverse: { areaAcres: 5.4253, closure: { precisionRatio: '1:∞ (Perfect)' }, stations: [{}, {}] },
                extraction: { courses: [{}, {}] },
                legalDescription: { legalDescription: 'A part of Section 13...' }
              }
            ]
          }
        ]
      })
    });

    const { container } = render(<EasyReaderTab />);
    fireEvent.change(screen.getByPlaceholderText('AIza…'), { target: { value: 'AIzaTESTKEY' } });
    const fileInput = container.querySelector('input[type="file"]');
    fireEvent.change(fileInput, { target: { files: [new File(['dummy'], 'regency.pdf', { type: 'application/pdf' })] } });

    const submit = screen.getByRole('button', { name: /Submit/i });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);

    expect(await screen.findByText('regency__Parcel A.pdf')).toBeInTheDocument();
    expect(screen.getByText('regency__Parcel B.pdf')).toBeInTheDocument();
    expect(screen.getByText('61.7782')).toBeInTheDocument();
    expect(screen.getByText('5.4253')).toBeInTheDocument();
  });
});
