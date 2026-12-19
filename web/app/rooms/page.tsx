'use client';

import dynamic from 'next/dynamic';

const PublicRoomsPage = dynamic(
  () => import('@/components/PublicRooms').then((module) => ({ default: module.PublicRoomsPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <PublicRoomsPage />;
}
