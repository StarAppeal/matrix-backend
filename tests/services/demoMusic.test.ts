import { describe, it, expect, vi, beforeEach } from "vitest";
import sharp from "sharp";
import {
    DEMO_LASTFM_USER,
    DEMO_TRACK_DURATION_MS,
    DEMO_TRACKS,
    demoCoverFor,
    demoTrackAt,
    isDemoMusicUser,
} from "../../src/services/demoMusic";
import { LastFmApiService } from "../../src/services/lastFmApiService";

describe("demo music rotation", () => {
    it("plays the next track every 30 seconds and wraps around", () => {
        const start = 1_000 * DEMO_TRACK_DURATION_MS * DEMO_TRACKS.length;

        expect(demoTrackAt(start)).toEqual({ isPlaying: true, ...DEMO_TRACKS[0] });
        expect(demoTrackAt(start + DEMO_TRACK_DURATION_MS - 1)).toEqual(demoTrackAt(start));
        expect(demoTrackAt(start + DEMO_TRACK_DURATION_MS).title).toBe(DEMO_TRACKS[1].title);
        expect(demoTrackAt(start + DEMO_TRACK_DURATION_MS * DEMO_TRACKS.length)).toEqual(demoTrackAt(start));
    });

    it("has a unique title and an artist, and no external cover, for every track", () => {
        for (const track of DEMO_TRACKS) {
            expect(track.title && track.artist).toBeTruthy();
            expect(track).not.toHaveProperty("imageUrl");
        }
        expect(new Set(DEMO_TRACKS.map((t) => t.title)).size).toBe(DEMO_TRACKS.length);
    });

    it("generates a distinct 64x64 cover for every track", async () => {
        const covers = await Promise.all(DEMO_TRACKS.map((track) => demoCoverFor({ isPlaying: true, ...track })));

        for (const cover of covers) {
            const { format, width, height } = await sharp(cover!).metadata();
            expect({ format, width, height }).toEqual({ format: "png", width: 64, height: 64 });
        }
        expect(new Set(covers.map((cover) => cover!.toString("base64"))).size).toBe(DEMO_TRACKS.length);
    });

    it("has no generated cover for other tracks", () => {
        expect(demoCoverFor({ isPlaying: true, artist: "Someone", title: "Else" })).toBeNull();
        expect(demoCoverFor({ isPlaying: false })).toBeNull();
    });

    it("recognizes the demo user case-insensitively", () => {
        expect(isDemoMusicUser("LedMatrix-Demo")).toBe(true);
        expect(isDemoMusicUser("someone")).toBe(false);
    });
});

describe("LastFmApiService with the demo user", () => {
    const httpClient = { get: vi.fn() };
    let service: LastFmApiService;

    beforeEach(() => {
        httpClient.get.mockReset();
        service = new LastFmApiService("key", httpClient as any);
    });

    it("never calls Last.fm for the demo user", async () => {
        const state = await service.getCurrentlyPlaying(DEMO_LASTFM_USER);

        expect(state.isPlaying).toBe(true);
        expect(DEMO_TRACKS.map((t) => t.title)).toContain(state.title);
        expect(await service.validateUsername(DEMO_LASTFM_USER)).toBe(true);
        expect(httpClient.get).not.toHaveBeenCalled();
    });
});
