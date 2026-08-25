import type { Metadata, Viewport } from "next";
import type { Locale } from "@/content/portfolio";

const siteUrl = "https://zandeckidev.pl";

const localized = {
  en: {
    canonical: "/",
    description:
      "Frontend developer in Warsaw engineering expressive interfaces and thoughtful digital interactions.",
    positioning: "Engineering × interface × interaction.",
    openGraphLocale: "en_US",
    alternateLocale: "pl_PL",
  },
  pl: {
    canonical: "/pl",
    description:
      "Frontend developer z Warszawy tworzący wyraziste interfejsy i przemyślane interakcje cyfrowe.",
    positioning: "Inżynieria × interfejs × interakcja.",
    openGraphLocale: "pl_PL",
    alternateLocale: "en_US",
  },
} as const;

export function getRootMetadata(locale: Locale): Metadata {
  const content = localized[locale];

  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: "Piotr Zandecki — Frontend Developer",
      template: "%s — Piotr Zandecki",
    },
    description: content.description,
    alternates: {
      canonical: content.canonical,
      languages: { en: "/", pl: "/pl", "x-default": "/" },
    },
    openGraph: {
      type: "website",
      locale: content.openGraphLocale,
      alternateLocale: content.alternateLocale,
      siteName: "Piotr Zandecki",
      title: "Piotr Zandecki — Frontend Developer",
      description: content.positioning,
      url: content.canonical,
      images: [
        {
          url: "/og.png",
          width: 1731,
          height: 909,
          alt: "Piotr Zandecki — Frontend Developer",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "Piotr Zandecki — Frontend Developer",
      description: content.positioning,
      images: ["/og.png"],
    },
    robots: { index: true, follow: true },
  };
}

export const siteViewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#080806",
};
