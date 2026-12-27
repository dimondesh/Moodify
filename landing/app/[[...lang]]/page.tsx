import { Fragment } from "react";
import { Downloads } from "@/components/Downloads";
import { Faq } from "@/components/Faq";
import { Footer, Header } from "@/components/Frame";
import { Lit } from "@/components/Lit";
import { PrimaryDownload } from "@/components/PrimaryDownload";
import { Questions } from "@/components/Questions";
import { Story } from "@/components/Story";
import { schemaOf } from "@/lib/schema";
import { megabytes, PLAYER, releases, type Release } from "@/lib/site";
import { readPath, TEXTS, type Lang } from "@/lib/texts";

/** Without scripts the steps stand one under another. */
const NO_SCRIPT = `
.story, .stage { height: auto; }
.stage { position: static; background: var(--violet); }
.step { position: static; width: auto; padding: 40px var(--side); opacity: 1 !important; }
.step-4 h2 span + span { position: static; }
.scene, .voice, .motion { display: none; }
.lit { color: #fff; }`;

export default async function Page({ params }: { params: Promise<{ lang?: string[] }> }) {
  const { lang, page } = readPath((await params).lang);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaOf(lang, page)).replace(/</g, "\\u003c") }}
      />
      {page === "faq" ? <Faq lang={lang} /> : <Home lang={lang} />}
    </>
  );
}

function Home({ lang }: { lang: Lang }) {
  const t = TEXTS[lang];
  const { mac, windows, android, ios } = releases;
  // Each half stands on its own colour.
  const [before, after] = t.devices.title.split(/(?<=,) /);
  const block = ({ title, text }: { title: string; text: string }) => (
    <Fragment key={title}>
      <h2>{title}</h2>
      <p>{text}</p>
    </Fragment>
  );
  const file = (release?: Release | null) =>
    release ? (
      <a className="button" href={release.url}>
        {t.download}
        <small>
          {release.version}, {megabytes(release.size)} {t.megabytes}
        </small>
      </a>
    ) : (
      <span className="soon">{t.soon}</span>
    );

  const player = (
    <a className="button" href={PLAYER}>
      {t.openBrowser}
    </a>
  );

  return (
    <>
      <noscript>
        <style>{NO_SCRIPT}</style>
      </noscript>
      <main>
        <Story
          voiceLabel={t.voice.label}
          motion={t.motion}
          bar={<Header lang={lang} />}
          steps={[
            <Fragment key="hero">
              <h1>{t.headline}</h1>
              <p>{t.lead}</p>
              <div className="actions">
                <PrimaryDownload
                  mac={mac?.url}
                  windows={windows?.url}
                  android={android?.url}
                  labels={{
                    mac: t.downloadMac,
                    windows: t.downloadWindows,
                    android: t.downloadAndroid,
                    web: t.openBrowser,
                    all: t.otherPlatforms,
                  }}
                />
              </div>
            </Fragment>,
            block(t.voice),
            block(t.automix),
            block(t.mixes),
            <Fragment key="devices">
              <h2>
                <span>{before}</span> <span>{after}</span>
              </h2>
              <p>{t.devices.text}</p>
            </Fragment>,
          ]}
        />

        <Lit words={t.also} />

        <div className="downloads" id="download">
          <h2>{t.downloadTitle}</h2>
          <Downloads
            panels={[
              {
                id: "mac",
                name: "Mac",
                note: t.mac.note,
                action: file(mac),
                steps: mac ? [{ title: t.mac.helpTitle, list: t.mac.help }] : undefined,
              },
              {
                id: "windows",
                name: "Windows",
                note: t.windows.note,
                action: file(windows),
                steps: windows ? [{ title: t.windows.helpTitle, list: t.windows.help }] : undefined,
              },
              {
                id: "android",
                name: "Android",
                note: t.android.note,
                action: file(android),
                steps: android ? [{ title: t.android.helpTitle, list: t.android.help }] : undefined,
              },
              {
                id: "iphone",
                name: "iPhone",
                note: ios ? t.iphone.ipa.note : t.iphone.note,
                action: ios ? (
                  <div className="panel-actions">
                    {player}
                    <a className="button button-quiet" href={ios.url}>
                      {t.iphone.ipa.download}
                      <small>
                        {ios.version}, {megabytes(ios.size)} {t.megabytes}
                      </small>
                    </a>
                  </div>
                ) : (
                  player
                ),
                steps: [
                  { title: t.iphone.helpTitle, list: t.iphone.help },
                  ...(ios ? [{ title: t.iphone.ipa.helpTitle, list: t.iphone.ipa.help }] : []),
                ],
              },
              {
                id: "web",
                name: t.web.name,
                note: t.web.note,
                action: player,
              },
            ]}
          />
        </div>

        <Questions lang={lang} />
      </main>

      <Footer lang={lang} page="home" />
    </>
  );
}
