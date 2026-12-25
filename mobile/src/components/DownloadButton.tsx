import { Alert, Pressable, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ItemType } from '@/offline/db';
import {
  cancelDownload,
  downloadItem,
  removeDownload,
  useOfflineStore,
} from '@/offline/useOfflineStore';
import { toast } from '@/stores/useToastStore';
import { colors } from '@/theme';
import { Icon, icons } from './Icon';
import { ProgressRing } from './ProgressRing';

/**
 * Download / progress (tap cancels) / downloaded (tap removes), as on the web.
 * Removing asks first: a stray tap would cost the whole download.
 */
export function DownloadButton({
  itemId,
  itemType,
  title,
}: {
  itemId: string;
  itemType: ItemType;
  title: string;
}) {
  const { t } = useTranslation();
  const downloaded = useOfflineStore((s) => s.downloadedItemIds.has(itemId));
  const job = useOfflineStore((s) => s.jobs[itemId]);
  const itemTitle = { itemTitle: title };

  const label = t(
    job ? 'tooltips.cancelDownload' : downloaded ? 'tooltips.removeFromDownloads' : 'tooltips.download',
    itemTitle,
  );

  const press = () => {
    if (job) {
      cancelDownload(itemId);
      toast.show(t('toasts.downloadCancelled', itemTitle));
    } else if (downloaded) {
      Alert.alert(t('tooltips.removeFromDownloads', itemTitle), undefined, [
        { text: t('mobile.cancel'), style: 'cancel' },
        {
          text: t('mobile.remove'),
          style: 'destructive',
          onPress: () => {
            removeDownload(itemId);
            toast.show(t('toasts.itemRemovedFromDownloads', itemTitle));
          },
        },
      ]);
    } else {
      downloadItem(itemId, itemType, title);
    }
  };

  return (
    <Pressable
      testID="collection-download"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: downloaded, busy: Boolean(job) }}
      hitSlop={6}
      onPress={press}
      style={({ pressed }) => [styles.button, pressed && styles.dimmed]}>
      {job ? (
        <ProgressRing progress={job.progress} active={job.active} stop />
      ) : (
        <Icon
          name={downloaded ? icons.downloaded : icons.download}
          size={32}
          color={downloaded ? '#805AD5' : colors.foreground}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.5 },
});
