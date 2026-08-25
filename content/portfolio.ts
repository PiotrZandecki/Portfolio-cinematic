import type { AuroraStageId, GreenhouseStageId, ShowroomStageId } from "@/content/projects";

export type Locale = "en" | "pl";

export type PortfolioCopy = {
  role: string;
  positioning: string;
  location: string;
  scroll: string;
  languageLabel: string;
  skipLabel: string;
  ember: {
    chapter: string;
    category: string;
    discipline: string;
    year: string;
    title: string;
    description: string;
    cue: string;
  };
  showroom: {
    chapter: string;
    projectLabel: string;
    title: string;
    descriptor: readonly [string, string, string];
    ending: string;
    concepts: Record<ShowroomStageId, {
      order: string;
      title: string;
      discipline: string;
    }>;
  };
  greenhouse: {
    chapter: string;
    title: string;
    location: string;
    descriptor: readonly [string, string, string];
    propertyLabel: string;
    ending: string;
    concepts: Record<GreenhouseStageId, {
      order: string;
      title: string;
      context: string;
    }>;
  };
  aurora: {
    chapter: string;
    title: string;
    category: string;
    descriptor: readonly [string, string, string];
    finaleMarker: string;
    finaleCopy: string;
    developerBridge: string;
    stages: Record<AuroraStageId, {
      order: string;
      eyebrow: string;
      title: string;
      description: string;
    }>;
  };
  developer: {
    name: string;
    role: string;
    positioning: string;
    contactEyebrow: string;
    emailLabel: string;
    githubLabel: string;
    cvLabel: string;
    context: string;
    professionalLinksLabel: string;
    footerLinksLabel: string;
    privacyLabel: string;
    cookiesLabel: string;
    localeLabel: string;
    opensInNewTab: string;
  };
};

