import { EmployeeWorkspace } from '@/components/employee/EmployeeWorkspace';

export default async function RequisitionDetailPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  return <EmployeeWorkspace slug="requisitions" openId={id} />;
}
