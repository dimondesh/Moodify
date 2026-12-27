import type { ComponentRef, Ref } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import {
  CARD_TEXT_ROWS,
  cardColors,
  type CardBackground,
} from '@moodify/shared/lib/shareCard';
import { Icon, icons } from '@/components/Icon';

export type CardKind = 'song' | 'lyrics';

/** Always drawn at this width: the preview scales it down, the file has more pixels. */
export const CARD_WIDTH = 360;
/** Height of the picture to its width. */
export const CARD_RATIO = 5 / 4;

export interface ShareCardProps {
  kind: CardKind;
  title: string;
  artist: string;
  cover?: string;
  accent?: string | null;
  background: CardBackground;
  /** Lyrics only: one string per line. */
  lines?: string[];
}

/**
 * The picture to share: a card on a background.
 * React Native's own Image: Android can't draw expo-image's bitmaps into a file.
 */
export function ShareCard({
  kind,
  title,
  artist,
  cover,
  accent,
  background,
  lines = [],
  pictureRef,
  cardRef,
  onCoverReady,
}: ShareCardProps & {
  /** The whole picture. */
  pictureRef?: Ref<ComponentRef<typeof View>>;
  /** The card without the background: the sticker for Instagram. */
  cardRef?: Ref<ComponentRef<typeof View>>;
  onCoverReady?: () => void;
}) {
  const colors = cardColors(kind, accent, background);

  const coverBox = (size: number, radius: number) => (
    <View
      style={[
        styles.cover,
        { width: size, height: size, borderRadius: radius },
      ]}>
      {cover ? (
        <Image
          source={{ uri: cover }}
          style={StyleSheet.absoluteFill}
          fadeDuration={0}
          onLoadEnd={onCoverReady}
        />
      ) : (
        <Icon name={icons.note} color={colors.mutedText} size={size * 0.4} />
      )}
    </View>
  );

  const logo = (
    <View style={[styles.row, { gap: 6 }]}>
      <Image
        source={require('../../../assets/images/splash-icon.png')}
        fadeDuration={0}
        tintColor={colors.text}
        style={{ width: 22, height: 22 }}
      />
      <Text
        allowFontScaling={false}
        style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>
        Moodify
      </Text>
    </View>
  );

  return (
    <View
      ref={pictureRef}
      collapsable={false}
      style={[
        styles.picture,
        {
          experimental_backgroundImage: `linear-gradient(to bottom, ${colors.top}, ${colors.bottom})`,
        },
      ]}>
      {kind === 'song' ? (
        <View
          ref={cardRef}
          collapsable={false}
          style={{
            width: 276,
            padding: 16,
            borderRadius: 12,
            backgroundColor: colors.card,
          }}>
          {coverBox(244, 6)}
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={{
              marginTop: 16,
              fontSize: 22,
              lineHeight: 28,
              fontWeight: '700',
              color: colors.text,
            }}>
            {title}
          </Text>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={{
              marginBottom: 16,
              fontSize: 17,
              lineHeight: 22,
              color: colors.mutedText,
            }}>
            {artist}
          </Text>
          {logo}
        </View>
      ) : (
        <View
          ref={cardRef}
          collapsable={false}
          style={{
            width: 304,
            padding: 22,
            borderRadius: 18,
            backgroundColor: colors.card,
          }}>
          <View style={[styles.row, { gap: 12 }]}>
            {coverBox(40, 5)}
            <View style={styles.names}>
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>
                {title}
              </Text>
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                style={{ fontSize: 14, color: colors.mutedText }}>
                {artist}
              </Text>
            </View>
          </View>
          <Text
            allowFontScaling={false}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            numberOfLines={CARD_TEXT_ROWS}
            style={{
              marginVertical: 20,
              fontSize: 22,
              lineHeight: 28,
              fontWeight: '800',
              color: colors.text,
            }}>
            {lines.join('\n')}
          </Text>
          {logo}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  picture: {
    width: CARD_WIDTH,
    height: CARD_WIDTH * CARD_RATIO,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cover: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(127,127,127,0.3)',
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  names: { flex: 1, minWidth: 0 },
});
