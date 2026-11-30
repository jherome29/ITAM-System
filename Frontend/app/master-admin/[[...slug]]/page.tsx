import { redirect } from 'next/navigation';
export default async function LegacyMasterAdminPage({ params, searchParams }: Readonly<{
  params: Promise<{ slug?: string[] }>;
  searchParams: Promise<{ open?: string | string[] }>;
}>) {
  const { slug } = await params;
  const segments = slug?.length ? [...slug] : ['dashboard'];
  const { open } = await searchParams;
  redirect('/system-admin/' + segments.map(encodeURIComponent).join('/') + (typeof open === 'string' ? `?open=${encodeURIComponent(open)}` : ''));
}
