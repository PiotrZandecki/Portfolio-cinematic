import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Cookies",
  description: "Cookie information for the portfolio of Piotr Zandecki.",
  alternates: { canonical: "/cookies", languages: { en: "/cookies", pl: "/pl/cookies" } },
  openGraph: { title: "Cookies — Piotr Zandecki", description: "Cookie information for the portfolio of Piotr Zandecki.", url: "/cookies", images: [] },
  twitter: { title: "Cookies — Piotr Zandecki", description: "Cookie information for the portfolio of Piotr Zandecki.", images: [] },
};

export default function CookiesPage() { return <LegalPage kind="cookies" locale="en" />; }
