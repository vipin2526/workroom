'use client';

import dynamic from 'next/dynamic';

const AppGate = dynamic(
  () => import('@/components/gates').then((module) => ({ default: module.AppGate })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <AppGate />;
}
