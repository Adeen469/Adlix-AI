import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { DM_Sans, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-dm-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://adlix.adeengamers946.workers.dev"),
  title: "Adlix AI — Free AI Chat Workspace",
  alternates: { canonical: "https://adlix.adeengamers946.workers.dev/" },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png" }],
  },
  description:
    "Adlix AI is a free AI chat workspace with fast streaming, multiple AI models, web search, canvas, projects, memory, and cloud sync.",
  openGraph: {
    title: "Adlix AI — Free AI Chat Workspace",
    url: "https://adlix.adeengamers946.workers.dev/",
    siteName: "Adlix AI",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Adlix AI" }],
    description:
      "Adlix AI is a free AI chat workspace with fast streaming, multiple AI models, web search, canvas, projects, memory, and cloud sync.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Adlix AI — Free AI Chat Workspace",
    description:
      "Adlix AI is a free AI chat workspace with fast streaming, multiple AI models, web search, canvas, projects, memory, and cloud sync.",
    images: ["/og-image.png"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${plusJakartaSans.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-[var(--background)] text-[var(--foreground)] antialiased selection:bg-[#10a37f]/30">
        <Script src="/extension-guard.js" strategy="beforeInteractive" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebApplication",
              name: "Adlix AI",
              url: "https://adlix.adeengamers946.workers.dev/",
              applicationCategory: "ChatApplication",
              offers: { "@type": "Offer", price: "0" },
            }),
          }}
        />
        {children}
      </body>
    </html>
  );
}
