import { View } from 'react-native';
import { router } from 'expo-router';
import { SheetHeader, SheetItem, sheetStyles } from '@/components/Sheet';
import { useMenuSheetStore } from '@/stores/useMenuSheetStore';

/** A collection's actions sheet. */
export default function MenuSheet() {
  const { images, title, subtitle, items } = useMenuSheetStore();
  return (
    <View style={sheetStyles.sheet}>
      <SheetHeader images={images} title={title} subtitle={subtitle} />
      <View style={sheetStyles.body}>
        {items.map((item) => (
          <SheetItem
            key={item.label}
            icon={item.icon}
            label={item.label}
            destructive={item.destructive}
            onPress={() => {
              router.back();
              item.run();
            }}
          />
        ))}
      </View>
    </View>
  );
}
