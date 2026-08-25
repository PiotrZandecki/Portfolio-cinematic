import { getRootMetadata, siteViewport } from "@/content/siteMetadata";
import "../globals.css";

export const metadata = getRootMetadata("en");
export const viewport = siteViewport;

export default function EnglishRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
