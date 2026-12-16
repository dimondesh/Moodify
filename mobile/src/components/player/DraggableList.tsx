import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  measure,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const SETTLE = { duration: 180, easing: Easing.out(Easing.cubic) };

/** Distance from the viewport's edge where a held row starts scrolling, and the top speed. */
const EDGE = 90;
const EDGE_SPEED = 700; // px per second

type Slots = Record<string, number>;

/** Rows are mounted in blocks around the viewport, so scrolling re-renders rarely. */
const BLOCK = 8;

const slotsOf = (keys: string[]): Slots => Object.fromEntries(keys.map((key, i) => [key, i]));

/**
 * Scrolls the surrounding `Animated.ScrollView` while a row is held near its
 * top or bottom. Give it `scrollRef` and `onContentSizeChange`, and pass the
 * result to every `DraggableList` inside.
 */
export function useDragAutoscroll() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const offset = useScrollOffset(scrollRef);
  const contentHeight = useSharedValue(0);
  /**
   * Where the dragging finger is, in `measure`'s coordinates (in a modal those
   * differ from the gesture's `absoluteY`), and how far it has travelled; null when idle.
   */
  const finger = useSharedValue<{ y: number; travel: number } | null>(null);

  useFrameCallback(({ timeSincePreviousFrame }) => {
    const touch = finger.get();
    if (!touch) return;
    const view = measure(scrollRef);
    if (!view) return;
    const above = view.pageY + EDGE - touch.y;
    const below = touch.y - (view.pageY + view.height - EDGE);
    // Only towards where the finger is heading: grabbing a row at an edge doesn't scroll.
    let depth = 0;
    if (above > 0 && touch.travel < 0) depth = -Math.min(1, above / EDGE);
    else if (below > 0 && touch.travel > 0) depth = Math.min(1, below / EDGE);
    if (depth === 0) return;
    const max = Math.max(0, contentHeight.get() - view.height);
    const step = (depth * EDGE_SPEED * (timeSincePreviousFrame ?? 16)) / 1000;
    const next = Math.min(max, Math.max(0, offset.get() + step));
    if (next !== offset.get()) scrollTo(scrollRef, 0, next, false);
  });

  const onContentSizeChange = (_width: number, height: number) => contentHeight.set(height);

  return { scrollRef, onContentSizeChange, offset, finger };
}

type Autoscroll = Pick<ReturnType<typeof useDragAutoscroll>, 'offset' | 'finger'>;

/**
 * Fixed-height rows reordered by dragging their handle; the drag runs on the
 * UI thread and `onMove(from, to)` is called once, on release. Rows are laid
 * out absolutely, and only those near the viewport are mounted: a whole
 * playlist at once takes over a second to open.
 *
 * Row positions live in `slots` on the UI thread, not in React layout: the drop
 * applies the new order there at once, so the old one never flashes while
 * `onMove` makes its way through JS.
 */
export function DraggableList<T>({
  items,
  rowHeight,
  keyOf,
  renderRow,
  onMove,
  autoscroll,
  testID,
}: {
  items: T[];
  rowHeight: number;
  keyOf: (item: T) => string;
  /** `handle` must be rendered inside the row: dragging starts from it. */
  renderRow: (item: T, index: number, handle: (child: ReactNode) => ReactNode) => ReactNode;
  onMove: (from: number, to: number) => void;
  autoscroll: Autoscroll;
  testID?: string;
}) {
  const { finger, offset } = autoscroll;
  const keys = items.map(keyOf);
  const order = keys.join('\n');
  const slots = useSharedValue(slotsOf(keys));
  const active = useSharedValue<string | null>(null);
  const hover = useSharedValue(-1);
  const [drops, setDrops] = useState(0);
  const listRef = useAnimatedRef<Animated.View>();
  const { height: windowHeight } = useWindowDimensions();
  /** Where the list starts inside the scroll content; unknown until laid out. */
  const top = useSharedValue<number | null>(null);
  const [first, setFirst] = useState(0);
  // Stays mounted while the autoscroll carries its own place out of range.
  const [held, setHeld] = useState<string | null>(null);
  const shown = Math.ceil(windowHeight / rowHeight) + 2 * BLOCK;

  useAnimatedReaction(
    () => {
      const start = top.get();
      if (start === null) return 0;
      const block = Math.floor((offset.get() - start) / rowHeight / BLOCK);
      return Math.max(0, (block - 1) * BLOCK);
    },
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setFirst, next);
    },
  );
  useAnimatedReaction(
    () => active.get(),
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setHeld, next);
    },
  );

  // `drops` re-syncs even when `onMove` left the order as it was, so a refused move slides back.
  useLayoutEffect(() => {
    const next = slotsOf(order.split('\n'));
    slots.set(next);
    const dragged = active.get();
    if (dragged !== null && !(dragged in next)) {
      active.set(null);
      finger.set(null);
    }
  }, [order, drops, slots, active, finger]);

  const drop = (from: number, to: number) => {
    onMove(from, to);
    setDrops((n) => n + 1);
  };

  return (
    <Animated.View
      ref={listRef}
      collapsable={false}
      testID={testID}
      onLayout={(e) => top.set(e.nativeEvent.layout.y)}
      style={{ height: items.length * rowHeight }}>
      {items.map((item, index) =>
        (index >= first && index < first + shown) || keys[index] === held ? (
        <DragRow
          key={keys[index]}
          id={keys[index]}
          index={index}
          count={items.length}
          rowHeight={rowHeight}
          slots={slots}
          active={active}
          hover={hover}
          onDrop={drop}
          autoscroll={autoscroll}
          listRef={listRef}
          render={(handle) => renderRow(item, index, handle)}
        />
        ) : null,
      )}
    </Animated.View>
  );
}

