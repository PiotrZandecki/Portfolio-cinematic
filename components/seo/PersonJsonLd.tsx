export function PersonJsonLd() {
  const data = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: "Piotr Zandecki",
    url: "https://zandeckidev.pl",
    jobTitle: "Frontend Developer",
    sameAs: ["https://github.com/PiotrZandecki"],
    address: { "@type": "PostalAddress", addressLocality: "Warsaw", addressCountry: "PL" },
  };

  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
