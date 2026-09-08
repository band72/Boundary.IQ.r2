import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import DxfPreview from './DxfPreview.jsx';

const STATIONS = [
  { northing: 5000, easting: 5000 },
  { northing: 5000, easting: 5150 },
  { northing: 5150, easting: 5150 },
  { northing: 5150, easting: 5000 },
];
const COURSES = [
  { type: 'Line', bearing: 'N90°00\'00"E', distance: 150 },
  { type: 'Line', bearing: 'N00°00\'00"E', distance: 150 },
  { type: 'Line', bearing: 'S90°00\'00"W', distance: 150 },
  { type: 'Line', bearing: 'S00°00\'00"W', distance: 150 },
];

describe('DxfPreview — commencement tie', () => {
  it('renders no tie badge or P.O.C. marker when there is no commencement path', () => {
    const { container, queryByText } = render(
      <DxfPreview stations={STATIONS} courses={COURSES} commencementPath={[]} />,
    );
    expect(container.querySelector('#svg-tie-badge')).toBeNull();
    expect(queryByText('P.O.C.')).toBeNull();
    expect(container.querySelector('#dxf-preview-svg')).not.toBeNull();
  });

  it('draws the dashed tie + P.O.C. marker when a path (>= 2 pts) is supplied', () => {
    const commencementPath = [
      { northing: 4700, easting: 5000 },
      { northing: 5000, easting: 5000 },
    ];
    const { container, getByText } = render(
      <DxfPreview
        stations={STATIONS}
        courses={COURSES}
        commencementPath={commencementPath}
        commencementCourses={[{ bearing: 'N00°00\'00"E', distance: 300 }]}
        referencePoint={{ name: 'SE corner of Section 12' }}
      />,
    );
    expect(container.querySelector('#svg-tie-badge')).not.toBeNull();
    expect(getByText('P.O.C.')).toBeInTheDocument();
    expect(getByText('SE corner of Section 12')).toBeInTheDocument();
    // dashed stroke on at least one tie segment
    const dashed = [...container.querySelectorAll('line')].some(l => l.getAttribute('stroke-dasharray') === '7,4');
    expect(dashed).toBe(true);
  });

  it('ignores a single-point (degenerate) commencement path', () => {
    const { container } = render(
      <DxfPreview stations={STATIONS} courses={COURSES} commencementPath={[{ northing: 5000, easting: 5000 }]} />,
    );
    expect(container.querySelector('#svg-tie-badge')).toBeNull();
  });
});
