// src/components/MoodifyLogo.tsx

import "./MoodifyLogo.css";
import { useAudioSettingsStore } from "../lib/webAudio";
import { appIconUrl, useAppIconStore } from "@/lib/appIcon";

// Добавляем интерфейс для пропсов компонента
interface MoodifyLogoProps {
  isWhite?: boolean; // Необязательный пропс, по умолчанию будет false
}

const MoodifyLogo = ({ isWhite = false }: MoodifyLogoProps) => {
  const { isReduceMotionEnabled } = useAudioSettingsStore();
  const icon = useAppIconStore((s) => s.icon);
  // The default icon keeps the see-through mark, and so does the white logo:
  // whitening a filled icon would leave a white disc.
  const src =
    isWhite || icon === "default" ? "/Moodify-transparent.svg" : appIconUrl(icon);

  return (
    <div className="logo-container">
      <img
        src={src}
        alt="Moodify Music"
        className={`moodify-logo ${
          isReduceMotionEnabled ? "no-animation" : "animated"
        }`}
        style={isWhite ? { filter: "brightness(0) invert(1)" } : undefined}
      />
    </div>
  );
};

export default MoodifyLogo;