function DragRow({
  id,
  index,
  count,
  rowHeight,
  slots,
  active,
  hover,
  onDrop,
  autoscroll,
  listRef,
  render,
}: {
  id: string;
  index: number;
  count: number;
  rowHeight: number;
  slots: SharedValue<Slots>;
  active: SharedValue<string | null>;
  hover: SharedValue<number>;
  onDrop: (from: number, to: number) => void;
  autoscroll: Autoscroll;
  listRef: AnimatedRef<Animated.View>;
  render: (handle: (child: ReactNode) => ReactNode) => ReactNode;
}) {
  const y = useSharedValue(index * rowHeight);
  const startY = useSharedValue(0);
  const lifted = useSharedValue(0);
  const startScroll = useSharedValue(0);
  const startFingerY = useSharedValue(0);
  const { offset, finger } = autoscroll;

  // The row stays under the finger while the list scrolls beneath it.
  useAnimatedReaction(
    () => {
      const touch = finger.get();
      if (active.get() !== id || !touch) return null;
      return startY.get() + touch.travel + offset.get() - startScroll.get();
    },
    (next) => {
      if (next === null) return;
      y.set(next);
      hover.set(Math.min(count - 1, Math.max(0, Math.round(next / rowHeight))));
    },
  );

  // Where the row should rest; null while the finger owns it.
  useAnimatedReaction(
    () => {
      const dragged = active.get();
      if (dragged === id) return null;
      const all = slots.get();
      const slot = all[id] ?? index;
      if (dragged === null) return slot * rowHeight;
      const from = all[dragged];
      const to = hover.get();
      if (from < slot && slot <= to) return (slot - 1) * rowHeight;
      if (to <= slot && slot < from) return (slot + 1) * rowHeight;
      return slot * rowHeight;
    },
    (target) => {
      if (target !== null) y.set(withTiming(target, SETTLE));
    },
  );

  const pan = usePanGesture({
    minDistance: 0,
    onActivate: () => {
      'worklet';
      if (active.get() !== null) return;
      startY.set(y.get());
      // Also stops a settle still in flight.
      y.set(y.get());
      lifted.set(1);
      hover.set(slots.get()[id] ?? index);
      startScroll.set(offset.get());
      active.set(id);
      // The finger is on the handle, so about the middle of the row.
      const list = measure(listRef);
      if (!list) return;
      startFingerY.set(list.pageY + startY.get() + rowHeight / 2);
      finger.set({ y: startFingerY.get(), travel: 0 });
    },
    onUpdate: (e) => {
      'worklet';
      if (active.get() !== id) return;
      finger.set({ y: startFingerY.get() + e.translationY, travel: e.translationY });
    },
    onFinalize: () => {
      'worklet';
      if (active.get() !== id) return;
      finger.set(null);
      const all = slots.get();
      const from = all[id];
      const to = hover.get();
      if (to !== from) {
        const next: Slots = {};
        for (const key in all) {
          let slot = all[key];
          if (key === id) slot = to;
          else if (from < slot && slot <= to) slot -= 1;
          else if (to <= slot && slot < from) slot += 1;
          next[key] = slot;
        }
        slots.set(next);
        scheduleOnRN(onDrop, from, to);
      }
      lifted.set(withTiming(0, SETTLE));
      hover.set(-1);
      active.set(null);
    },
  });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: y.get() }],
    zIndex: lifted.get() > 0 ? 10 : 0,
    // Rows are see-through: the held one gets a surface over the ones it crosses.
    backgroundColor: lifted.get() > 0 ? 'rgba(58,58,58,0.95)' : 'transparent',
    borderRadius: 14,
  }));

  const handle = (child: ReactNode) => (
    <GestureDetector gesture={pan}>
      <View>{child}</View>
    </GestureDetector>
  );

  return (
    <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, height: rowHeight }, style]}>
      {render(handle)}
    </Animated.View>
  );
}
