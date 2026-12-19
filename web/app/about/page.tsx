'use client';

import dynamic from 'next/dynamic';

const AboutPage = dynamic(
  () => import('@/views/AboutPage').then((module) => ({ default: module.AboutPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <AboutPage />;
}
