'use client';

import dynamic from 'next/dynamic';

const FaqPage = dynamic(
  () => import('@/views/FaqPage').then((module) => ({ default: module.FaqPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <FaqPage />;
}
