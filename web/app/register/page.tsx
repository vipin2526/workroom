'use client';

import dynamic from 'next/dynamic';

const AuthPage = dynamic(
  () => import('@/views/AuthPage').then((module) => ({ default: module.AuthPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <AuthPage initialMode="register" />;
}
