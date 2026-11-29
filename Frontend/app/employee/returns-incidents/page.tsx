import { EmployeeWorkspace } from '@/components/employee/EmployeeWorkspace';

export default async function EmployeeReturnsIncidentsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ open?: string | string[]; returnAsset?: string | string[] }> }>) {
  const { open, returnAsset } = await searchParams;
  const openId = typeof open === 'string' ? open : undefined;
  return <EmployeeWorkspace slug="returns-incidents" openId={openId}
    returnAssetId={!openId && typeof returnAsset === 'string' ? returnAsset : undefined} />;
}
