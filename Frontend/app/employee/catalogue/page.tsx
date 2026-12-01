import { redirect } from 'next/navigation';

// The Asset Catalogue is retired for requesters (CICC, 2026-12-01): they describe what
// they need instead of browsing stock. Old links and bookmarks (with or without ?q=)
// land on the new-requisition screen; the query is not needed there.
export default function EmployeeCataloguePage() {
  redirect('/employee/requisitions/new');
}
