"use client";

import Link from "next/link";
import "./globals.css";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <main className="error-shell" aria-labelledby="error-title">
          <p className="error-shell__mark" aria-hidden="true">PZ.</p>
          <div className="error-shell__content">
            <p className="error-shell__code">Application error</p>
            <h1 id="error-title">The interface paused unexpectedly.</h1>
            <p>Try this view again, or return to the Portfolio opening.</p>
            <div className="error-shell__actions">
              <button type="button" onClick={reset}>Try again</button>
              <Link href="/">Back to Portfolio</Link>
            </div>
          </div>
          <p className="error-shell__footer">Piotr Zandecki / Frontend Developer</p>
        </main>
      </body>
    </html>
  );
}
