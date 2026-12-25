import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { startDesktopPlayer } from "@/audio/desktopPlayer";
import { useIsSongLiked } from "@/hooks/useLikedSongs";
import { desktop } from "@/lib/desktopApp";
import { getArtistNames } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { usePlayerStore } from "@/stores/usePlayerStore";
import { usePlaylistStore } from "@/stores/usePlaylistStore";

/** The desktop app's player: its audio engine and the state for the menus. */
const DesktopPlayer = () => {
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const song = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const canLike = useAuthStore((s) => Boolean(s.user));
  const liked = useIsSongLiked(song?._id);

  useEffect(startDesktopPlayer, []);

  useEffect(() => {
    desktop?.publish({
      song: song && {
        id: song._id,
        title: song.title,
        artists: getArtistNames(song.artist),
      },
      isPlaying,
      liked: Boolean(liked),
      canLike,
      language: i18n.language,
    });
  }, [song, isPlaying, liked, canLike, i18n.language]);

  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  useEffect(
    () =>
      desktop?.onCommand((command) => {
        const player = usePlayerStore.getState();
        switch (command.type) {
          case "toggle":
            if (player.currentSong) player.togglePlay();
            return;
          case "next":
            void player.playNext();
            return;
          case "previous":
            void player.playPrevious();
            return;
          case "like":
            if (player.currentSong && useAuthStore.getState().user) {
              void usePlaylistStore.getState().toggleSongLike(player.currentSong._id);
            }
            return;
          case "navigate":
            navigateRef.current(command.path);
        }
      }),
    [],
  );

  return null;
};

export default DesktopPlayer;
