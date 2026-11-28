import { EmployeeWorkspace } from '@/components/employee/EmployeeWorkspace';

export default async function EmployeeCataloguePage({ searchParams }: Readonly<{ searchParams: Promise<{ q?: string | string[] }> }>) {
  const { q } = await searchParams;
  return <EmployeeWorkspace slug="catalogue" catalogueQuery={typeof q === 'string' ? q : undefined} />;
}
