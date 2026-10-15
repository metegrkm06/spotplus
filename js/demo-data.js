// Spotifast Web - Demo Data
// Faithfully matches Spotifast's upstream src/demo.rs

function generateImages(seed) {
  return [
    { url: `https://picsum.photos/seed/spotifast${seed}/640/640`, width: 640, height: 640 },
    { url: `https://picsum.photos/seed/spotifast${seed}/300/300`, width: 300, height: 300 },
    { url: `https://picsum.photos/seed/spotifast${seed}/64/64`, width: 64, height: 64 }
  ];
}

export const DEMO_ARTISTS = [
  { id: 'art0', name: 'Bonobo', genres: ['electronic', 'downtempo', 'ambient'], followers: 1840000, seed: 100 },
  { id: 'art1', name: 'Khruangbin', genres: ['psychedelic rock', 'funk', 'surf rock'], followers: 2350000, seed: 101 },
  { id: 'art2', name: 'Nils Frahm', genres: ['neo-classical', 'ambient', 'minimalism'], followers: 980000, seed: 102 },
  { id: 'art3', name: 'Little Simz', genres: ['hip hop', 'uk rap', 'conscious hip hop'], followers: 1650000, seed: 103 },
  { id: 'art4', name: 'Floating Points', genres: ['electronic', 'idm', 'jazz fusion'], followers: 890000, seed: 104 },
  { id: 'art5', name: 'Jon Hopkins', genres: ['electronic', 'techno', 'ambient techno'], followers: 1120000, seed: 105 },
  { id: 'art6', name: 'Sault', genres: ['neo soul', 'r&b', 'funk'], followers: 1450000, seed: 106 },
  { id: 'art7', name: 'Four Tet', genres: ['folktronica', 'electronic', 'future garage'], followers: 2100000, seed: 107 },
].map(a => ({
  ...a,
  uri: `spotify:artist:${a.id}`,
  images: generateImages(a.seed),
  popularity: 75
}));

export const DEMO_ALBUMS = [
  { id: 'alb0', name: 'Fragments', artistIndex: 0, year: '2022', seed: 200, label: 'Ninja Tune' },
  { id: 'alb1', name: 'Mordechai', artistIndex: 1, year: '2020', seed: 201, label: 'Dead Oceans' },
  { id: 'alb2', name: 'All Melody', artistIndex: 2, year: '2018', seed: 202, label: 'Erased Tapes' },
  { id: 'alb3', name: 'Sometimes I Might Be Introvert', artistIndex: 3, year: '2021', seed: 203, label: 'Age 101' },
  { id: 'alb4', name: 'Promises', artistIndex: 4, year: '2021', seed: 204, label: 'Luaka Bop' },
  { id: 'alb5', name: 'Immunity', artistIndex: 5, year: '2013', seed: 205, label: 'Domino' },
  { id: 'alb6', name: 'Untitled (Black Is)', artistIndex: 6, year: '2020', seed: 206, label: 'Forever Living Originals' },
  { id: 'alb7', name: 'There Is Love in You', artistIndex: 7, year: '2010', seed: 207, label: 'Text Records' },
].map(a => ({
  ...a,
  uri: `spotify:album:${a.id}`,
  images: generateImages(a.seed),
  artists: [{ id: DEMO_ARTISTS[a.artistIndex].id, name: DEMO_ARTISTS[a.artistIndex].name, uri: DEMO_ARTISTS[a.artistIndex].uri }],
  release_date: `${a.year}-03-15`,
  album_type: 'album',
  total_tracks: 12
}));

const TRACK_NAMES = [
  "Rosewood", "Otomo", "Shadows", "Tides", "Elysian", "Closer",
  "Counterpart", "Sapien", "From You", "Day by Day", "Age of Phase", "Polyghost",
  "Time Moves Slow", "August 10", "So Rare", "Fugue", "Encores", "Sunlight",
  "My Friend the Forest", "Kaleidoscope"
];

