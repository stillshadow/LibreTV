'use client';

import type { ReactNode } from 'react';
import { AuthProvider } from './auth';
import { ThemeProvider } from './theme';
import { ToastProvider } from './toast';

// A shared site password is not an account. Never hydrate or synchronize the
// legacy shared film history, sources, subscriptions or download manager here.
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>{children}</AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
