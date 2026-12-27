import { useEffect, useMemo, useRef, useState } from 'react';
import { Clipboard, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { activeLyricIndex, parseLrc } from '@moodify/shared/lib/lyrics';
import {
  filterFriends,
  SHARE_MESSAGE_MAX,
  SHARE_SEARCH_FROM,
  shareWithFriends,
  sortByRecentShares,
} from '@moodify/shared/lib/share';
import {
  cardColors,
  defaultLineRange,
  type CardBackground,
  type CardKind,
} from '@moodify/shared/lib/shareCard';
import type { Song } from '@moodify/shared/types';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { CardPicker } from '@/components/share/CardPicker';
import { ShareActions } from '@/components/share/ShareActions';
import { ShareCard, type ShareCardProps } from '@/components/share/ShareCard';
import { useCardPicture } from '@/components/share/useCardPicture';
import { Sheet, SheetHeader } from '@/components/Sheet';
import { LoadingState, MessageState } from '@/components/States';
import { useSharedEntity } from '@/hooks/useSharedEntity';
import { FACEBOOK_APP_ID } from '@/lib/config';
import { IMAGE_SIZES, pickImageUrl } from '@/lib/images';
import { shareLink, shareUrl, type ShareType } from '@/lib/navigation';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { socket, useChatStore } from '@/stores/useChatStore';
import { useShareLinesStore } from '@/stores/useShareLinesStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';
import { canShareToStories } from '../../modules/instagram-stories';

const INSTAGRAM = 'linear-gradient(45deg, #feda75, #fa7e1e, #d62976, #962fbf, #4f5bd5)';

/** The song's card as set up by the user; null until the song is known. */
function useSongCard(
  type: ShareType,
  id: string,
  entity: Song | undefined,
  startKind: CardKind,
) {
  // The playing song is here already, with its lyrics.
  const current = usePlayerStore((s) => (s.currentSong?._id === id ? s.currentSong : null));
  const [openedAt] = useState(() => (current ? usePlayerStore.getState().currentTime : 0));
  const [chosenKind, setKind] = useState(startKind);
  const [backgrounds, setBackgrounds] = useState<Record<CardKind, CardBackground>>({
    song: 'accent',
    lyrics: 'accent',
  });
  const picked = useShareLinesStore((s) => (s.picked ? s.range : null));
  useEffect(() => () => useShareLinesStore.setState({ picked: false }), []);

  const song = type === 'song' ? (entity ?? current) : null;
  const lyrics = song?.lyrics ?? current?.lyrics;
  const lines = useMemo(() => parseLrc(lyrics ?? ''), [lyrics]);
  const range = picked ?? defaultLineRange(lines, activeLyricIndex(lines, openedAt));
  const kind = lines.length ? chosenKind : 'song';
  const accent = song?.coverAccentHex ?? current?.coverAccentHex;

  const card: ShareCardProps | null = song && {
    kind,
    background: backgrounds[kind],
    title: song.title,
    artist: artistNames(song),
    cover: pickImageUrl(song.images, IMAGE_SIZES.large),
    accent,
    lines: lines.length
      ? lines.slice(range.start, range.end + 1).map((line) => line.text)
      : undefined,
  };
  const chooseLines = () => {
    useShareLinesStore.setState({ lines, range, color: cardColors('lyrics', accent, backgrounds.lyrics).card });
    router.push('/share-lyrics');
  };
  const setBackground = (background: CardBackground) =>
    setBackgrounds((chosen) => ({ ...chosen, [kind]: background }));
  return { card, backgrounds, setKind, setBackground, chooseLines };
}

/** Android's sheet stays shifted down if it grows while the keyboard is sliding away. */
const KEYBOARD_GONE_MS = Platform.OS === 'android' ? 350 : 0;

/** The keyboard leaves no room for the card. */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = Keyboard.addListener('keyboardDidShow', () => {
      clearTimeout(timer);
      setOpen(true);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      clearTimeout(timer);
      timer = setTimeout(() => setOpen(false), KEYBOARD_GONE_MS);
    });
    return () => {
      clearTimeout(timer);
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

function SongCardActions({ card, onCopy, copied, onMore }: {
  card: ShareCardProps;
  onCopy: () => void;
  copied: boolean;
  onMore: () => void;
}) {
  const { t } = useTranslation();
  const picture = useCardPicture(card);
  const [readyCover, setReadyCover] = useState<string>();
  // A card that was saved: another one can be saved again.
  const look = JSON.stringify(card);
  const [savedLook, setSavedLook] = useState<string>();
  const saved = savedLook === look;
  const disabled = Boolean(card.cover) && readyCover !== card.cover;

  return (
    <>
      <ShareActions
        actions={[
          {
            key: 'copy',
            icon: copied ? icons.check : icons.link,
            label: t(copied ? 'share.copied' : 'share.copyLink'),
            onPress: onCopy,
          },
          ...(FACEBOOK_APP_ID && canShareToStories()
            ? [
                {
                  key: 'stories',
                  icon: icons.instagram,
                  background: INSTAGRAM,
                  label: t('share.stories'),
                  busy: picture.busy === 'stories',
                  disabled,
                  onPress: () => void picture.openStories(),
                },
              ]
            : []),
          {
            key: 'save',
            icon: saved ? icons.check : icons.save,
            label: t(saved ? 'share.saved' : 'share.save'),
            busy: picture.busy === 'save',
            disabled,
            onPress: () => {
              if (saved) return;
              void picture.save().then((done) => {
                if (done) setSavedLook(look);
              });
            },
          },
          { key: 'link', icon: icons.share, label: t('share.more'), onPress: onMore },
        ]}
      />
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        // The one the file is made of.
        style={styles.offscreen}>
        <ShareCard
          {...card}
          pictureRef={picture.pictureRef}
          cardRef={picture.cardRef}
          onCoverReady={() => setReadyCover(card.cover)}
        />
      </View>
    </>
  );
}

/**
 * Send a song, album or playlist to friends, share its link, or a song's
 * picture (web: ShareDialog).
 */
export default function ShareSheet() {
  const { t } = useTranslation();
  const { type, id, card: startCard } = useLocalSearchParams<{
    type: ShareType;
    id: string;
    card?: 'lyrics';
  }>();
  const { users, usersLoading, usersError, fetchUsers } = useChatStore();
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const { entity, title, subtitle } = useSharedEntity(type, id);
  const { card, backgrounds, setKind, setBackground, chooseLines } = useSongCard(
    type,
    id,
    entity as Song | undefined,
    startCard ?? 'song',
  );
  const keyboardOpen = useKeyboardOpen();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const friends = useMemo(() => sortByRecentShares(users, userId), [users, userId]);
  const shown = filterFriends(friends, query);

  const toggle = (friendId: string) =>
    setSelected((ids) =>
      ids.includes(friendId) ? ids.filter((i) => i !== friendId) : [...ids, friendId],
    );

  const copy = () => {
    // React Native's own, deprecated but still there: a module would need a native rebuild.
    Clipboard.setString(shareUrl(type, id));
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  const send = async () => {
    if (sending) return;
    setSending(true);
    const failed = await shareWithFriends(socket, {
      userId,
      friendIds: selected,
      type,
      id,
      message,
    });
    setSending(false);
    if (failed.length) {
      setSelected(failed);
      toast.error(t(failed.length < selected.length ? 'share.failedSome' : 'share.failed'));
      return;
    }
    toast.show(t('share.sent'));
    router.back();
  };

  return (
    <Sheet>
      {card && !keyboardOpen ? (
        <CardPicker
          card={card}
          backgrounds={backgrounds}
          onKind={setKind}
          onBackground={setBackground}
          onChooseLines={chooseLines}
        />
      ) : (
        <SheetHeader
          images={entity?.images}
          title={(title || card?.title) ?? ' '}
          subtitle={(subtitle || card?.artist) ?? ' '}
        />
      )}

      {friends.length > SHARE_SEARCH_FROM ? (
        <View collapsable={false} style={styles.search}>
          <TextInput
            testID="share-search"
            value={query}
            onChangeText={setQuery}
            placeholder={t('share.search')}
            placeholderTextColor={colors.mutedForeground}
            selectionColor={colors.primary}
            autoCorrect={false}
            clearButtonMode="while-editing"
            style={styles.input}
          />
        </View>
      ) : null}

      {/* Not flattened: a ScrollView right under the sheet's root is taken by
          react-native-screens for the sheet's own and moved to the top. */}
      <View collapsable={false} style={styles.friends}>
        {shown.length > 0 ? (
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.row}>
            {shown.map((user) => {
              const checked = selected.includes(user._id);
              return (
                <Pressable
                  key={user._id}
                  testID={`share-send-${user._id}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={user.fullName}
                  onPress={() => toggle(user._id)}
                  style={({ pressed }) => [styles.friend, pressed && styles.pressed]}>
                  <View style={[styles.ring, checked && styles.ringChecked]}>
                    <Avatar images={user.images} size={56} />
                    {checked ? (
                      <View style={styles.check}>
                        <Icon name={icons.check} size={14} color={colors.primaryForeground} />
                      </View>
                    ) : null}
                  </View>
                  <Text numberOfLines={1} style={styles.name}>
                    {user.fullName}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : friends.length > 0 ? (
          <Text style={styles.empty}>{t('share.noMatches')}</Text>
        ) : usersLoading ? (
          <LoadingState />
        ) : usersError ? (
          <MessageState message={t('errors.loadingFailed')} onRetry={() => void fetchUsers()} />
        ) : (
          <Text style={styles.empty}>{t('share.noFriends')}</Text>
        )}
      </View>

      {selected.length > 0 ? (
        <View collapsable={false} style={styles.message}>
          <TextInput
            testID="share-message"
            value={message}
            onChangeText={setMessage}
            maxLength={SHARE_MESSAGE_MAX}
            placeholder={t('share.message')}
            accessibilityLabel={t('share.message')}
            placeholderTextColor={colors.mutedForeground}
            selectionColor={colors.primary}
            style={styles.input}
          />
          <Button
            testID="share-submit"
            title={
              selected.length > 1 ? `${t('common.send')} · ${selected.length}` : t('common.send')
            }
            loading={sending}
            onPress={() => void send()}
          />
        </View>
      ) : (
        <View collapsable={false} style={styles.actions}>
          {card ? (
            <SongCardActions
              card={card}
              onCopy={copy}
              copied={copied}
              onMore={() => shareLink(type, id)}
            />
          ) : (
            <ShareActions
              actions={[
                {
                  key: 'copy',
                  icon: copied ? icons.check : icons.link,
                  label: t(copied ? 'share.copied' : 'share.copyLink'),
                  onPress: copy,
                },
                {
                  key: 'link',
                  icon: icons.share,
                  label: t('share.more'),
                  onPress: () => shareLink(type, id),
                },
              ]}
            />
          )}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // Fixed height: the sheet must not jump when the friends arrive.
  friends: { height: 108, justifyContent: 'center' },
  row: { paddingHorizontal: spacing.lg, gap: spacing.md },
  friend: { width: 72, alignItems: 'center', gap: spacing.xs },
  ring: { padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: radius.full },
  ringChecked: { borderColor: colors.primary },
  check: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  name: { ...typography.caption, color: colors.foreground },
  empty: { ...typography.caption, color: colors.mutedForeground, textAlign: 'center', paddingHorizontal: spacing.xl },
  search: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  input: {
    ...typography.body,
    minHeight: 44,
    paddingVertical: 0,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    color: colors.foreground,
  },
  message: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  actions: {
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  offscreen: { position: 'absolute', top: 0, left: -10000 },
  pressed: { opacity: 0.6 },
});
