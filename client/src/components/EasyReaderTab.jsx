import { useState, useRef } from 'react';
import { API } from '../config';
import { getAuthHeaders as getHeaders } from '../api';
import { useLocalStorage } from '../hooks/useLocalStorage';

const ALLOWED_EXT = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'txt'];
const MAX_FILES = 20;
const AISTUDIO_URL = 'https://aistudio.google.com/apikey';

const extOf = (name = '') => (name.split('.').pop() || '').toLowerCase();
const fmtSize = (b) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

function StatusBadge({ status }) {
  const map = {
    success: { bg: 'rgba(30,180,80,0.85)', fg: '#fff', label: '✓ Solved' },
    skipped: { bg: 'rgba(255,180,0,0.85)', fg: '#111', label: '⤼ Skipped' },
    error: { bg: 'rgba(255,60,60,0.85)', fg: '#fff', label: '✕ Failed' },
  };
  const s = map[status] || map.error;
  return (
    <span style={{ padding: '0.15rem 0.5rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700, background: s.bg, color: s.fg, whiteSpace: 'nowrap' }}>
      {s.label}
    </span>
  );
}

function download(filename, text, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function EasyReaderTab() {
  const [apiKey, setApiKey] = useLocalStorage('boundaryiq_easyreader_gemini_key', '');
  const [showKey, setShowKey] = useState(false);
  const [files, setFiles] = useState([]);        // File[]
  const [drag, setDrag] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);  // row[] | null
  const [summary, setSummary] = useState(null);  // { succeeded, failed, totalProcessed }
  const [dxfBusy, setDxfBusy] = useState({});    // { [idx]: bool }
  const fileInputRef = useRef(null);

  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    const kept = [];
    const rejected = [];
    for (const f of incoming) {
      // Matches BatchDeedTab's policy: accept by extension, or by MIME type
      // for images/PDFs so a renamed-but-valid file (e.g. missing extension) isn't rejected.
      const isAllowed = ALLOWED_EXT.includes(extOf(f.name)) || f.type.startsWith('image/') || f.type === 'application/pdf';
      if (isAllowed) kept.push(f);
      else rejected.push(f.name);
    }
    setFiles((prev) => {
      // de-dupe by name+size, cap at MAX_FILES
      const merged = [...prev];
      for (const f of kept) {
        if (!merged.some((p) => p.name === f.name && p.size === f.size)) merged.push(f);
      }
      return merged.slice(0, MAX_FILES);
    });
    if (rejected.length) {
      setError(`Skipped unsupported file${rejected.length > 1 ? 's' : ''}: ${rejected.join(', ')}. Allowed: ${ALLOWED_EXT.join(', ')}.`);
    } else {
      setError('');
    }
  };

  const removeFile = (i) => setFiles((prev) => prev.filter((_, idx) => idx !== i));
  const clearFiles = () => { setFiles([]); setError(''); };

  const onDrop = (e) => {
    e.preventDefault();
    setDrag(false);
    addFiles(e.dataTransfer.files);
  };

  const submit = async () => {
    if (!apiKey.trim()) { setError('Enter your Google API key first.'); return; }
    if (!files.length) { setError('Add at least one deed file.'); return; }
    setLoading(true);
    setError('');
    setResults(null);
    setSummary(null);
    try {
      const fd = new FormData();
      fd.append('geminiApiKey', apiKey.trim());
      files.forEach((f) => fd.append('images', f));

      const params = new URLSearchParams({ pobN: '5000', pobE: '5000', units: 'Feet', concurrency: '4' });
      const res = await fetch(`${API}/batchdeed/process?${params}`, {
        method: 'POST',
        headers: getHeaders(),
        body: fd,
      });

      const text = await res.text();
      let data;
      try { data = JSON.parse(text.trim()); }
      catch { throw new Error(`Server returned an unexpected response: ${text.slice(0, 200)}`); }

      if (!res.ok || data?.error) {
        throw new Error(data?.error || `Server error ${res.status}`);
      }

      setResults(Array.isArray(data.results) ? data.results : []);
      setSummary({
        succeeded: data.succeeded ?? 0,
        failed: data.failed ?? 0,
        totalProcessed: data.totalProcessed ?? (data.results?.length || 0),
      });
    } catch (e) {
      setError(String(e.message));
    } finally {
      setLoading(false);
    }
  };

  const downloadDxf = async (r, idx) => {
    if (!r?.traverse?.stations || r.traverse.stations.length < 2) return;
    setDxfBusy((b) => ({ ...b, [idx]: true }));
    try {
      const res = await fetch(`${API}/dxf/generate`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          stations: r.traverse.stations,
          adjustedStations: r.traverse.adjustedStations,
          courses: r.extraction?.courses || [],
          book: r.extraction?.book ?? null,
          page: r.extraction?.page ?? null,
          instrumentNumber: r.extraction?.instrumentNumber ?? null,
          referencePoint: r.traverse.referencePoint ?? null,
          commencementPath: r.traverse.commencementPath ?? [],
          commencementCourses: r.traverse.commencementCourses ?? [],
          parcel: r.fileName?.replace(/\.[^.]+$/, '') || 'boundary',
          areaAcres: r.traverse.areaAcres,
          perimeter: r.traverse.perimeter,
          basisOfBearings: 'DEED OF RECORD',
          overrideQc: true,
        }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.error || 'DXF export failed');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: `${(r.fileName || 'boundary').replace(/\.[^.]+$/, '')}.dxf`,
      });
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(`DXF export failed for ${r.fileName}: ${e.message}`);
    } finally {
      setDxfBusy((b) => ({ ...b, [idx]: false }));
    }
  };

