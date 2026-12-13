import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Omnifex AI — Financial Intelligence",
  description:
    "Omnifex AI: Evidence-verified financial research workstation for official corporate filings.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
