import { describe, it, expect, vi, beforeEach } from "vitest";
import {
    DEMO_LASTFM_USER,
    DEMO_TRACK_DURATION_MS,
    DEMO_TRACKS,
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

    it("has a title, artist and https cover for every track", () => {
        for (const track of DEMO_TRACKS) {
            expect(track.title && track.artist).toBeTruthy();
            expect(track.imageUrl).toMatch(
                /^https:\/\/lastfm-img\.freetls\.fastly\.net\/i\/u\/300x300\/[0-9a-f]{32}\.(png|jpg)$/
            );
        }
        expect(new Set(DEMO_TRACKS.map((t) => t.title)).size).toBe(DEMO_TRACKS.length);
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
