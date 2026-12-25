import { useTranslation } from "react-i18next";
import { CROSSFADE_MAX_SEC } from "@moodify/shared/player/transitions";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useAudioSettingsStore } from "@/lib/webAudio";
import { SettingsRow } from "./SettingsRow";

/** Desktop app only (its audio engine): AutoMix and crossfade. */
export function TransitionRows() {
  const { t } = useTranslation();
  const automix = useAudioSettingsStore((s) => s.automixEnabled);
  const setAutomix = useAudioSettingsStore((s) => s.setAutomixEnabled);
  const seconds = useAudioSettingsStore((s) => s.crossfadeSeconds);
  const setSeconds = useAudioSettingsStore((s) => s.setCrossfadeSeconds);

  return (
    <>
      <SettingsRow
        label={t("mobile.automix")}
        description={t("mobile.automixDesc")}
      >
        <Switch
          id="automix-toggle"
          checked={automix}
          onCheckedChange={setAutomix}
          className="data-[state=checked]:bg-violet-600"
        />
      </SettingsRow>
      <SettingsRow
        label={t("mobile.crossfade")}
        description={t("mobile.crossfadeDesc")}
      >
        <div className="flex items-center gap-3 w-48">
          <Slider
            aria-label={t("mobile.crossfade")}
            min={0}
            max={CROSSFADE_MAX_SEC}
            step={1}
            value={[seconds]}
            onValueChange={([value]) => setSeconds(value)}
          />
          <span className="w-12 text-right text-sm text-zinc-400 tabular-nums">
            {seconds > 0
              ? t("mobile.crossfadeSeconds", { count: seconds })
              : t("mobile.crossfadeOff")}
          </span>
        </div>
      </SettingsRow>
    </>
  );
}
