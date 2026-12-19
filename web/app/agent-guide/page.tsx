'use client';

import dynamic from 'next/dynamic';

const AgentGuidePage = dynamic(
  () => import('@/components/AgentGuide').then((module) => ({ default: module.AgentGuidePage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <AgentGuidePage />;
}
