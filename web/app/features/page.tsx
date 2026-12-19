'use client';

import dynamic from 'next/dynamic';

const FeaturesPage = dynamic(
  () => import('@/views/FeaturesPage').then((module) => ({ default: module.FeaturesPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <FeaturesPage />;
}
