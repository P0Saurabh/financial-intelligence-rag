import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Financial Intelligence RAG",
  description:
    "Evidence-verified, local-first RAG workspace for corporate financial filings.",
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
