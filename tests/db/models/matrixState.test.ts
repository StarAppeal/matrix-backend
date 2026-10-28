import { describe, it, expect } from "vitest";
import { validateMatrixState } from "../../../src/db/models/user";

const validState = () => ({
    global: { mode: "text", brightness: 50 },
    text: { text: "hello", align: "center", speed: 5, size: 3, color: [255, 0, 10] },
    image: { s3_key: "user-1/a.png", fit: "contain" },
    clock: { color: [1, 2, 3] },
    music: { fullscreen: false },
    game_of_life: { color: [1, 2, 3], speed: 20, cell_size: 2 },
});

describe("validateMatrixState", () => {
    it("accepts a complete valid state", () => {
        expect(validateMatrixState(validState())).toBeNull();
    });

    it("accepts a partial state", () => {
        expect(validateMatrixState({ global: { mode: "idle" } })).toBeNull();
    });

    it.each([
        ["text.size above the font range", (s: any) => (s.text.size = 99)],
        ["text.size below the font range", (s: any) => (s.text.size = 0)],
        ["brightness above 100", (s: any) => (s.global.brightness = 9999)],
        ["unknown mode", (s: any) => (s.global.mode = "hack")],
        ["non-numeric brightness", (s: any) => (s.global.brightness = "abc")],
        ["invalid color channel", (s: any) => (s.text.color = [256, 0, 0])],
        ["color with wrong length", (s: any) => (s.clock.color = [1, 2])],
        ["unknown fit mode", (s: any) => (s.image.fit = "stretch")],
        ["overlong text", (s: any) => (s.text.text = "x".repeat(1001))],
        ["overlong s3_key", (s: any) => (s.image.s3_key = "k".repeat(513))],
        ["gol cell_size out of range", (s: any) => (s.game_of_life.cell_size = 10)],
    ])("rejects %s", (_name, mutate) => {
        const state = validState();
        mutate(state);
        expect(validateMatrixState(state)).toEqual(expect.any(String));
    });
});
