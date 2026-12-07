import type { ReactNode } from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

/**
 * Fixed-height rows reordered by dragging their handle; the drag runs on the
 * UI thread and `onMove(from, to)` is called once, on release. Rows are laid
 * out absolutely, so the list must not be huge (the queue screen is fine).
 */
export function DraggableList<T>({
  items,
  rowHeight,
  keyOf,
  renderRow,
  onMove,
  testID,
}: {
  items: T[];
  rowHeight: number;
  keyOf: (item: T) => string;
  /** `handle` must be rendered inside the row: dragging starts from it. */
  renderRow: (item: T, index: number, handle: (child: ReactNode) => ReactNode) => ReactNode;
  onMove: (from: number, to: number) => void;
  testID?: string;
}) {
  const active = useSharedValue(-1);
  const hover = useSharedValue(-1);
  const dragY = useSharedValue(0);
  return (
    <View testID={testID} style={{ height: items.length * rowHeight }}>
      {items.map((item, index) => (
        <DragRow
          key={keyOf(item)}
          index={index}
          count={items.length}
          rowHeight={rowHeight}
          active={active}
          hover={hover}
          dragY={dragY}
          onMove={onMove}
          render={(handle) => renderRow(item, index, handle)}
        />
      ))}
    </View>
  );
}

function DragRow({
  index,
  count,
  rowHeight,
  active,
  hover,
  dragY,
  onMove,
  render,
}: {
  index: number;
  count: number;
  rowHeight: number;
  active: SharedValue<number>;
  hover: SharedValue<number>;
  dragY: SharedValue<number>;
  onMove: (from: number, to: number) => void;
  render: (handle: (child: ReactNode) => ReactNode) => ReactNode;
}) {
  const pan = usePanGesture({
    minDistance: 0,
    onActivate: () => {
      'worklet';
      active.set(index);
      hover.set(index);
      dragY.set(0);
    },
    onUpdate: (e) => {
      'worklet';
      dragY.set(e.translationY);
      const target = Math.round(index + e.translationY / rowHeight);
      hover.set(Math.min(count - 1, Math.max(0, target)));
    },
    onFinalize: () => {
      'worklet';
      if (active.get() !== index) return;
      const to = hover.get();
      active.set(-1);
      hover.set(-1);
      dragY.set(0);
      if (to >= 0 && to !== index) scheduleOnRN(onMove, index, to);
    },
  });

  const style = useAnimatedStyle(() => {
    const a = active.get();
    const h = hover.get();
    if (a === index) {
      return { transform: [{ translateY: dragY.get() }], zIndex: 10, opacity: 0.9 };
    }
    let shift = 0;
    if (a >= 0) {
      if (a < index && index <= h) shift = -rowHeight;
      else if (h <= index && index < a) shift = rowHeight;
    }
    return {
      transform: [{ translateY: a >= 0 ? withTiming(shift, { duration: 120 }) : 0 }],
      zIndex: 0,
      opacity: 1,
    };
  });

  const handle = (child: ReactNode) => (
    <GestureDetector gesture={pan}>
      <View>{child}</View>
    </GestureDetector>
  );

  return (
    <Animated.View
      style={[{ position: 'absolute', left: 0, right: 0, top: index * rowHeight, height: rowHeight }, style]}>
      {render(handle)}
    </Animated.View>
  );
}
