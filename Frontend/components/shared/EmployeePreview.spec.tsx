import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmployeePreviewButton } from './EmployeePreview';
import { employeeFacts, type EmployeeProfile } from '@/lib/people/employee-profile';

const person: EmployeeProfile = {
  id: '1',
  name: 'Juan Dela Cruz',
  employeeId: 'CICC-0042',
  division: 'ICT Division',
  officeOrSection: 'Network Section',
  role: 'employee',
  email: 'juan.delacruz@cicc.gov.ph',
};

describe('EmployeePreviewButton', () => {
  it('renders the name as a clickable button, not plain text', () => {
    const html = renderToStaticMarkup(<EmployeePreviewButton person={person} />);
    expect(html).toContain('<button');
    expect(html).toContain('Juan Dela Cruz');
  });

  it('renders the given label instead of the name when one is passed', () => {
    const html = renderToStaticMarkup(<EmployeePreviewButton person={person} label="Juan Dela Cruz · CICC-0042" />);
    expect(html).toContain('Juan Dela Cruz · CICC-0042');
  });

  it('falls back to the label (or nothing) when there is no person, without crashing', () => {
    expect(renderToStaticMarkup(<EmployeePreviewButton person={null} label="Unknown requester" />)).toContain('Unknown requester');
    expect(renderToStaticMarkup(<EmployeePreviewButton person={undefined} />)).not.toContain('<button');
  });
});

describe('employeeFacts', () => {
  it('shows the full allowed profile (CLAUDE.md §8.4), with the role mapped to its display name', () => {
    const facts = Object.fromEntries(employeeFacts(person));
    expect(facts['Employee ID']).toBe('CICC-0042');
    expect(facts['Division']).toBe('ICT Division');
    expect(facts['Office / Section']).toBe('Network Section');
    expect(facts['Role']).toBe('Employee');
    expect(facts['Email']).toBe('juan.delacruz@cicc.gov.ph');
  });

  it('falls back to "Not recorded" for a field the record does not carry', () => {
    const facts = Object.fromEntries(employeeFacts({ id: '2', name: 'Minimal Person', employeeId: 'CICC-0099' }));
    expect(facts['Division']).toBe('Not recorded');
    expect(facts['Office / Section']).toBe('Not recorded');
    expect(facts['Role']).toBe('Not recorded');
    expect(facts['Email']).toBe('Not recorded');
  });
});
