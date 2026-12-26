import { Downloads } from "@/components/Downloads";
import { LanguageLinks, LanguageMenu } from "@/components/LanguageLinks";
import { Lit } from "@/components/Lit";
import { PrimaryDownload } from "@/components/PrimaryDownload";
import { Story } from "@/components/Story";
import { megabytes, PLAYER, releases, type Release } from "@/lib/site";
import { TEXTS, type Lang } from "@/lib/texts";

/** Without scripts the steps stand one under another. */
const NO_SCRIPT = `
.story, .stage { height: auto; }
.stage { position: static; background: var(--violet); }
.step { position: static; width: auto; padding: 40px var(--side); opacity: 1 !important; }
.step-4 h2 span + span { position: static; }
.scene, .voice, .motion { display: none; }
.lit { color: #fff; }`;

export default async function Page({ params }: { params: Promise<{ lang?: string[] }> }) {
  const lang = ((await params).lang?.[0] ?? "en") as Lang;
  const t = TEXTS[lang];
  const { mac, android } = releases;
  // Each half stands on its own colour.
  const [before, after] = t.devices.title.split(/(?<=,) /);
  const block = ({ title, text }: { title: string; text: string }) => (
    <>
      <h2>{title}</h2>
      <p>{text}</p>
    </>
  );
  const file = (release: Release | null) =>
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
          bar={
            <header className="bar">
              <span className="brand">
                <img src="/logo.svg" alt="" width={44} height={44} />
                Moodify
              </span>
              <div className="bar-links">
                <LanguageMenu current={lang} label={t.language} />
                <a className="pill" href={`${PLAYER}/login`}>
                  {t.signIn}
                </a>
              </div>
            </header>
          }
          steps={[
            <>
              <h1>{t.headline}</h1>
              <p>{t.lead}</p>
              <div className="actions">
                <PrimaryDownload
                  mac={mac?.url}
                  android={android?.url}
                  labels={{ mac: t.downloadMac, android: t.downloadAndroid, web: t.openBrowser, all: t.otherPlatforms }}
                />
              </div>
            </>,
            block(t.voice),
            block(t.automix),
            block(t.mixes),
            <>
              <h2>
                <span>{before}</span> <span>{after}</span>
              </h2>
              <p>{t.devices.text}</p>
            </>,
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
                steps: mac ? { title: t.mac.helpTitle, list: t.mac.help } : undefined,
              },
              {
                id: "android",
                name: "Android",
                note: t.android.note,
                action: file(android),
                steps: android ? { title: t.android.helpTitle, list: t.android.help } : undefined,
              },
              {
                id: "iphone",
                name: "iPhone",
                note: t.iphone.note,
                action: player,
                steps: { title: t.iphone.helpTitle, list: t.iphone.help },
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
      </main>

      <footer>
        <span className="brand">
          <img src="/logo.svg" alt="" width={36} height={36} />
          Moodify
        </span>
        <LanguageLinks current={lang} label={t.language} />
      </footer>
    </>
  );
}
