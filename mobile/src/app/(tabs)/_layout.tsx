import { BottomTabBar, Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { TabIcon } from '@/components/TabIcon';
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
          tabBarIcon: ({ color, size }) => (
            <TabIcon name={{ ios: 'house.fill', android: 'home' }} color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="(search)"
        options={{
          title: t('bottomNav.search'),
          tabBarButtonTestID: 'tab-search',
          tabBarIcon: ({ color, size }) => (
            <TabIcon
              name={{ ios: 'magnifyingglass', android: 'search' }}
              color={color}
              size={size}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="(library)"
        options={{
          title: t('bottomNav.library'),
          tabBarButtonTestID: 'tab-library',
          tabBarIcon: ({ color, size }) => (
            <TabIcon
              name={{ ios: 'books.vertical.fill', android: 'library_music' }}
              color={color}
              size={size}
            />
          ),
        }}
      />
    </Tabs>
  );
}
