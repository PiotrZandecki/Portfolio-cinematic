import Link from "next/link";
import type { Locale, PortfolioCopy } from "@/content/portfolio";
import { ScrollScene } from "@/components/motion/ScrollScene";
import { ProjectMediaFrame } from "@/components/media/ProjectMediaFrame";
import { ProjectMediaLink } from "@/components/media/ProjectMediaLink";
import { PersonJsonLd } from "@/components/seo/PersonJsonLd";
import { ShowroomChapter } from "@/components/portfolio/ShowroomChapter";
import { GreenhouseChapter } from "@/components/portfolio/GreenhouseChapter";
import { AuroraChapter } from "@/components/portfolio/AuroraChapter";
import { DeveloperFinale } from "@/components/portfolio/DeveloperFinale";
import { emberExternalTarget, emberOpeningMedia } from "@/content/projects";

type Props = { copy: PortfolioCopy; locale: Locale };

export function PortfolioOpening({ copy, locale }: Props) {
  const alternateHref = locale === "en" ? "/pl" : "/";

  return (
    <div className="site-shell" lang={locale}>
      <a className="skip-link" href="#ember-intro">{copy.skipLabel}</a>
      <main>
        <ScrollScene>
          <div className="scene-stage">
            <section className="hero" aria-labelledby="hero-title">
              <div className="hero__frame">
                <header className="masthead">
                  <span className="wordmark" aria-label="Piotr Zandecki">PZ.</span>
                  <Link className="locale-link" href={alternateHref} hrefLang={locale === "en" ? "pl" : "en"}>
                    {copy.languageLabel}
                  </Link>
                </header>
                <div className="hero__center">
                  <p className="eyebrow">{copy.role}</p>
                  <h1 className="hero__title" id="hero-title">
                    <span className="hero__line hero__line--first"><span className="hero__glyph-safe">Piotr</span></span>
                    <span className="hero__line hero__line--last"><span className="hero__glyph-safe">Zandecki</span></span>
                  </h1>
                  <p className="hero__positioning">{copy.positioning}</p>
                </div>
                <footer className="hero__footer" aria-label="Portfolio context">
                  <span>{copy.location}</span><span>Portfolio / 2026</span><span className="scroll-cue">{copy.scroll}</span>
                </footer>
              </div>
            </section>

            <section className="ember" aria-labelledby="ember-title">
              <ProjectMediaFrame media={emberOpeningMedia} className="ember__media" priority />
              <ProjectMediaLink target={emberExternalTarget} locale={locale} className="project-media-link--ember" />
              <header className="ember__header">
                <span>{copy.ember.category}</span>
                <span>{copy.ember.chapter}</span>
              </header>
              <div className="ember__content">
                <p className="ember__cue">{copy.ember.cue}</p>
                <h2 className="ember__title" id="ember-title">
                  <span>Ember</span><i>&amp;</i><span>Salt</span>
                </h2>
                <p className="ember__description">{copy.ember.description}</p>
              </div>
              <footer className="ember__meta" aria-label="Project details">
                <span>{copy.ember.chapter}</span>
                <span>{copy.ember.discipline}</span>
                <span>{copy.ember.year}</span>
              </footer>
            </section>
          </div>
        </ScrollScene>
        <section className="ember-tail" id="ember-intro" tabIndex={-1} aria-label={`${copy.ember.title} introduction`}>
          <p>{copy.ember.chapter}</p>
          <p>{copy.ember.description}</p>
          <span aria-hidden="true">01</span>
        </section>
        <ShowroomChapter copy={copy.showroom} locale={locale} />
        <GreenhouseChapter copy={copy.greenhouse} locale={locale} />
        <AuroraChapter copy={copy.aurora} locale={locale} />
        <DeveloperFinale copy={copy.developer} locale={locale} />
      </main>
      <PersonJsonLd />
    </div>
  );
}
