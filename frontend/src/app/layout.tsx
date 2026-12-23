// src/app/layout.tsx
import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import { siteMetadata } from "@/lib/routeMetadata";

import "./globals.css";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/layout/AppShell";
import { AuthProvider } from "@/hooks/useAuth";
import { AnalyticsProvider } from "@/components/AnalyticsProvider";
import { ToastContainer } from "@/components/ui/ToastContainer";
import { ToastProvider } from "@/hooks/useToast";
import { ThemeProvider } from "@/hooks/useTheme";
import RegisterSW from "@/components/RegisterSW";
import { CommandPalette } from "@/components/CommandPalette";
import { FeatureFlagsProvider } from "@/components/FeatureFlagsProvider";
import { FlagDebugPanel } from "@/components/admin/FlagDebugPanel";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-manrope",
});

export const metadata: Metadata = {
  title: siteMetadata.title,
  description: siteMetadata.description,
  manifest: "/manifest.json",
  themeColor: "#1a3a1a",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "innov8",
  },
  other: {
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "black-translucent",
  },
};

/**
 * Inline script that runs before paint to apply the persisted theme class
 * on <html>, preventing a flash of the wrong theme (FOUC).
 * Reads from localStorage; falls back to system preference.
 */
const themeScript = `
(function(){
  var dark = false;
  try {
    var stored = localStorage.getItem('amana-theme-preference');
    dark = stored === 'dark' || (stored !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch(e) {
    dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  document.documentElement.classList.add(dark ? 'dark' : 'light');
})();
`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${manrope.variable} font-sans bg-primary text-text-primary antialiased`}
      >
        <ThemeProvider>
          <AnalyticsProvider>
            <AuthProvider>
              <ToastProvider>
                <FeatureFlagsProvider>
                  <AppShell>{children}</AppShell>
                  <CommandPalette />
                  <RegisterSW />
                  <ToastContainer />
                  <FlagDebugPanel />
                </FeatureFlagsProvider>
              </ToastProvider>
            </AuthProvider>
          </AnalyticsProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
