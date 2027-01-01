// Shared by the checked-in source and the iOS release publisher.
export const altStorePresentation = {
  subtitle: "Your personal music universe",
  localizedDescription: "Listen to music your way with Moodify. Discover personalized mixes, explore artists and albums, and keep your favorite tracks close.\n\n• Find your next favorite with a personalized home feed.\n• Create playlists and build your music library.\n• Play with speed, reverb and AutoMix controls.\n• Listen together with Jam sessions.",
  tintColor: "#8B5CF6",
  screenshots: ["home", "afrobeats", "electronic", "player"].map((name) => ({
    imageURL: `https://moodify-music.com/altstore/${name}.png`,
    width: 1206,
    height: 2622,
  })),
};
