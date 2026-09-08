import { describe, it, expect, beforeEach } from 'vitest';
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
});
