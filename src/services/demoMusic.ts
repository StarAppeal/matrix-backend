import { MusicState } from "../interfaces/MusicState";

/** Never sent to Last.fm: the demo "plays" a fixed rotation, so it can't stall, hit rate limits or lose its cover. */
export const DEMO_LASTFM_USER = "ledmatrix-demo";
// Viewers look at the music mode for half a minute, not a whole song
export const DEMO_TRACK_DURATION_MS = 30_000;

const COVER_BASE_URL = "https://lastfm-img.freetls.fastly.net/i/u/300x300/";

// Covers checked against album.getinfo on 2026-11-04; picked for strong contrast on 64x64 LEDs
export const DEMO_TRACKS: readonly Required<Omit<MusicState, "isPlaying">>[] = [
    { artist: "Daft Punk", title: "Instant Crush", imageUrl: `${COVER_BASE_URL}11dd7e48a1f042c688bf54985f01d088.png` },
    { artist: "Pink Floyd", title: "Time", imageUrl: `${COVER_BASE_URL}d4bdd038cacbec705e269edb0fd38419.png` },
    { artist: "Kraftwerk", title: "Das Model", imageUrl: `${COVER_BASE_URL}6766c93c0b3cae29f5fa01579c5489ac.jpg` },
    { artist: "C418", title: "Sweden", imageUrl: `${COVER_BASE_URL}b9f87564f51e402c843e109a7021dc83.png` },
    { artist: "Gorillaz", title: "Feel Good Inc.", imageUrl: `${COVER_BASE_URL}271483e955d2b255160f3361a7f5fb78.jpg` },
    { artist: "Kavinsky", title: "Nightcall", imageUrl: `${COVER_BASE_URL}b10a86f04ef646a7b13716ea2304b786.jpg` },
    {
        artist: "Tame Impala",
        title: "The Less I Know The Better",
        imageUrl: `${COVER_BASE_URL}dd45b0438a315aed98b5830aa2fc43c5.jpg`,
    },
    { artist: "The xx", title: "Intro", imageUrl: `${COVER_BASE_URL}696d1b64cd9d44bf85aad10df414e959.png` },
];

export const isDemoMusicUser = (username: string) => username.toLowerCase() === DEMO_LASTFM_USER;

/** Derived from the clock, so every server instance and every guest sees the same track at the same time. */
export function demoTrackAt(now = Date.now()): MusicState {
    const index = Math.floor(now / DEMO_TRACK_DURATION_MS) % DEMO_TRACKS.length;
    return { isPlaying: true, ...DEMO_TRACKS[index] };
}
