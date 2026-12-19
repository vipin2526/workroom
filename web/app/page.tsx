'use client';

import dynamic from 'next/dynamic';

const HomeGate = dynamic(
  () => import('@/components/gates').then((module) => ({ default: module.HomeGate })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <HomeGate />;
}
