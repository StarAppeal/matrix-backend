import { MusicState } from "../interfaces/MusicState";
import {
    CoverPainter,
    paintAfterglow,
    paintAurora,
    paintDiamond,
    paintMoonrise,
    paintPeaks,
    paintRings,
    paintStripes,
    paintWaves,
    renderCover,
} from "./demoCovers";

/** Never sent to Last.fm: the demo "plays" a fixed rotation, so it can't stall or hit rate limits. */
export const DEMO_LASTFM_USER = "ledmatrix-demo";
// Viewers look at the music mode for half a minute, not a whole song
export const DEMO_TRACK_DURATION_MS = 30_000;

// Made-up artists and generated artwork: real album covers aren't licensed for a public demo
const TRACKS: readonly { artist: string; title: string; paint: CoverPainter }[] = [
    { artist: "64x64 Orchestra", title: "Afterglow", paint: paintAfterglow },
    { artist: "RGB Quartet", title: "Northern Lights", paint: paintAurora },
    { artist: "Pixel Ensemble", title: "Orbit", paint: paintRings },
    { artist: "The Demo Tapes", title: "Sidewalk", paint: paintStripes },
    { artist: "Matrix Trio", title: "Moonrise", paint: paintMoonrise },
    { artist: "LED Choir", title: "High Ground", paint: paintPeaks },
    { artist: "Scanline Club", title: "Low Tide", paint: paintWaves },
    { artist: "HUB75 Allstars", title: "Red Diamond", paint: paintDiamond },
];

export const DEMO_TRACKS: readonly Required<Pick<MusicState, "artist" | "title">>[] = TRACKS.map(
    ({ artist, title }) => ({ artist, title })
);

export const isDemoMusicUser = (username: string) => username.toLowerCase() === DEMO_LASTFM_USER;

/** Derived from the clock, so every server instance and every guest sees the same track at the same time. */
export function demoTrackAt(now = Date.now()): MusicState {
    const index = Math.floor(now / DEMO_TRACK_DURATION_MS) % DEMO_TRACKS.length;
    return { isPlaying: true, ...DEMO_TRACKS[index] };
}

const renderedCovers = new Map<CoverPainter, Promise<Buffer>>();

export function demoCoverFor({ artist, title }: MusicState): Promise<Buffer> | null {
    const track = TRACKS.find((candidate) => candidate.artist === artist && candidate.title === title);
    if (!track) return null;

    let cover = renderedCovers.get(track.paint);
    if (!cover) {
        cover = renderCover(track.paint);
        renderedCovers.set(track.paint, cover);
    }
    return cover;
}