const copy: Record<Locale, PortfolioCopy> = {
  en: {
    role: "Frontend Developer",
    positioning: "Engineering × interface × interaction",
    location: "Warsaw / Poland",
    scroll: "Enter chapter 01",
    languageLabel: "Polski",
    skipLabel: "Skip to first project",
    ember: {
      chapter: "01 / Hospitality",
      category: "Selected work",
      discipline: "Interaction + Frontend",
      year: "2026",
      title: "Ember & Salt",
      description: "A digital dining room shaped by flame, restraint, and the rhythm of service.",
      cue: "First course",
    },
    showroom: {
      chapter: "02",
      projectLabel: "Project",
      title: "SHOWROOM",
      descriptor: ["Digital directions", "Different industries", "One showroom"],
      ending: "End of chapter 02",
      concepts: {
        roastery: { order: "01", title: "THE ROASTERY", discipline: "Hospitality / Editorial" },
        northline: { order: "02", title: "NORTHLINE", discipline: "Construction / Industrial" },
        velocity: { order: "03", title: "VELOCITY", discipline: "Automotive / Interaction" },
      },
    },
    greenhouse: {
      chapter: "03",
      title: "GREENHOUSE",
      location: "General Santos City",
      descriptor: ["Two homes", "Natural light", "Multilingual experience"],
      propertyLabel: "Fern House + Olive House",
      ending: "End of chapter 03",
      concepts: {
        place: { order: "01", title: "PLACE", context: "Fern House + Olive House" },
        gallery: { order: "02", title: "FERN → OLIVE", context: "24 photographs / Two homes" },
      },
    },
    aurora: {
      chapter: "04",
      title: "AURORA",
      category: "Beauty Studio / Service Experience",
      descriptor: ["Polish", "Clarity", "Service"],
      finaleMarker: "SELECTED MAIN WORK / 01—04",
      finaleCopy: "Four distinct digital experiences, complete.",
      developerBridge: "THE PROJECTS END HERE. THE MAKER REMAINS.",
      stages: {
        arrival: {
          order: "01",
          eyebrow: "Polished Light",
          title: "Signature Glow",
          description: "A bright editorial arrival that moves from brand atmosphere into a treatment-led beauty experience.",
        },
        service: {
          order: "02",
          eyebrow: "Service in Focus",
          title: "Service Experience",
          description: "A clear path through location, service discovery, and specialist matching—without completing a booking.",
        },
      },
    },
    developer: {
      name: "PIOTR ZANDECKI",
      role: "FRONTEND DEVELOPER",
      positioning: "I build expressive frontend interfaces with clear structure and considered interaction.",
      contactEyebrow: "LET’S CONNECT",
      emailLabel: "EMAIL PIOTR",
      githubLabel: "GitHub",
      cvLabel: "CV",
      context: "WARSAW / POLAND",
      professionalLinksLabel: "Professional links",
      footerLinksLabel: "Footer links",
      privacyLabel: "Privacy",
      cookiesLabel: "Cookies",
      localeLabel: "Polski",
      opensInNewTab: "opens in a new tab",
    },
  },
  pl: {
    role: "Frontend Developer",
    positioning: "Inżynieria × interfejs × interakcja",
    location: "Warszawa / Polska",
    scroll: "Przejdź do rozdziału 01",
    languageLabel: "English",
    skipLabel: "Przejdź do pierwszego projektu",
    ember: {
      chapter: "01 / Gastronomia",
      category: "Wybrany projekt",
      discipline: "Interakcja + Frontend",
      year: "2026",
      title: "Ember & Salt",
      description: "Cyfrowa sala restauracyjna ukształtowana przez ogień, powściągliwość i rytm serwisu.",
      cue: "Pierwsze danie",
    },
    showroom: {
      chapter: "02",
      projectLabel: "Projekt",
      title: "SHOWROOM",
      descriptor: ["Cyfrowe kierunki", "Różne branże", "Jeden showroom"],
      ending: "Koniec rozdziału 02",
      concepts: {
        roastery: { order: "01", title: "THE ROASTERY", discipline: "Gościnność / Edytorial" },
        northline: { order: "02", title: "NORTHLINE", discipline: "Budownictwo / Przemysł" },
        velocity: { order: "03", title: "VELOCITY", discipline: "Motoryzacja / Interakcja" },
      },
    },
    greenhouse: {
      chapter: "03",
      title: "GREENHOUSE",
      location: "General Santos City",
      descriptor: ["Dwa domy", "Naturalne światło", "Wielojęzyczne doświadczenie"],
      propertyLabel: "Fern House + Olive House",
      ending: "Koniec rozdziału 03",
      concepts: {
        place: { order: "01", title: "MIEJSCE", context: "Fern House + Olive House" },
        gallery: { order: "02", title: "FERN → OLIVE", context: "24 fotografie / Dwa domy" },
      },
    },
    aurora: {
      chapter: "04",
      title: "AURORA",
      category: "Studio urody / Doświadczenie usługowe",
      descriptor: ["Dopracowanie", "Przejrzystość", "Obsługa"],
      finaleMarker: "WYBRANE GŁÓWNE PROJEKTY / 01—04",
      finaleCopy: "Cztery odrębne doświadczenia cyfrowe, domknięte.",
      developerBridge: "PROJEKTY KOŃCZĄ SIĘ TUTAJ. POZOSTAJE ICH AUTOR.",
      stages: {
        arrival: {
          order: "01",
          eyebrow: "Polished Light",
          title: "Signature Glow",
          description: "Jasne, edytorialowe wejście prowadzące od atmosfery marki do doświadczenia zabiegowego.",
        },
        service: {
          order: "02",
          eyebrow: "Usługa w centrum",
          title: "Doświadczenie usługowe",
          description: "Czytelna droga przez lokalizację, wybór usługi i dopasowanie specjalisty—bez finalizacji rezerwacji.",
        },
      },
    },
    developer: {
      name: "PIOTR ZANDECKI",
      role: "FRONTEND DEVELOPER",
      positioning: "Tworzę wyraziste interfejsy frontendowe o czytelnej strukturze i przemyślanej interakcji.",
      contactEyebrow: "POROZMAWIAJMY",
      emailLabel: "NAPISZ DO PIOTRA",
      githubLabel: "GitHub",
      cvLabel: "CV",
      context: "WARSZAWA / POLSKA",
      professionalLinksLabel: "Linki zawodowe",
      footerLinksLabel: "Linki w stopce",
      privacyLabel: "Prywatność",
      cookiesLabel: "Cookies",
      localeLabel: "English",
      opensInNewTab: "otwiera się w nowej karcie",
    },
  },
};

export function getPortfolioCopy(locale: Locale) { return copy[locale]; }
