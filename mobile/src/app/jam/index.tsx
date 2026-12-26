import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SITE_URL } from '@moodify/shared/lib/entityDisplay';
import type { JamSession } from '@moodify/shared/player/jam';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { SheetGrabber, SheetItem, useSheetBottomInset } from '@/components/Sheet';
import { jam } from '@/player/connect';
import { useJamStore } from '@/player/useJamStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { colors, spacing, typography } from '@/theme';

/** Listening together with friends (web: components/jam/JamButton.tsx). */
export default function JamSheet() {
  const session = useJamStore((s) => s.session);
  const bottom = useSheetBottomInset();
  return (
    // The list right in the sheet: inside a flex: 1 view it has no height on Android.
    <>
      <View collapsable={false} style={styles.top}>
        <SheetGrabber />
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: spacing.xl + bottom }]}>
        {session ? <Session session={session} /> : <Start />}
      </ScrollView>
    </>
  );
}

function Start() {
  const { t } = useTranslation();
  const invites = useJamStore((s) => s.invites);
  const [busy, setBusy] = useState(false);
  const run = (work: Promise<boolean>) => {
    setBusy(true);
    void work.finally(() => setBusy(false));
  };
  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>
        {t('jam.title')}
      </Text>
      <Text style={styles.hint}>{t('jam.about')}</Text>
      {invites.map(({ code, host }) => (
        <View key={code} style={styles.row}>
          <Avatar images={host.images} size={40} />
          <Text style={[styles.text, styles.name]}>{t('jam.invited', { name: host.name })}</Text>
          <Button
            testID={`jam-join-${code}`}
            title={t('jam.join')}
            disabled={busy}
            onPress={() => run(jam.join(code))}
          />
        </View>
      ))}
      <Button
        testID="jam-start"
        variant={invites.length > 0 ? 'secondary' : undefined}
        title={t('jam.start')}
        disabled={busy}
        onPress={() => run(jam.create())}
      />
    </>
  );
}

function Session({ session }: { session: JamSession }) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.user?.id);
  const isHost = session.hostId === userId;

  const share = () => {
    const url = `${SITE_URL}jam/${session.code}`;
    void Share.share({ url, message: url }).catch(() => {});
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>
        {t('jam.members', { count: session.members.length })}
      </Text>
      {session.members.map((member) => (
        <View key={member.id} style={[styles.row, !member.online && styles.offline]}>
          <Avatar images={member.images} size={40} />
          <View style={styles.text}>
            <Text numberOfLines={1} style={styles.name}>
              {member.id === userId ? `${member.name} (${t('jam.you')})` : member.name}
            </Text>
            {member.id === session.hostId || !member.online ? (
              <Text style={styles.caption}>{t(member.online ? 'jam.host' : 'jam.offline')}</Text>
            ) : null}
          </View>
          {isHost && member.id !== userId ? (
            <Pressable
              testID={`jam-remove-${member.id}`}
              accessibilityRole="button"
              accessibilityLabel={t('jam.remove', { name: member.name })}
              hitSlop={12}
              onPress={() => jam.kick(member.id)}>
              <Icon name={icons.close} size={20} color={colors.mutedForeground} />
            </Pressable>
          ) : null}
        </View>
      ))}
      <Button testID="jam-share" variant="secondary" title={t('jam.share')} onPress={share} />
      <InviteFriends session={session} />
      {isHost ? (
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={styles.name}>{t('jam.guestsControl')}</Text>
            <Text style={styles.caption}>{t('jam.guestsControlHint')}</Text>
          </View>
          <Switch
            testID="jam-guests-control"
            accessibilityLabel={t('jam.guestsControl')}
            value={session.guestsControl}
            onValueChange={(allowed) => jam.setGuestsControl(allowed)}
            trackColor={{ true: colors.primary }}
          />
        </View>
      ) : null}
      <Text style={styles.caption}>{t('jam.sound')}</Text>
      <SheetItem
        testID="jam-leave"
        icon={icons.logout}
        label={t(isHost ? 'jam.end' : 'jam.leave')}
        destructive
        onPress={() => jam.leave()}
      />
    </>
  );
}

function InviteFriends({ session }: { session: JamSession }) {
  const { t } = useTranslation();
  const { users, usersLoading, fetchUsers } = useChatStore();
  const [invited, setInvited] = useState<string[]>([]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const invite = async (userId: string) => {
    if (await jam.invite(userId)) setInvited((ids) => [...ids, userId]);
  };

  return (
    <>
      <Text style={styles.section}>{t('jam.inviteFriends')}</Text>
      {users.length === 0 && !usersLoading ? (
        <Text style={styles.caption}>{t('jam.noFriends')}</Text>
      ) : null}
      {users
        .filter((user) => !session.members.some((m) => m.id === user._id))
        .map((user) => {
          const done = invited.includes(user._id);
          return (
            <Pressable
              key={user._id}
              testID={`jam-invite-${user._id}`}
              accessibilityRole="button"
              accessibilityLabel={`${t('jam.invite')}: ${user.fullName}`}
              disabled={done}
              onPress={() => void invite(user._id)}
              style={({ pressed }) => [styles.row, pressed && styles.offline]}>
              <Avatar images={user.images} size={40} />
              <View style={styles.text}>
                <Text numberOfLines={1} style={styles.name}>
                  {user.fullName}
                </Text>
                {done ? <Text style={styles.caption}>{t('jam.invitedShort')}</Text> : null}
              </View>
              <Icon
                name={done ? icons.check : icons.follow}
                size={20}
                color={done ? colors.primary : colors.mutedForeground}
              />
            </Pressable>
          );
        })}
    </>
  );
}

const styles = StyleSheet.create({
  top: { paddingTop: spacing.xl },
  body: { paddingHorizontal: spacing.lg, gap: spacing.md },
  title: { ...typography.heading, fontSize: 20, color: colors.foreground },
  section: { ...typography.body, fontWeight: '700', color: colors.foreground },
  hint: { ...typography.body, color: colors.mutedForeground },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  text: { flex: 1, minWidth: 0 },
  name: { ...typography.body, color: colors.foreground },
  caption: { ...typography.caption, color: colors.mutedForeground },
  offline: { opacity: 0.5 },
});
