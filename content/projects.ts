export type MediaBreakpoint = "desktop" | "mobile";

export type ProjectLinkLocale = "en" | "pl";

export type ProjectExternalTarget = {
  href: string;
  mobileHref?: string;
  labels: Record<ProjectLinkLocale, string>;
};

export type MediaSource = {
  src: string;
  breakpoint?: MediaBreakpoint;
  type?: "video/webm" | "image/avif" | "image/webp" | "image/jpeg" | "image/png";
};

export type ResponsiveVideoVariant = {
  src: string;
  poster: string;
  type: "video/webm";
};

export type ProjectVideoMedia = {
  id: string;
  kind: "video";
  variants: Record<MediaBreakpoint, ResponsiveVideoVariant>;
  alt: string;
  loop?: boolean;
};

export type ProjectImageMedia = {
  id: string;
  kind: "image";
  sources: readonly MediaSource[];
  alt: string;
};

export type ProjectMedia = ProjectVideoMedia | ProjectImageMedia;

export type ProjectDesktopVideoMedia = {
  id: string;
  kind: "video";
  variants: { desktop: ResponsiveVideoVariant };
  alt: string;
  loop?: boolean;
};

export type ProjectCatalogMedia = ProjectMedia | ProjectDesktopVideoMedia;

export type ShowroomStageId = "roastery" | "northline" | "velocity";

export type ShowroomStageMedia = {
  id: ShowroomStageId;
  media: ProjectVideoMedia;
  target: ProjectExternalTarget;
};

export type GreenhouseStageId = "place" | "gallery";

export type GreenhouseStageMedia =
  | { id: "place"; media: ProjectVideoMedia; target: ProjectExternalTarget }
  | { id: "gallery"; media: ProjectDesktopVideoMedia; target: ProjectExternalTarget };

export type AuroraStageId = "arrival" | "service";

export type AuroraStageMedia = {
  id: AuroraStageId;
  media: ProjectVideoMedia;
  target: ProjectExternalTarget;
};

export const projectMediaRoots = {
  ember: "/media/ember",
  showroom: "/media/showroom",
  greenhouse: "/media/greenhouse",
  aurora: "/media/aurora",
  vanta: "/media/supporting/vanta",
  veil: "/media/supporting/veil",
  velune: "/media/supporting/velune",
} as const;

export type Project = {
  slug: string;
  title: string;
  chapter: string;
  tier: "main" | "supporting";
  media: readonly ProjectCatalogMedia[];
};

export const emberOpeningMedia = {
  id: "ember-opening",
  kind: "video",
  variants: {
    desktop: {
      src: `${projectMediaRoots.ember}/ember-opening-final-desktop.webm`,
      poster: `${projectMediaRoots.ember}/ember-opening-final-desktop.webp`,
      type: "video/webm",
    },
    mobile: {
      src: `${projectMediaRoots.ember}/ember-opening-final-mobile.webm`,
      poster: `${projectMediaRoots.ember}/ember-opening-final-mobile.webp`,
      type: "video/webm",
    },
  },
  alt: "",
  loop: false,
} as const satisfies ProjectVideoMedia;

export const emberExternalTarget = {
  href: "https://ember.zandeckidev.pl",
  labels: {
    en: "Open EMBER & SALT live project in a new tab",
    pl: "Otwórz projekt EMBER & SALT w nowej karcie",
  },
} as const satisfies ProjectExternalTarget;