function flattenResults(results = []) {
  const rows = [];
  (results || []).forEach((r, rIdx) => {
    if (r.isMultiParcel && Array.isArray(r.parcels) && r.parcels.length > 0) {
      r.parcels.forEach((p, pIdx) => {
        rows.push({
          rowKey: `${rIdx}-${pIdx}`,
          indexLabel: `${rIdx + 1}.${pIdx + 1}`,
          fileName: p.fileName || `${r.fileName} (${p.label || `Parcel ${pIdx + 1}`})`,
          displayName: p.fileName || `${r.fileName} — ${p.label || `Parcel ${pIdx + 1}`}`,
          parentFileName: r.fileName,
          status: p.status || 'success',
          traverse: p.traverse,
          extraction: p.extraction,
          legalDescription: p.legalDescription,
          error: p.error,
          skipReason: p.skipReason,
          isSubParcel: true,
        });
      });
    } else {
      rows.push({
        rowKey: `${rIdx}`,
        indexLabel: `${rIdx + 1}`,
        fileName: r.fileName,
        displayName: r.fileName,
        parentFileName: r.fileName,
        status: r.status,
        traverse: r.traverse,
        extraction: r.extraction,
        legalDescription: r.legalDescription,
        error: r.error,
        skipReason: r.skipReason,
        isSubParcel: false,
      });
    }
  });
  return rows;
}

  const downloadLegal = (r) => {
    const ld = r.legalDescription?.legalDescription;
    if (!ld) return;
    download(`${(r.fileName || 'deed').replace(/\.[^.]+$/, '')}_legal.txt`, ld);
  };

  const downloadAllLegal = () => {
    const flat = flattenResults(results);
    if (!flat.length) return;
    const body = flat.map((r) => {
      const sep = '='.repeat(72);
      if (r.status === 'error') return `${sep}\nPARCEL ${r.indexLabel}: ${r.displayName}\nERROR: ${r.error || 'unknown'}\n${sep}`;
      const prec = r.traverse?.closure?.precisionRatio ?? '—';
      const area = r.traverse?.areaAcres != null ? `${r.traverse.areaAcres.toFixed(4)} ac` : '—';
      const ld = r.legalDescription?.legalDescription ?? '(no legal description)';
      return `${sep}\nPARCEL ${r.indexLabel}: ${r.displayName}\nStatus: ${r.status}   Precision: ${prec}   Area: ${area}\n\n${ld}\n${sep}`;
    }).join('\n\n');
    download('easy-reader-results.txt', body);
  };

  const downloadJson = () => {
    if (!results?.length) return;
    download('easy-reader-results.json', JSON.stringify(results, null, 2), 'application/json');
  };

  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  const canSubmit = apiKey.trim() && files.length > 0 && !loading;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '0 0 0.5rem 0', color: 'var(--text-primary)', fontSize: '1.5rem' }}>
          ⚡ Easy Reader
        </h1>
        <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: 1.5 }}>
          Paste your Google API key, upload deeds, and download the results.
        </p>
      </div>

      {/* Step 1 — API key */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">🔑 1 · Google API key</div>
        </div>
        <div style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="AIza…"
              autoComplete="off"
              spellCheck={false}
              style={{ flex: 1, fontFamily: 'monospace' }}
            />
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setShowKey((v) => !v)}>
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <p style={{ margin: 0, fontSize: '0.73rem', color: 'var(--text-muted)' }}>
            Get a free key at{' '}
            <a href={AISTUDIO_URL} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>aistudio.google.com/apikey</a>.
            It's stored only in this browser and sent once per batch to run the extraction — it isn't logged or saved on the server.
          </p>
        </div>
      </div>

      {/* Step 2 — upload */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">📄 2 · Upload deeds</div>
          {files.length > 0 && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={clearFiles}>Clear</button>
          )}
        </div>
        <div style={{ padding: '1rem 1.25rem' }}>
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            style={{
              border: `1.5px dashed ${drag ? 'var(--accent)' : 'var(--border)'}`,
              background: drag ? 'rgba(61,127,255,0.06)' : 'var(--bg-elevated)',
              borderRadius: '0.6rem',
              padding: '1.5rem',
              textAlign: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
              onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
              style={{ display: 'none' }}
            />
            <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Choose files or drag & drop
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              PDF, image, Word or text · up to {MAX_FILES} files
            </div>
          </div>

          {files.length > 0 && (
            <div style={{ marginTop: '0.75rem' }}>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
                {files.length} file{files.length > 1 ? 's' : ''} · {fmtSize(totalBytes)}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', maxHeight: 200, overflowY: 'auto' }}>
                {files.map((f, i) => (
                  <div key={`${f.name}-${f.size}-${i}`} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '0.35rem 0.6rem', background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)', borderRadius: '0.4rem', fontSize: '0.78rem',
                  }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexShrink: 0 }}>
                      <span style={{ color: 'var(--text-muted)' }}>{fmtSize(f.size)}</span>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); removeFile(i); }}
                        style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1rem', lineHeight: 1 }}
                        aria-label={`Remove ${f.name}`}
                      >×</button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Step 3 — submit */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
        <button className="btn btn-primary" type="button" onClick={submit} disabled={!canSubmit}>
          {loading ? `⏳ Processing ${files.length} deed${files.length > 1 ? 's' : ''}…` : '▶ Submit'}
        </button>
        {loading && (
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            This can take up to ~1 minute per deed. Keep this tab open.
          </span>
        )}
      </div>

      {error && <div className="alert alert-error" style={{ whiteSpace: 'pre-wrap' }}>⚠ {error}</div>}

      {/* Results grid */}
      {results && (() => {
        const flatRows = flattenResults(results);
        return (
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                📊 Results
                {summary && (
                  <span style={{ fontWeight: 400, fontSize: '0.8rem', color: 'var(--text-muted)', marginLeft: '0.5rem' }}>
                    {flatRows.filter(r => r.status === 'success').length} solved · {flatRows.filter(r => r.status !== 'success').length} failed · {flatRows.length} parcel{flatRows.length !== 1 ? 's' : ''} ({results.length} file{results.length !== 1 ? 's' : ''})
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button className="btn btn-ghost btn-sm" type="button" onClick={downloadAllLegal} disabled={!flatRows.length}>⬇ All legal (.txt)</button>
                <button className="btn btn-ghost btn-sm" type="button" onClick={downloadJson} disabled={!results.length}>⬇ JSON</button>
              </div>
            </div>
            <div style={{ overflowX: 'auto', padding: '0.5rem 0.75rem 0.75rem' }}>
              <table className="data-table" style={{ width: '100%', fontSize: '0.8rem' }}>
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>#</th>
                    <th>Boundary / Parcel</th>
                    <th style={{ width: 90 }}>Status</th>
                    <th style={{ width: 90, textAlign: 'right' }}>Area (ac)</th>
                    <th style={{ width: 110 }}>Precision</th>
                    <th style={{ width: 70, textAlign: 'right' }}>Courses</th>
                    <th style={{ width: 190 }}>Download</th>
                  </tr>
                </thead>
                <tbody>
                  {flatRows.map((r, i) => {
                    const area = r.traverse?.areaAcres;
                    const prec = r.traverse?.closure?.precisionRatio;
                    const courses = r.extraction?.courses?.length;
                    const hasDxf = (r.traverse?.stations?.length || 0) >= 2;
                    const hasLegal = !!r.legalDescription?.legalDescription;
                    return (
                      <tr key={r.rowKey || i}>
                        <td>{r.indexLabel || (i + 1)}</td>
                        <td style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.displayName || r.fileName}>
                          <span style={{ fontWeight: r.isSubParcel ? 600 : 400 }}>{r.displayName || r.fileName}</span>
                          {r.status === 'error' && r.error && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--danger)', whiteSpace: 'normal' }}>{r.error}</div>
                          )}
                          {r.status === 'skipped' && r.skipReason && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', whiteSpace: 'normal' }}>{r.skipReason}</div>
                          )}
                        </td>
                        <td><StatusBadge status={r.status} /></td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{area != null ? area.toFixed(4) : '—'}</td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{prec || '—'}</td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{courses ?? '—'}</td>
                        <td>
                          <div style={{ display: 'flex', gap: '0.35rem' }}>
                            <button
                              className="btn btn-ghost btn-sm"
                              type="button"
                              disabled={!hasDxf || dxfBusy[r.rowKey || i]}
                              onClick={() => downloadDxf(r, r.rowKey || i)}
                            >
                              {dxfBusy[r.rowKey || i] ? '…' : 'DXF'}
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              type="button"
                              disabled={!hasLegal}
                              onClick={() => downloadLegal(r)}
                            >
                              Legal
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
