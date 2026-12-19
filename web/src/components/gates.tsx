'use client';

import { useEffect, useState } from 'react';
import App from '@/App';
import { AuthPage } from '@/views/AuthPage';
import { HomePage } from '@/views/HomePage';
import { readSession } from '@/lib/session';
import type { Session } from '@/lib/types';

function useStoredSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    setSession(readSession());
  }, []);
  return session;
}

export function HomeGate() {
  const session = useStoredSession();
  if (session === undefined) return null;
  return session ? <App /> : <HomePage />;
}

export function AppGate() {
  const session = useStoredSession();
  if (session === undefined) return null;
  return session ? <App /> : <AuthPage initialMode="login" />;
}
