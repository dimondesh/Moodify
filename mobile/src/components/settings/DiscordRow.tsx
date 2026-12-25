/** Discord status (web: pages/SettingsPage/DiscordRow). */
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  disconnectDiscord,
  fetchDiscordStatus,
  finishDiscordConnect,
  startDiscordConnect,
} from '@moodify/shared/api/discord';
import { queryKeys } from '@moodify/shared/queryKeys';
import { queryClient } from '@/lib/queryClient';
import { toast } from '@/stores/useToastStore';
import { colors, typography } from '@/theme';
import { Row } from './Rows';

const RETURN_URL = 'moodify://discord';

export function DiscordRow() {
  const { t } = useTranslation();
  const { data: status } = useQuery({ queryKey: queryKeys.discord, queryFn: fetchDiscordStatus });
  const [busy, setBusy] = useState(false);

  if (!status?.available) return null;

  const connect = async () => {
    setBusy(true);
    try {
      const url = await startDiscordConnect(true);
      const result = await WebBrowser.openAuthSessionAsync(url, RETURN_URL);
      if (result.type !== 'success') return;
      const params = new URL(result.url).searchParams;
      const code = params.get('code');
      const state = params.get('state');
      // Without a code they pressed Cancel.
      if (!code || !state) return;
      queryClient.setQueryData(queryKeys.discord, await finishDiscordConnect(code, state));
      toast.show(t('settings.discord.connected'));
    } catch {
      toast.error(t('settings.discord.connectFailed'));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await disconnectDiscord();
      await queryClient.invalidateQueries({ queryKey: queryKeys.discord });
      toast.show(t('settings.discord.disconnected'));
    } catch {
      toast.error(t('settings.discord.disconnectFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Row
      testID="settings-discord"
      label={t('settings.discord.title')}
      description={
        status.connected && status.username
          ? t('settings.discord.connectedAs', { username: status.username })
          : t('settings.discord.desc')
      }
      disabled={busy}
      onPress={() => void (status.connected ? disconnect() : connect())}
      right={
        <Text style={styles.action}>
          {t(status.connected ? 'settings.discord.disconnect' : 'settings.discord.connect')}
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  action: { ...typography.body, color: colors.primary },
});
