import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/lib/api/reports', () => ({
  reportsApi: {
    forms: vi.fn().mockResolvedValue({ data: { data: [], total: 0, page: 1, limit: 15 } }),
    downloadStoredForm: vi.fn(),
  },
}));

import { FormsArchive } from './FormsArchive';

// The archive used to have no way to ask for "everything generated in a
// period" — only a form-type filter and a document-number search, even
// though every row already carries a generatedAt timestamp.
describe('FormsArchive', () => {
  const html = renderToStaticMarkup(<FormsArchive refreshKey={0} />);

  it('offers a From and To date filter alongside the form-type filter', () => {
    expect(html).toContain('>From<');
    expect(html).toContain('>To<');
  });

  it('renders exactly the two date inputs the range needs', () => {
    const dateInputs = [...html.matchAll(/<input[^>]*type="date"[^>]*>/g)];
    expect(dateInputs).toHaveLength(2);
  });
});
