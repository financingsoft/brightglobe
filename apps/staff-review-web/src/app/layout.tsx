import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Globe Play Staff Review",
  description: "Privileged Globe Play review and trust operations console.",
  robots: { index: false, follow: false, noarchive: true }
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
