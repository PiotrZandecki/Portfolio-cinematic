import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Prywatność",
  description: "Informacje o prywatności w portfolio Piotra Zandeckiego.",
  alternates: { canonical: "/pl/privacy", languages: { en: "/privacy", pl: "/pl/privacy" } },
  openGraph: { title: "Prywatność — Piotr Zandecki", description: "Informacje o prywatności w portfolio Piotra Zandeckiego.", url: "/pl/privacy", images: [] },
  twitter: { title: "Prywatność — Piotr Zandecki", description: "Informacje o prywatności w portfolio Piotra Zandeckiego.", images: [] },
};

export default function PolishPrivacyPage() { return <LegalPage kind="privacy" locale="pl" />; }
