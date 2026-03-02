import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000"),
  title: {
    default: "Document Forge Cloud",
    template: "%s | Document Forge Cloud"
  },
  description: "Secure developer-first PDF infrastructure dashboard for extraction, forms, signing, and API access management.",
  applicationName: "Document Forge Cloud",
  keywords: ["PDF", "document automation", "e-signature", "form builder", "template extraction", "API"],
  openGraph: {
    title: "Document Forge Cloud",
    description: "Secure developer-first PDF infrastructure dashboard.",
    type: "website",
    siteName: "Document Forge Cloud"
  },
  twitter: {
    card: "summary_large_image",
    title: "Document Forge Cloud",
    description: "Secure developer-first PDF infrastructure dashboard."
  },
  referrer: "strict-origin-when-cross-origin",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true
    }
  },
  icons: {
    icon: [{ url: "/logo.svg", type: "image/svg+xml" }],
    shortcut: ["/logo.svg"],
    apple: [{ url: "/logo.svg" }]
  }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => {
  try {
    const stored = localStorage.getItem('documentforge-theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = stored === 'dark' || stored === 'light' ? stored : (prefersDark ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', theme === 'dark');
  } catch (e) {}
})();`
          }}
        />
      </head>
      <body className="bg-shell text-brand-900">{children}</body>
    </html>
  );
}
