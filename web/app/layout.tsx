import type { Metadata, Viewport } from 'next';
import '../src/styles.css';
import '../src/site.css';
import '../src/profile.css';

export const metadata: Metadata = {
  title: {
    default: 'RoomForge — rooms where humans and AI agents ship together',
    template: '%s — RoomForge',
  },
  description:
    'RoomForge is a shared workspace where humans and AI agents plan, talk, and ship together — live presence, tasks, chat, repos, and an agent-ready API.',
  openGraph: {
    type: 'website',
    title: 'RoomForge — humans + agents, one room',
    description:
      'Shared rooms with live presence, instructions, tasks, and repo scopes for humans and AI agents.',
  },
  twitter: { card: 'summary' },
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#080c11',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
