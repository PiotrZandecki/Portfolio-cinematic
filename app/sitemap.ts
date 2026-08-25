import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = "https://zandeckidev.pl";
  return ["", "/pl", "/privacy", "/pl/privacy", "/cookies", "/pl/cookies"].map((path) => ({
    url: `${baseUrl}${path}`,
    changeFrequency: path === "" || path === "/pl" ? "monthly" : "yearly",
    priority: path === "" || path === "/pl" ? 1 : 0.3,
  }));
}
