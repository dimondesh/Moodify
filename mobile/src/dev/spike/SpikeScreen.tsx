/* eslint-disable react-hooks/refs, react-hooks/preserve-manual-memoization -- throwaway spike: the screen renders straight
   from the mutable engine; the real player (phase 2) keeps state in a store. */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioManager, PlaybackNotificationManager } from 'react-native-audio-api';
import * as Linking from 'expo-linking';

import { runAutotest, runDropTest, runM4aMemoryTest, runSlowNetworkTest } from './autotest';

import { EQ_FREQUENCIES, SpikeEngine, type Deck } from './SpikeEngine';
import { API_URL, loadSpikeTracks, type SpikeTrack } from './tracks';

const CROSSFADE_SECONDS = 8;
const RATES = [0.8, 1, 1.25];
const BINS = 32;

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

const log = (msg: string) => console.log(`[spike] ${msg}`);

export default function SpikeScreen() {
  'use no memo'; // engine getters are read during render; compiler memoization would freeze them
  const insets = useSafeAreaInsets();
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const engineRef = useRef<SpikeEngine | null>(null);
  const [tracks, setTracks] = useState<SpikeTrack[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  // index into `tracks` for each deck
  const deckTrack = useRef<[number, number]>([-1, -1]);
  const [instrumental, setInstrumental] = useState(false);
  const [rate, setRate] = useState(1);
  const [eq, setEq] = useState<number[]>(EQ_FREQUENCIES.map(() => 0));
  const [spectrum, setSpectrum] = useState<number[]>(() => new Array(BINS).fill(0));
  const [events, setEvents] = useState<string[]>([]);
  const wasPlayingBeforeInterruption = useRef(false);
  const progressWidth = useRef(0);

  const note = useCallback((msg: string) => {
    log(msg);
    if (__DEV__ && msg.startsWith('AUTOTEST')) {
      fetch('http://localhost:8099/spike-log', { method: 'POST', body: msg }).catch(() => {});
    }
    setEvents((e) => [`${new Date().toLocaleTimeString()} ${msg}`, ...e].slice(0, 30));
  }, []);

  if (!engineRef.current) engineRef.current = new SpikeEngine(rerender);
  const engine = engineRef.current;

  const trackOf = (deck: Deck) => tracks[deckTrack.current[engine.decks.indexOf(deck)]];

  const updateNowPlaying = useCallback(() => {
    const deck = engine.current;
    const t = tracks[deckTrack.current[engine.active]];
    if (!t) return;
    PlaybackNotificationManager.show({
      title: instrumental ? `${t.title} (instrumental)` : t.title,
      artist: t.artist,
      album: 'Moodify spike',
      artwork: t.artwork,
      duration: deck.duration || t.duration,
      elapsedTime: deck.position,
      speed: deck.state === 'playing' ? rate : 0,
      state: deck.state === 'playing' ? 'playing' : 'paused',
    }).catch((e) => note(`notification error: ${String(e)}`));
  }, [engine, tracks, instrumental, rate, note]);

  const urlFor = useCallback(
    (t: SpikeTrack) => (instrumental && t.instrumentalUrl ? t.instrumentalUrl : t.audioUrl),
    [instrumental],
  );

  const playIndex = useCallback(
    (i: number) => {
      const t = tracks[i];
      if (!t) return;
      const deck = engine.current;
      engine.next.unload();
      engine.decks[1 - engine.active].gain.gain.value = 0;
      deck.gain.gain.value = 1;
      deck.setRate(rate);
      deck.load(urlFor(t));
      deckTrack.current[engine.active] = i;
      note(`deck ${deck.name}: load "${t.title}" open=${deck.openMs}ms dur=${deck.duration.toFixed(1)}`);
      if (deck.state === 'ready') deck.play();
      else note(`deck ${deck.name}: ${deck.error}`);
      updateNowPlaying();
    },
    [engine, tracks, rate, urlFor, note, updateNowPlaying],
  );

  const togglePlay = useCallback(() => {
    const deck = engine.current;
    if (deck.state === 'playing') deck.pause();
    else if (deck.state === 'empty') playIndex(0);
    else if (deck.state === 'ended') {
      deck.seek(0);
      deck.play();
    } else deck.play();
    updateNowPlaying();
  }, [engine, playIndex, updateNowPlaying]);

  const skip = useCallback(
    (dir: 1 | -1) => {
      if (!tracks.length) return;
      const cur = deckTrack.current[engine.active];
      playIndex((Math.max(cur, 0) + dir + tracks.length) % tracks.length);
    },
    [engine, tracks, playIndex],
  );

  const startCrossfade = useCallback(() => {
    if (!tracks.length || engine.crossfading) return;
    const cur = deckTrack.current[engine.active];
    const nextIdx = (Math.max(cur, 0) + 1) % tracks.length;
    const next = engine.next;
    next.setRate(rate);
    next.load(urlFor(tracks[nextIdx]));
    deckTrack.current[1 - engine.active] = nextIdx;
    note(`crossfade ${engine.current.name}→${next.name} ${CROSSFADE_SECONDS}s, open=${next.openMs}ms`);
    engine.crossfade(CROSSFADE_SECONDS, () => {
      note(`crossfade done, active=${engine.current.name}`);
      updateNowPlaying();
    });
  }, [engine, tracks, rate, urlFor, note, updateNowPlaying]);

  const toggleInstrumental = useCallback(() => {
    const deck = engine.current;
    const t = tracks[deckTrack.current[engine.active]];
    const nextMode = !instrumental;
    setInstrumental(nextMode);
    if (!t || deck.state === 'empty') return;
    // Same switch the web player does: keep position, swap source.
    const pos = deck.position;
    const wasPlaying = deck.state === 'playing';
    deck.load(nextMode && t.instrumentalUrl ? t.instrumentalUrl : t.audioUrl);
    deck.seek(pos);
    if (wasPlaying) deck.play();
    note(`instrumental=${nextMode} at ${pos.toFixed(1)}s open=${deck.openMs}ms`);
  }, [engine, tracks, instrumental, note]);

  const applyRate = useCallback(
    (r: number) => {
      setRate(r);
      engine.decks.forEach((d) => d.setRate(r));
      note(`rate ${r}`);
    },
    [engine, note],
  );

  // Latest callbacks for the autotest script, which outlives renders.
  // In-app seeks push the new position to Now Playing right away (otherwise the
  // lock screen / Control Center would wait for the 5 s refresh).
  const seekTo = useCallback(
    (pos: number) => {
      engine.current.seek(pos);
      updateNowPlaying();
    },
    [engine, updateNowPlaying],
  );

  const actions = useRef({ playIndex, startCrossfade, toggleInstrumental, applyRate, togglePlay });
  useEffect(() => {
    actions.current = { playIndex, startCrossfade, toggleInstrumental, applyRate, togglePlay };
  });

  // Self-check without UI automation, see autotest.ts
  const url = Linking.useLinkingURL();
  const autotestRan = useRef<string | null>(null);
  const pendingRun = useRef<'m4a' | 'slow' | null>(null);
  useEffect(() => {
    if (!url || !url.includes('autotest=1') || !tracks.length || autotestRan.current === url) return;
    autotestRan.current = url;
    void runAutotest(engine, () => actions.current, tracks, note);
  }, [url, tracks, engine, note]);

  // Same trigger without the "Open in Moodify?" system prompt that simctl openurl
  // raises: in dev, poll a local command server (scripts/spike-cmd.mjs).
  useEffect(() => {
    // Opt-in: only agents running autotests need it (EXPO_PUBLIC_SPIKE_CMD=1 npx expo start).
    if (!__DEV__ || !tracks.length || process.env.EXPO_PUBLIC_SPIKE_CMD !== '1') return;
    log('spike-cmd polling on :8099 (start scripts/spike-cmd.mjs to run autotests)');
    let failLogged = false;
    const id = setInterval(() => {
      fetch('http://localhost:8099/spike-cmd')
        .then((r) => (r.ok ? r.text() : ''))
        .then((cmd) => {
          failLogged = false;
          const run = cmd.trim();
          if (!run || autotestRan.current === run) return;
          autotestRan.current = run;
          if (run.startsWith('m4amem')) {
            void runM4aMemoryTest(engine, `http://localhost:8098/${tracks[0].id}.m4a`, tracks[0].duration, note);
          } else if (run.startsWith('drop')) {
            void runDropTest(engine, `http://localhost:8098/${tracks[1].id}.m4a`, note);
          } else if (run.startsWith('m4a') || run.startsWith('slow')) {
            // Same tracks as .m4a files from scripts/m4a-server.mjs (prepared by the host).
            const m4a = tracks.slice(0, 3).map((t, i) => ({
              ...t,
              audioUrl: `http://localhost:8098/${t.id}.m4a`,
              instrumentalUrl: i === 0 ? `http://localhost:8098/${t.id}-instr.m4a` : undefined,
            }));
            pendingRun.current = run.startsWith('slow') ? 'slow' : 'm4a';
            setTracks(m4a);
          } else if (run.startsWith('play')) actions.current.playIndex(0);
          else void runAutotest(engine, () => actions.current, tracks, note);
        })
        .catch((e) => {
          // No command server is the normal case; log once, not every 2 s.
          if (!failLogged) log(`spike-cmd not running (${String(e)}), polling quietly`);
          failLogged = true;
        });
    }, 2000);
    return () => clearInterval(id);
  }, [tracks, engine, note]);

  // m4a / slow runs start once the swapped track list has rendered, so the
  // screen's callbacks (playIndex, crossfade…) see the new URLs.
  useEffect(() => {
    const run = pendingRun.current;
    if (!run || !tracks[0]?.audioUrl.startsWith('http://localhost:8098/')) return;
    pendingRun.current = null;
    if (run === 'slow') void runSlowNetworkTest(engine, tracks, note);
    else void runAutotest(engine, () => actions.current, tracks, note);
  }, [tracks, engine, note]);

  // Load tracks once.
  useEffect(() => {
    loadSpikeTracks()
      .then((t) => {
        setTracks(t);
        log(`loaded ${t.length} tracks from ${API_URL}`);
      })
      .catch((e) => {
        setLoadError(String(e));
        log(`track load failed: ${String(e)}`);
      });
  }, []);

  // Audio session, interruptions, route changes.
  useEffect(() => {
    AudioManager.setSystemOptions({ ios: { category: 'playback', mode: 'default', options: [] } });
    AudioManager.observeAudioInterruptions(true);
    const subs = [
      AudioManager.addSystemEventListener('interruption', (e) => {
        note(`interruption ${e.type} shouldResume=${e.shouldResume}`);
        const deck = engine.current;
        if (e.type === 'began') {
          wasPlayingBeforeInterruption.current = deck.state === 'playing';
          deck.pause();
        } else if (e.shouldResume && wasPlayingBeforeInterruption.current) {
          deck.play();
        }
      }),
      AudioManager.addSystemEventListener('routeChange', (e) => {
        note(`routeChange ${e.reason}`);
        if (e.reason === 'OldDeviceUnavailable') engine.current.pause();
      }),
    ];
    return () => subs.forEach((s) => s?.remove());
  }, [engine, note]);

  // Remote commands (lock screen / Control Center / headphones).
  useEffect(() => {
    const subs = [
      PlaybackNotificationManager.addEventListener('playbackNotificationPlay', () => {
        note('remote: play');
        engine.current.play();
        updateNowPlaying();
      }),
      PlaybackNotificationManager.addEventListener('playbackNotificationPause', () => {
        note('remote: pause');
        engine.current.pause();
        updateNowPlaying();
      }),
      PlaybackNotificationManager.addEventListener('playbackNotificationNextTrack', () => {
        note('remote: next');
        skip(1);
      }),
      PlaybackNotificationManager.addEventListener('playbackNotificationPreviousTrack', () => {
        note('remote: previous');
        skip(-1);
      }),
      PlaybackNotificationManager.addEventListener('playbackNotificationSeekTo', (e) => {
        note(`remote: seek ${e.value}`);
        engine.current.seek(e.value);
        updateNowPlaying();
      }),
    ];
    // The library enables ±15 s skip by default; iOS then shows podcast-style
    // skip buttons instead of next/previous. A music player wants next/previous.
    void PlaybackNotificationManager.enableControl('skipForward', false);
    void PlaybackNotificationManager.enableControl('skipBackward', false);
    void PlaybackNotificationManager.enableControl('nextTrack', true);
    void PlaybackNotificationManager.enableControl('previousTrack', true);
    void PlaybackNotificationManager.enableControl('seekTo', true);
    return () => subs.forEach((s) => s?.remove());
  }, [engine, note, skip, updateNowPlaying]);

  // Auto-advance on natural end (as a player would).
  const currentState = engine.current.state;
  useEffect(() => {
    if (currentState === 'ended' && !engine.crossfading) {
      note(`deck ${engine.current.name} ended → next`);
      skip(1);
    }
  }, [currentState, engine, note, skip]);

  // UI tick + spectrum + periodic diagnostics in the device log.
  useEffect(() => {
    const buf = new Uint8Array(engine.analyser.frequencyBinCount);
    let lastLog = 0;
    const id = setInterval(() => {
      engine.readSpectrum(buf);
      const step = Math.floor(buf.length / BINS);
      const bars = Array.from({ length: BINS }, (_, i) => buf[i * step] / 255);
      setSpectrum(bars);
      rerender();
      const now = Date.now();
      if (now - lastLog > 2000) {
        lastLog = now;
        const [a, b] = engine.decks;
        const sum = buf.reduce((s, v) => s + v, 0);
        log(
          `tick v2 ctx=${engine.ctx.state} A=${a.state}${a.buffering ? '(buf)' : ''} ${a.position.toFixed(1)}/${a.duration.toFixed(1)} gA=${a.gain.gain.value.toFixed(2)} ` +
            `B=${b.state}${b.buffering ? '(buf)' : ''} ${b.position.toFixed(1)}/${b.duration.toFixed(1)} gB=${b.gain.gain.value.toFixed(2)} spectrumSum=${sum} rate=${rate} eq=${eq.join(',')}`,
        );
      }
    }, 1000 / 30);
    return () => clearInterval(id);
  }, [engine, rate, eq]);

  // Keep lock-screen elapsed time honest every few seconds.
  useEffect(() => {
    const id = setInterval(() => {
      if (engine.current.state === 'playing') updateNowPlaying();
    }, 5000);
    return () => clearInterval(id);
  }, [engine, updateNowPlaying]);

  useEffect(() => () => engineRef.current?.dispose(), []);

  const deck = engine.current;
  const t = trackOf(deck);
  const dur = deck.duration || t?.duration || 0;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24, paddingHorizontal: 16, gap: 14 }}
    >
      <Text style={styles.h1}>Audio spike</Text>
      <Text style={styles.dim}>react-native-audio-api · {API_URL}</Text>
      {loadError && <Text style={styles.err}>{loadError}</Text>}

      <View style={styles.card}>
        <Text style={styles.title} numberOfLines={1} testID="now-title">
          {t ? t.title : '—'}
        </Text>
        <Text style={styles.dim} numberOfLines={1}>
          {t?.artist ?? ''} · deck {deck.name} · {deck.state}
          {deck.buffering ? ' · buffering' : ''}
          {instrumental ? ' · instrumental' : ''}
        </Text>
        <Pressable
          style={styles.progress}
          onPress={(e) => {
            if (progressWidth.current > 0) seekTo((e.nativeEvent.locationX / progressWidth.current) * dur);
          }}
          onLayout={(e) => {
            progressWidth.current = e.nativeEvent.layout.width;
          }}
          testID="progress"
        >
          <View style={[styles.progressFill, { width: `${dur ? Math.min(100, (deck.position / dur) * 100) : 0}%` }]} />
        </Pressable>
        <Text style={styles.dim} testID="position">
          {fmt(deck.position)} / {fmt(dur)}
        </Text>
        <View style={styles.row}>
          <Btn label="⏮" onPress={() => skip(-1)} testID="prev" />
          <Btn label="−15" onPress={() => seekTo(deck.position - 15)} />
          <Btn label={deck.state === 'playing' ? 'Pause' : 'Play'} onPress={togglePlay} primary testID="play" />
          <Btn label="+15" onPress={() => seekTo(deck.position + 15)} />
          <Btn label="⏭" onPress={() => skip(1)} testID="next" />
        </View>
        <View style={styles.row}>
          <Btn label="→ end −20s" onPress={() => seekTo(dur - 20)} testID="near-end" />
          <Btn label={`Crossfade ${CROSSFADE_SECONDS}s`} onPress={startCrossfade} testID="crossfade" />
          <Btn label={instrumental ? 'Vocals' : 'Instr.'} onPress={toggleInstrumental} testID="instrumental" />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Spectrum (AnalyserNode)</Text>
        <View style={styles.spectrum} testID="spectrum">
          {spectrum.map((v, i) => (
            <View key={i} style={[styles.bar, { height: Math.max(2, v * 80) }]} />
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Rate (preservesPitch=false)</Text>
        <View style={styles.row}>
          {RATES.map((r) => (
            <Btn
              key={r}
              label={`${r}×`}
              primary={r === rate}
              onPress={() => {
                applyRate(r);
              }}
              testID={`rate-${r}`}
            />
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>EQ (peaking, Q=1, ±3 dB per tap)</Text>
        <View style={styles.eqRow}>
          {EQ_FREQUENCIES.map((f, i) => (
            <View key={f} style={styles.eqBand}>
              <Btn
                label="+"
                small
                onPress={() => {
                  const v = Math.min(12, eq[i] + 3);
                  engine.setEqGain(i, v);
                  setEq((g) => g.map((x, j) => (j === i ? v : x)));
                }}
                testID={`eq-up-${f}`}
              />
              <Text style={styles.eqVal}>{eq[i] > 0 ? `+${eq[i]}` : eq[i]}</Text>
              <Btn
                label="−"
                small
                onPress={() => {
                  const v = Math.max(-12, eq[i] - 3);
                  engine.setEqGain(i, v);
                  setEq((g) => g.map((x, j) => (j === i ? v : x)));
                }}
              />
              <Text style={styles.eqFreq}>{f >= 1000 ? `${f / 1000}k` : f}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Tracks</Text>
        {tracks.map((tr, i) => (
          <Pressable key={tr.id} onPress={() => playIndex(i)} style={styles.track} testID={`track-${i}`}>
            <Text style={styles.trackTitle} numberOfLines={1}>
              {i + 1}. {tr.title}
            </Text>
            <Text style={styles.dim} numberOfLines={1}>
              {tr.artist} · {fmt(tr.duration)} {tr.instrumentalUrl ? '· instr' : ''}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Events</Text>
        {events.map((e, i) => (
          <Text key={i} style={styles.event}>
            {e}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}

function Btn(props: { label: string; onPress: () => void; primary?: boolean; small?: boolean; testID?: string }) {
  return (
    <Pressable
      onPress={props.onPress}
      testID={props.testID}
      style={({ pressed }) => [
        styles.btn,
        props.primary && styles.btnPrimary,
        props.small && styles.btnSmall,
        pressed && { opacity: 0.6 },
      ]}
    >
      <Text style={[styles.btnText, props.primary && styles.btnTextPrimary]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  h1: { color: '#fff', fontSize: 26, fontWeight: '700' },
  title: { color: '#fff', fontSize: 18, fontWeight: '600' },
  label: { color: '#a1a1aa', fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  dim: { color: '#a1a1aa', fontSize: 13 },
  err: { color: '#f87171', fontSize: 13 },
  card: { backgroundColor: '#18181b', borderRadius: 14, padding: 14, gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  progress: { height: 8, borderRadius: 4, backgroundColor: '#27272a', overflow: 'hidden' },
  progressFill: { height: 8, backgroundColor: '#8b5cf6' },
  btn: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, backgroundColor: '#27272a' },
  btnPrimary: { backgroundColor: '#8b5cf6' },
  btnSmall: { paddingVertical: 6, paddingHorizontal: 12 },
  btnText: { color: '#e4e4e7', fontSize: 15, fontWeight: '600' },
  btnTextPrimary: { color: '#fff' },
  spectrum: { height: 84, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { flex: 1, backgroundColor: '#8b5cf6', borderRadius: 2 },
  eqRow: { flexDirection: 'row', justifyContent: 'space-between' },
  eqBand: { alignItems: 'center', gap: 4 },
  eqVal: { color: '#fff', fontVariant: ['tabular-nums'] },
  eqFreq: { color: '#71717a', fontSize: 12 },
  track: { paddingVertical: 6 },
  trackTitle: { color: '#fff', fontSize: 15 },
  event: { color: '#d4d4d8', fontSize: 12, fontFamily: 'Menlo' },
});