export const showroomStageMedia = [
  {
    id: "roastery",
    target: {
      href: "https://showroom.zandeckidev.pl/concepts/roastery",
      labels: {
        en: "Open The Roastery live project in a new tab",
        pl: "Otwórz projekt The Roastery w nowej karcie",
      },
    },
    media: {
      id: "showroom-roastery",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.showroom}/roastery/roastery-desktop.webm`,
          poster: `${projectMediaRoots.showroom}/roastery/roastery-desktop.webp`,
          type: "video/webm",
        },
        mobile: {
          src: `${projectMediaRoots.showroom}/roastery/roastery-mobile.webm`,
          poster: `${projectMediaRoots.showroom}/roastery/roastery-mobile.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
  {
    id: "northline",
    target: {
      href: "https://showroom.zandeckidev.pl/concepts/northline",
      labels: {
        en: "Open Northline live project in a new tab",
        pl: "Otwórz projekt Northline w nowej karcie",
      },
    },
    media: {
      id: "showroom-northline",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.showroom}/northline/northline-desktop.webm`,
          poster: `${projectMediaRoots.showroom}/northline/northline-desktop.webp`,
          type: "video/webm",
        },
        mobile: {
          src: `${projectMediaRoots.showroom}/northline/northline-mobile.webm`,
          poster: `${projectMediaRoots.showroom}/northline/northline-mobile.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
  {
    id: "velocity",
    target: {
      href: "https://showroom.zandeckidev.pl/concepts/velocity",
      labels: {
        en: "Open Velocity live project in a new tab",
        pl: "Otwórz projekt Velocity w nowej karcie",
      },
    },
    media: {
      id: "showroom-velocity",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.showroom}/velocity/velocity-desktop.webm`,
          poster: `${projectMediaRoots.showroom}/velocity/velocity-desktop.webp`,
          type: "video/webm",
        },
        mobile: {
          src: `${projectMediaRoots.showroom}/velocity/velocity-mobile.webm`,
          poster: `${projectMediaRoots.showroom}/velocity/velocity-mobile.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
] as const satisfies readonly ShowroomStageMedia[];

export const greenhouseStageMedia = [
  {
    id: "place",
    target: {
      href: "https://greenhouse.zandeckidev.pl/en/home/",
      mobileHref: "https://greenhouse.zandeckidev.pl/en/houses/",
      labels: {
        en: "Open the GREENHOUSE Place live project in a new tab",
        pl: "Otwórz projekt GREENHOUSE Miejsce w nowej karcie",
      },
    },
    media: {
      id: "greenhouse-place",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.greenhouse}/place/place-desktop.webm`,
          poster: `${projectMediaRoots.greenhouse}/place/place-desktop.webp`,
          type: "video/webm",
        },
        mobile: {
          src: `${projectMediaRoots.greenhouse}/place/place-mobile.webm`,
          poster: `${projectMediaRoots.greenhouse}/place/place-mobile.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
  {
    id: "gallery",
    target: {
      href: "https://greenhouse.zandeckidev.pl/en/gallery/",
      labels: {
        en: "Open the GREENHOUSE Gallery live project in a new tab",
        pl: "Otwórz galerię projektu GREENHOUSE w nowej karcie",
      },
    },
    media: {
      id: "greenhouse-gallery",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.greenhouse}/gallery/gallery-desktop.webm`,
          poster: `${projectMediaRoots.greenhouse}/gallery/gallery-desktop.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
] as const satisfies readonly GreenhouseStageMedia[];

export const auroraStageMedia = [
  {
    id: "arrival",
    target: {
      href: "https://aurora.zandeckidev.pl/",
      labels: {
        en: "Open the AURORA Arrival live project in a new tab",
        pl: "Otwórz projekt AURORA — Wejście w nowej karcie",
      },
    },
    media: {
      id: "aurora-arrival",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.aurora}/arrival/arrival-desktop.webm`,
          poster: `${projectMediaRoots.aurora}/arrival/arrival-desktop.webp`,
          type: "video/webm",
        },
        mobile: {
          src: `${projectMediaRoots.aurora}/arrival/arrival-mobile.webm`,
          poster: `${projectMediaRoots.aurora}/arrival/arrival-mobile.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
  {
    id: "service",
    target: {
      href: "https://aurora.zandeckidev.pl/booking",
      labels: {
        en: "Open the AURORA Service live project in a new tab",
        pl: "Otwórz projekt AURORA — Usługi w nowej karcie",
      },
    },
    media: {
      id: "aurora-service",
      kind: "video",
      variants: {
        desktop: {
          src: `${projectMediaRoots.aurora}/service/service-desktop.webm`,
          poster: `${projectMediaRoots.aurora}/service/service-desktop.webp`,
          type: "video/webm",
        },
        mobile: {
          src: `${projectMediaRoots.aurora}/service/service-mobile.webm`,
          poster: `${projectMediaRoots.aurora}/service/service-mobile.webp`,
          type: "video/webm",
        },
      },
      alt: "",
      loop: false,
    },
  },
] as const satisfies readonly AuroraStageMedia[];

export const projects = [
  { slug: "ember-and-salt", title: "EMBER & SALT", chapter: "01", tier: "main", media: [emberOpeningMedia] },
  {
    slug: "z-tech-showroom",
    title: "SHOWROOM",
    chapter: "02",
    tier: "main",
    media: showroomStageMedia.map((stage) => stage.media),
  },
  {
    slug: "greenhouse",
    title: "GREENHOUSE",
    chapter: "03",
    tier: "main",
    media: greenhouseStageMedia.map((stage) => stage.media),
  },
  {
    slug: "aurora",
    title: "AURORA",
    chapter: "04",
    tier: "main",
    media: auroraStageMedia.map((stage) => stage.media),
  },
  { slug: "vanta", title: "Vanta", chapter: "05", tier: "supporting", media: [] },
  { slug: "veil", title: "Veil", chapter: "06", tier: "supporting", media: [] },
  { slug: "velune", title: "Velune", chapter: "07", tier: "supporting", media: [] },
] as const satisfies readonly Project[];
