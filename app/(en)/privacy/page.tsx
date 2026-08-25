import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Privacy",
  description: "Privacy information for the portfolio of Piotr Zandecki.",
  alternates: { canonical: "/privacy", languages: { en: "/privacy", pl: "/pl/privacy" } },
  openGraph: { title: "Privacy — Piotr Zandecki", description: "Privacy information for the portfolio of Piotr Zandecki.", url: "/privacy", images: [] },
  twitter: { title: "Privacy — Piotr Zandecki", description: "Privacy information for the portfolio of Piotr Zandecki.", images: [] },
};

export default function PrivacyPage() { return <LegalPage kind="privacy" locale="en" />; }
