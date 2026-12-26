import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Bluetooth,
  Check,
  Headphones,
  Laptop,
  Monitor,
  MonitorSpeaker,
  Smartphone,
  Speaker,
  Tablet,
  Volume2,
} from "lucide-react";
import {
  otherDevices,
  selectActiveDevice,
  selectRemoteDevice,
  type ConnectDevice,
} from "@moodify/shared/player/connect";
import {
  chooseAudioOutput,
  SYSTEM_OUTPUT,
  useAudioOutputStore,
} from "@/audio/audioOutput";
import { JamInDevices } from "@/components/jam/JamSection";
import { Button } from "@/components/ui/button";
import Equalizer from "@/components/ui/equalizer";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { isDesktopApp } from "@/lib/desktopApp";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { transferPlayback, useConnectStore } from "@/stores/useConnectStore";
import { usePlayerStore } from "@/stores/usePlayerStore";

const DEVICE_ICONS = { computer: Laptop, phone: Smartphone, tablet: Tablet };
const OUTPUT_ICONS = {
  bluetooth: Bluetooth,
  headphones: Headphones,
  monitor: Monitor,
  speaker: Speaker,
};

/** Mobile player button: the same devices over the player. */
export function ConnectDevicesButton({
  className,
  iconClassName,
  onOpenQueue,
}: {
  className?: string;
  iconClassName?: string;
  onOpenQueue: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const remote = useConnectStore((s) => s.remote);
  const signedIn = useAuthStore((s) => Boolean(s.user));
  if (!signedIn) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className={cn(
            "hover:text-white hover:bg-transparent!",
            remote ? "text-[#8b5cf6]" : "text-gray-400",
            className,
          )}
          title={t("connect.title")}
          aria-label={t("connect.title")}
        >
          <MonitorSpeaker className={iconClassName} />
        </Button>
      </PopoverTrigger>
      {/* The mobile player is a modal drawer: it turns pointer events off for
          everything outside it, and would follow a drag of the slider. */}
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={8}
        data-vaul-no-drag
        className="pointer-events-auto z-[80] max-h-[var(--radix-popover-content-available-height)] w-80 overflow-y-auto border-white/10 p-2"
      >
        <DeviceList
          withVolume
          onOpenQueue={() => {
            setOpen(false);
            onOpenQueue();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Which device plays, moving playback to another one, and starting a Jam. */
export function DeviceList({
  withVolume,
  onOpenQueue,
}: {
  /** Where the bar has no volume slider of its own. */
  withVolume: boolean;
  onOpenQueue: () => void;
}) {
  const { t } = useTranslation();
  const devices = useConnectStore((s) => s.devices);
  const deviceId = useConnectStore((s) => s.deviceId);
  const active = useConnectStore(selectActiveDevice);
  const remote = useConnectStore(selectRemoteDevice);
  const volume = useConnectStore((s) => s.volume);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const setMasterVolume = usePlayerStore((s) => s.setMasterVolume);

  // Nothing active: playback would start here.
  const current = active ?? devices.find((d) => d.id === deviceId) ?? null;
  const others = otherDevices(devices, current?.id, deviceId);
  const label = (device: ConnectDevice) =>
    device.id === deviceId ? t("connect.thisDevice") : device.name;
  const CurrentIcon = DEVICE_ICONS[current?.type ?? "computer"];

  return (
    <>
      {current ? (
        <div className="flex items-center gap-3 p-2">
          <div className="flex size-6 shrink-0 items-center justify-center">
            {isPlaying ? (
              <Equalizer />
            ) : (
              <CurrentIcon className="size-6 text-[#8b5cf6]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white">
              {t("connect.current")}
            </div>
            <div className="truncate text-sm text-[#8b5cf6]">
              {label(current)}
            </div>
          </div>
        </div>
      ) : (
        <p className="p-2 text-sm text-zinc-400">{t("connect.offline")}</p>
      )}
      {withVolume && remote?.supportsVolume && (
        <div className="flex items-center gap-3 px-2 py-3">
          <Volume2 className="size-5 shrink-0 text-zinc-400" />
          <Slider
            value={[volume]}
            max={100}
            step={1}
            aria-label={t("connect.volume")}
            onValueChange={([value]) => setMasterVolume(value)}
          />
        </div>
      )}
      {isDesktopApp && !remote && <AudioOutputs />}
      {current && (
        <div className="mt-1 border-t border-white/10 pt-2">
          {others.length > 0 ? (
            <>
              <h3 className="px-2 pb-1 text-sm font-semibold text-white">
                {t("connect.others")}
              </h3>
              {others.map((device) => {
                const Icon = DEVICE_ICONS[device.type];
                return (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => transferPlayback(device.id)}
                    className="flex w-full items-center gap-3 rounded-md p-2 text-left text-sm text-white hover:bg-white/10 focus-visible:bg-white/10 focus:outline-none"
                  >
                    <Icon className="size-6 shrink-0 text-zinc-400" />
                    <span className="truncate">{label(device)}</span>
                  </button>
                );
              })}
            </>
          ) : (
            <p className="p-2 text-sm text-zinc-400">{t("connect.none")}</p>
          )}
        </div>
      )}
      <JamInDevices onOpenQueue={onOpenQueue} />
    </>
  );
}

/** The desktop app: speakers and headphones of this computer. */
function AudioOutputs() {
  const { t } = useTranslation();
  const { outputs, systemOutput, activeId } = useAudioOutputStore();
  if (outputs.length === 0) return null;
  const rows = [
    {
      id: SYSTEM_OUTPUT,
      name: t("connect.systemOutput"),
      detail: systemOutput?.name,
      Icon: Laptop,
    },
    ...outputs.map(({ id, name, kind }) => ({
      id,
      name,
      detail: undefined,
      Icon: OUTPUT_ICONS[kind],
    })),
  ];
  return (
    <div className="mt-1 border-t border-white/10 pt-2">
      <h3 className="px-2 pb-1 text-sm font-semibold text-white">
        {t("connect.outputs")}
      </h3>
      {rows.map(({ id, name, detail, Icon }) => {
        const selected = id === activeId;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            onClick={() => chooseAudioOutput(id)}
            className={cn(
              "flex w-full items-center gap-3 rounded-md p-2 text-left text-sm hover:bg-white/10 focus-visible:bg-white/10 focus:outline-none",
              selected ? "text-[#8b5cf6]" : "text-white",
            )}
          >
            <Icon
              className={cn("size-6 shrink-0", !selected && "text-zinc-400")}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{name}</span>
              {detail && (
                <span className="block truncate text-xs text-zinc-400">
                  {detail}
                </span>
              )}
            </span>
            {selected && <Check className="size-4 shrink-0" />}
          </button>
        );
      })}
    </div>
  );
}

/** "Listening on …" under the desktop playback bar. */
export function RemoteDeviceBar() {
  const { t } = useTranslation();
  const remote = useConnectStore(selectRemoteDevice);
  if (!remote) return null;
  return (
    <div className="flex h-6 items-center justify-end gap-2 bg-[#8b5cf6] px-4 text-xs font-medium text-white">
      <MonitorSpeaker className="size-3.5 shrink-0" />
      <span className="truncate">
        {t("connect.listeningOn", { device: remote.name })}
      </span>
    </div>
  );
}
