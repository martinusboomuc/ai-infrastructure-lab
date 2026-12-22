import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Credit desk", template: "%s | Credit desk" },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            Credit desk
          </Link>
          <span className="topbar-note">Demo: invented names on anonymised cases.</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
