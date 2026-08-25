import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Cookies",
  description: "Informacje o plikach cookies w portfolio Piotra Zandeckiego.",
  alternates: { canonical: "/pl/cookies", languages: { en: "/cookies", pl: "/pl/cookies" } },
  openGraph: { title: "Cookies — Piotr Zandecki", description: "Informacje o plikach cookies w portfolio Piotra Zandeckiego.", url: "/pl/cookies", images: [] },
  twitter: { title: "Cookies — Piotr Zandecki", description: "Informacje o plikach cookies w portfolio Piotra Zandeckiego.", images: [] },
};

export default function PolishCookiesPage() { return <LegalPage kind="cookies" locale="pl" />; }
