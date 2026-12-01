import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/lib/api/requisitions', () => ({ requisitionsApi: { create: vi.fn() } }));

import { RequisitionForm } from './RequisitionForm';

// CICC asked (2026-12-01) that requesters stop seeing what is in stock. The
// general form asks what is needed and why. The employee form can list names.
const html = renderToStaticMarkup(<RequisitionForm onSubmit={() => undefined} />);
// Attribute order in the markup is not stable, so find a tag by its name first.
const inputNamed = (name: string) =>
  [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]).find((tag) => tag.includes(`name="${name}"`)) ?? '';
const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('RequisitionForm', () => {
  it('opens the employee form with furniture selected and item search visible', () => {
    const employeeHtml = renderToStaticMarkup(<RequisitionForm showEmployeeItemNames onSubmit={() => undefined} />);
    expect(employeeHtml).toMatch(/<option value="Fixed" selected="">Furniture \/ office equipment<\/option>/);
    expect(employeeHtml).toContain('aria-label="Search item names"');
    expect(html).not.toContain('aria-label="Search item names"');
  });

  it('asks for a category in plain words', () => {
    const select = /<select[^>]*name="assetType"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1] ?? '';
    const options = [...select.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);
    expect(options).toEqual(['Computer / IT equipment', 'Furniture / office equipment', 'Office supplies']);
    expect(text).toContain('Category');
  });

  it('asks what is needed as free text', () => {
    expect(text).toContain('What do you need?');
    expect(inputNamed('itemDescription')).toContain('required');
  });

  it('says nothing about stock, availability or a catalogue', () => {
    expect(text).not.toMatch(/in stock|available|availability|inventory|catalogue/i);
  });

  it('caps the quantity at a fixed limit, never a stock count', () => {
    expect(inputNamed('quantity')).toMatch(/max="\d+"/);
    expect(text).not.toMatch(/max \d+/i);
  });
});
