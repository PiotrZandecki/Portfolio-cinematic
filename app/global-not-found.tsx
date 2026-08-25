import Link from "next/link";
import "./globals.css";

export default function GlobalNotFound() {
  return (
    <html lang="en">
      <head>
        <title>Page not found — Piotr Zandecki</title>
        <meta name="description" content="The requested Portfolio page could not be found." />
      </head>
      <body>
        <main className="error-shell" aria-labelledby="not-found-title">
          <p className="error-shell__mark" aria-hidden="true">PZ.</p>
          <div className="error-shell__content">
            <p className="error-shell__code">404 / Page not found</p>
            <h1 id="not-found-title">This route ends here.</h1>
            <p>The page may have moved, or the address may be incomplete.</p>
            <nav className="error-shell__actions" aria-label="Return to Portfolio">
              <Link href="/">Back to Portfolio</Link>
              <Link href="/pl" hrefLang="pl">Portfolio po polsku</Link>
            </nav>
          </div>
          <p className="error-shell__footer">Piotr Zandecki / Frontend Developer</p>
        </main>
      </body>
    </html>
  );
}
