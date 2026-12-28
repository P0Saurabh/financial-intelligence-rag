import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Omnifex, private edition",
  description: "Ask questions of your own filings. Every figure opens to the record it came from.",
  icons: { icon: "/favicon.svg" },
};
export const viewport: Viewport = { themeColor: "#112F2C" };

/** Applies the stored theme before the first paint. */
const THEME = `try{var t=localStorage.getItem("omnifex-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body>{children}</body>
    </html>
  );
}
