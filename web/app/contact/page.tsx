'use client';

import dynamic from 'next/dynamic';

const ContactPage = dynamic(
  () => import('@/views/ContactPage').then((module) => ({ default: module.ContactPage })),
  { ssr: false, loading: () => null },
);

export default function Page() {
  return <ContactPage />;
}
