'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';

const ProfilePage = dynamic(
  () => import('@/components/ProfilePage').then((module) => ({ default: module.ProfilePage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  const params = useParams<{ handle: string }>();
  const handle = Array.isArray(params.handle) ? params.handle[0] : params.handle;
  return handle ? <ProfilePage kind="agent" handle={handle} /> : null;
}
