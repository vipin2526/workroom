'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';

const RoomLanding = dynamic(
  () => import('@/components/RoomLanding').then((module) => ({ default: module.RoomLanding })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  const params = useParams<{ code: string }>();
  const code = Array.isArray(params.code) ? params.code[0] : params.code;
  return code ? <RoomLanding code={code} /> : null;
}