// Audio preview mapping: cyclic among our 5 synthesized demo files
const DEMO_AUDIO_FILES = [
  'assets/audio/demo1.mp3',
  'assets/audio/demo2.mp3',
  'assets/audio/demo3.mp3',
  'assets/audio/demo4.mp3',
  'assets/audio/demo5.mp3'
];

export const DEMO_TRACKS = TRACK_NAMES.map((name, index) => {
  const albumIndex = index % DEMO_ALBUMS.len || index % DEMO_ALBUMS.length;
  const album = DEMO_ALBUMS[albumIndex];
  const artist = DEMO_ARTISTS[album.artistIndex];
  const audioFile = DEMO_AUDIO_FILES[index % DEMO_AUDIO_FILES.length];
  const durationMs = 180000 + ((index * 37000) % 120000);

  return {
    id: `trk${index}`,
    name,
    uri: `spotify:track:trk${index}`,
    duration_ms: durationMs,
    explicit: index % 7 === 3,
    artists: [{ id: artist.id, name: artist.name, uri: artist.uri }],
    album: {
      id: album.id,
      name: album.name,
      uri: album.uri,
      images: album.images
    },
    track_number: (index % 12) + 1,
    popularity: 60 + (index % 40),
    preview_url: audioFile,
    added_at: new Date(Date.now() - (index * 86400000 * 2)).toISOString()
  };
});

const PLAYLIST_NAMES = [
  "Discover Weekly",
  "Late night focus",
  "Sunday morning",
  "Running 2026",
  "Release Radar",
  "Berlin nights",
  "Dinner party",
  "Deep work",
  "Road trip",
  "Kitchen jams"
];

export const DEMO_PLAYLISTS = PLAYLIST_NAMES.map((name, index) => {
  const isSpotify = name === "Discover Weekly" || name === "Release Radar";
  const playlistTracks = DEMO_TRACKS.slice(index % 5, (index % 5) + 12);

  return {
    id: `pl${index}`,
    name,
    uri: `spotify:playlist:pl${index}`,
    description: isSpotify
      ? "Your weekly mixtape of fresh music. Handpicked deep cuts and updates every Monday."
      : "Personal playlist curated in Spotifast with high-energy downtempo and melodic tracks.",
    images: generateImages(300 + index),
    owner: {
      id: isSpotify ? 'spotify' : 'demo',
      display_name: isSpotify ? 'Spotify' : 'Carmine'
    },
    public: index % 2 === 0,
    tracks: {
      total: playlistTracks.length,
      items: playlistTracks
    }
  };
});

export const DEMO_PODCASTS = [
  { id: 'sh0', name: 'Rework', publisher: '37signals', seed: 500 },
  { id: 'sh1', name: 'Song Exploder', publisher: 'Hrishikesh Hirway', seed: 501 },
  { id: 'sh2', name: 'The Rest Is History', publisher: 'Goalhanger', seed: 502 },
  { id: 'sh3', name: 'Darknet Diaries', publisher: 'Jack Rhysider', seed: 503 },
].map(s => ({
  ...s,
  uri: `spotify:show:${s.id}`,
  images: generateImages(s.seed),
  description: `Conversations and stories brought to life by ${s.publisher}. Recorded and remastered for Spotifast.`,
  total_episodes: 84
}));

// Synced lyrics for demo songs to showcase karaoke scrolling
export const DEMO_LYRICS = {
  default: [
    { time: 0, text: "♪ (Atmospheric intro) ♪" },
    { time: 4000, text: "Sunlight drifting through the open blinds" },
    { time: 8500, text: "Moments turning slowly into rhyme" },
    { time: 13000, text: "Walking out into the evening glow" },
    { time: 17500, text: "Every quiet step where we could go" },
    { time: 22000, text: "Echoes fading on the midnight train" },
    { time: 26500, text: "Washing all the silence in the rain" },
    { time: 31000, text: "♪ (Bass drop & synth crescendo) ♪" },
    { time: 36000, text: "Here where music never needs a name" },
    { time: 41000, text: "Fast and lightweight, burning like a flame" }
  ]
};
