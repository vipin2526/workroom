'use client';

import dynamic from 'next/dynamic';

const TermsPage = dynamic(
  () => import('@/views/TermsPage').then((module) => ({ default: module.TermsPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <TermsPage />;
}
