import { BottomTabBar, Tabs, type BottomTabBarButtonProps } from 'expo-router/js-tabs';
import { NativeTabs } from 'expo-router/native-tabs';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable } from 'react-native';
import { LIQUID_GLASS } from '@/components/Glass';
import { Icon, icons } from '@/components/Icon';
import { AccessoryPlayer, MiniPlayer } from '@/components/player/MiniPlayer';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors } from '@/theme';

/** The app's own icons (lucide, as in ./Icon) as images for the native tab bar. */
const tabIcons = {
  home: require('../../../assets/images/tabs/home.png'),
  library: require('../../../assets/images/tabs/library.png'),
  search: require('../../../assets/images/tabs/search.png'),
};

export default function TabsLayout() {
  return LIQUID_GLASS ? <GlassTabs /> : <FlatTabs />;
}

/**
 * The system's floating glass tab bar: it shrinks while scrolling down, and the
 * mini player sits above it, then moves into its row. Search is its own button.
 */
function GlassTabs() {
  const { t } = useTranslation();
  const hasSong = usePlayerStore((s) => !!s.currentSong);
  return (
    <NativeTabs tintColor={colors.primary} minimizeBehavior="onScrollDown">
      {hasSong ? (
        <NativeTabs.BottomAccessory>
          <AccessoryPlayer />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name="(home)" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon src={tabIcons.home} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t('bottomNav.home')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(library)" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon src={tabIcons.library} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t('bottomNav.library')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(search)" role="search" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon src={tabIcons.search} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t('bottomNav.search')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

/** Android's default button spreads a grey ripple for almost a second on every tap. */
function PlainTabButton(props: BottomTabBarButtonProps) {
  return (
    <Pressable
      role={props.role}
      aria-label={props['aria-label']}
      aria-selected={props['aria-selected']}
      testID={props.testID}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      style={props.style}>
      {props.children}
    </Pressable>
  );
}

/** JS tabs (not native) so the mini player can sit above the tab bar. */
function FlatTabs() {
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
        tabBarButton: Platform.OS === 'android' ? (props) => <PlainTabButton {...props} /> : undefined,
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
