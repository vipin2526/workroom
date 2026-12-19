'use client';

import dynamic from 'next/dynamic';

const PrivacyPage = dynamic(
  () => import('@/views/PrivacyPage').then((module) => ({ default: module.PrivacyPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <PrivacyPage />;
}
