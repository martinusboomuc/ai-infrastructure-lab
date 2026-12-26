import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Desk", template: "%s | Desk" },
  robots: { index: false, follow: false },
};

const sans = localFont({
  src: "../../node_modules/@fontsource/libertinus-sans/files/libertinus-sans-latin-400-normal.woff2",
  weight: "400",
  fallback: ["Optima", "sans-serif"],
});

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={sans.className}>
      <body>{children}</body>
    </html>
  );
}
