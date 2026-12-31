import type { NextConfig } from "next";

function getDynamicAllowedOrigins(): string[] {
  const origins = [
    "localhost",
    "**.localhost",
    "127.0.0.1",
    "**.run.app",
    "*.run.app",
    "**.googleusercontent.com",
    "**.aistudio.google.com",
    "**.google.com",
    "**.pages.dev",
    "**.workers.dev",
  ];

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      const host = new URL(appUrl).hostname;
      if (host && !origins.includes(host)) {
        origins.push(host);
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }

  return origins;
}

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  allowedDevOrigins: getDynamicAllowedOrigins(),
};

export default nextConfig;
