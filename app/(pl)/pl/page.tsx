import type { Metadata } from "next";
import { PortfolioOpening } from "@/components/portfolio/PortfolioOpening";
import { getPortfolioCopy } from "@/content/portfolio";

export const metadata: Metadata = {
  title: { absolute: "Piotr Zandecki — Frontend Developer" },
  description: "Frontend developer z Warszawy tworzący wyraziste interfejsy i przemyślane interakcje cyfrowe.",
  alternates: { canonical: "/pl", languages: { en: "/", pl: "/pl", "x-default": "/" } },
  openGraph: {
    locale: "pl_PL",
    alternateLocale: "en_US",
    title: "Piotr Zandecki — Frontend Developer",
    description: "Inżynieria × interfejs × interakcja.",
    url: "/pl",
    images: [{ url: "/og.png", width: 1731, height: 909, alt: "Piotr Zandecki — Frontend Developer" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Piotr Zandecki — Frontend Developer",
    description: "Inżynieria × interfejs × interakcja.",
    images: ["/og.png"],
  },
};

export default function PolishHome() {
  return <PortfolioOpening copy={getPortfolioCopy("pl")} locale="pl" />;
}
