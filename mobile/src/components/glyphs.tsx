import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { GlyphProps } from './Icon';

/** The web's own icons (frontend/src/components/ui), same paths. */
const REPEAT =
  'M5 4C3.343 4 2 5.343 2 7v10c0 1.657 1.343 3 3 3h3c.552 0 1-.448 1-1s-.448-1-1-1H5c-.552 0-1-.448-1-1V7c0-.552.448-1 1-1h14c.552 0 1 .448 1 1v10c0 .552-.448 1-1 1h-4.997l1.279-1.284c.391-.393.391-1.029 0-1.422-.391-.392-1.025-.392-1.417 0l-2.271 2.28-.014.013c-.776.785-.774 2.053.006 2.836l2.274 2.283c.391.392 1.025.392 1.416 0 .391-.393.391-1.029 0-1.421L13.996 20H19c1.657 0 3-1.343 3-3V7c0-1.657-1.343-3-3-3H5Z';
const ONE =
  'M11.609 15.709v-5.668c-.138.102-.294.2-.468.294-.174.095-.354.184-.54.267-.185.084-.372.155-.561.213l-.425-1.09c.429-.175.859-.393 1.291-.654.433-.262.809-.567 1.128-.916h1.003v7.554Z';

export function Repeat({ size, color }: GlyphProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={REPEAT} fill={color} />
    </Svg>
  );
}

export function RepeatOne({ size, color }: GlyphProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={REPEAT} fill={color} />
      <Path d={ONE} fill={color} />
    </Svg>
  );
}

export function SmartShuffle({ size, color }: GlyphProps) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Path d="m18 2 4 4-4 4" />
      <Path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22" />
      <Path d="m18 14 4 4-4 4" />
      <Path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" />
      <Path
        d="M5.815 1.335c.077-.407.565-.579.88-.31.093.08.156.189.179.31l.565 2.991c.083.436.423.776.858.858l2.991.566c.408.076.58.564.31.879-.079.093-.189.156-.31.179l-2.991.565c-.435.083-.775.423-.858.858l-.565 2.992c-.076.407-.565.579-.879.31-.093-.08-.157-.189-.18-.31L5.25 8.231c-.082-.435-.423-.775-.858-.858l-2.991-.565c-.407-.076-.579-.565-.31-.879.08-.094.189-.157.31-.179l2.991-.566c.435-.082.776-.422.858-.858Z"
        fill={color}
        stroke="none"
      />
    </Svg>
  );
}

/** Filled circle with a dark mark: "in library" and "downloaded". */
function FilledCircle({ size, color, mark }: GlyphProps & { mark: string }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Circle cx={12} cy={12} r={10} fill={color} stroke={color} />
      <Path d={mark} stroke="#000" />
    </Svg>
  );
}

export function CheckedGlyph(props: GlyphProps) {
  return <FilledCircle {...props} mark="m8 12 3 3 6-6" />;
}

export function DownloadedGlyph(props: GlyphProps) {
  return <FilledCircle {...props} mark="m16 12-4 4-4-4m4-4v7" />;
}

export function DownloadGlyph({ size, color }: GlyphProps) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Circle cx={12} cy={12} r={10} />
      <Path d="M16 12l-4 4-4-4M12 8v7" />
    </Svg>
  );
}

/** Not in lucide: it has no brands. */
export function InstagramGlyph({ size, color }: GlyphProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2}>
      <Rect x={2} y={2} width={20} height={20} rx={5.5} />
      <Circle cx={12} cy={12} r={4.5} />
      <Circle cx={17.5} cy={6.5} r={1.25} fill={color} stroke="none" />
    </Svg>
  );
}
