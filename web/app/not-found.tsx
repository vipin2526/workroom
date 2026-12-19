'use client';

import dynamic from 'next/dynamic';

const NotFoundPage = dynamic(
  () => import('@/views/NotFoundPage').then((module) => ({ default: module.NotFoundPage })),
  { ssr: false, loading: () => null },
);

export default function NotFound() {
  return <NotFoundPage />;
}
