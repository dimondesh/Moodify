import { useRef, useState, type ComponentRef } from 'react';
import { PixelRatio, Platform, type View } from 'react-native';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { useTranslation } from 'react-i18next';
import { captureRef } from 'react-native-view-shot';
import { cardColors } from '@moodify/shared/lib/shareCard';
import { FACEBOOK_APP_ID } from '@/lib/config';
import { toast } from '@/stores/useToastStore';
import { shareToStories } from '../../../modules/instagram-stories';
import { CARD_RATIO, type ShareCardProps } from './ShareCard';

/** 1080 pixels. The size is asked for in points on iOS, in pixels on Android. */
const PICTURE_WIDTH = Platform.OS === 'ios' ? 1080 / PixelRatio.get() : 1080;

/** Makes a file of the full-size card: for the photos, or for an Instagram story. */
export function useCardPicture(card: ShareCardProps) {
  const { t } = useTranslation();
  const pictureRef = useRef<ComponentRef<typeof View>>(null);
  const cardRef = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState<'save' | 'stories' | null>(null);

  /** true: it's in the photos. */
  const save = async () => {
    if (busy) return false;
    setBusy('save');
    try {
      const { granted } = await requestPermissionsAsync(true);
      if (!granted) {
        toast.error(t('share.saveDenied'));
        return false;
      }
      const file = await captureRef(pictureRef, {
        fileName: 'Moodify-',
        width: PICTURE_WIDTH,
        height: PICTURE_WIDTH * CARD_RATIO,
      });
      await Asset.create(toUri(file));
      return true;
    } catch (e) {
      console.warn('[share] not saved', e);
      toast.error(t('share.saveFailed'));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const openStories = async () => {
    if (busy) return;
    setBusy('stories');
    try {
      const file = await captureRef(cardRef);
      await shareToStories(
        toUri(file),
        cardColors(card.kind, card.accent, card.background),
        FACEBOOK_APP_ID,
      );
    } catch (e) {
      console.warn('[share] no story', e);
      toast.error(t('share.storiesFailed'));
    } finally {
      setBusy(null);
    }
  };

  return { pictureRef, cardRef, busy, save, openStories };
}

/** iOS gives a bare path. */
const toUri = (file: string) => (file.startsWith('/') ? `file://${file}` : file);
