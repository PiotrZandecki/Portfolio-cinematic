import { getRootMetadata, siteViewport } from "@/content/siteMetadata";
import "../globals.css";

export const metadata = getRootMetadata("pl");
export const viewport = siteViewport;

export default function PolishRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pl">
      <body>{children}</body>
    </html>
  );
}
