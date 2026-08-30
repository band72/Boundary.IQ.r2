import { useMemo } from 'react';
import { calculateAliquotAcres } from './aliquotHelper';

/**
 * Interactive / visual diagram for PLSS Aliquot Section Subdivisions.
 */
export function AliquotVisualizer({ fractions = [], sectionNumber = 1, township = '1N', range = '1E' }) {
  const acres = useMemo(() => calculateAliquotAcres(fractions), [fractions]);

  return (
    <div style={{
      background: 'rgba(255, 255, 255, 0.03)',
      border: '1px solid rgba(255, 255, 255, 0.1)',
      borderRadius: '8px',
      padding: '1rem',
      color: 'var(--text-primary, #fff)',
      maxWidth: '380px'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', fontSize: '0.85rem' }}>
        <strong>Sec {sectionNumber}, T{township}, R{range}</strong>
        <span style={{ color: 'var(--accent, #3d7fff)', fontWeight: 600 }}>{acres} Nominal Acres</span>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gridTemplateRows: '1fr 1fr',
        gap: '4px',
        width: '100%',
        height: '200px',
        border: '2px solid rgba(255, 255, 255, 0.2)',
        borderRadius: '4px',
        padding: '4px',
        background: 'rgba(0, 0, 0, 0.2)'
      }}>
        <div style={{ border: '1px dashed rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>
          NW ¼ (160 ac)
        </div>
        <div style={{ border: '1px dashed rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>
          NE ¼ (160 ac)
        </div>
        <div style={{ border: '1px dashed rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>
          SW ¼ (160 ac)
        </div>
        <div style={{ border: '1px dashed rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>
          SE ¼ (160 ac)
        </div>
      </div>
    </div>
  );
}
