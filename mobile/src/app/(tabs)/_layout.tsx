import { BottomTabBar, Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { Icon, icons } from '@/components/Icon';
import { MiniPlayer } from '@/components/player/MiniPlayer';
import { colors } from '@/theme';

/** JS tabs (not native) so the mini player can sit above the tab bar. */
export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      tabBar={(props) => (
        <>
          <MiniPlayer />
          <BottomTabBar {...props} />
        </>
      )}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.foreground,
        tabBarInactiveTintColor: colors.mutedForeground,
        tabBarStyle: { backgroundColor: colors.background, borderTopColor: colors.border },
        sceneStyle: { backgroundColor: colors.background },
      }}>
      <Tabs.Screen
        name="(home)"
        options={{
          title: t('bottomNav.home'),
          tabBarButtonTestID: 'tab-home',
          tabBarIcon: ({ color }) => <Icon name={icons.home} color={color} size={22} />,
        }}
      />
      <Tabs.Screen
        name="(search)"
        options={{
          title: t('bottomNav.search'),
          tabBarButtonTestID: 'tab-search',
          tabBarIcon: ({ color }) => <Icon name={icons.search} color={color} size={22} />,
        }}
      />
      <Tabs.Screen
        name="(library)"
        options={{
          title: t('bottomNav.library'),
          tabBarButtonTestID: 'tab-library',
          tabBarIcon: ({ color }) => <Icon name={icons.library} color={color} size={22} />,
        }}
      />
    </Tabs>
  );
}
