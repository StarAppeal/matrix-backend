const CONTROL_CHARS = /\p{Cc}+/gu;

/** Client-supplied values for a log line: one line, limited length, never throws. */
export function forLog(value: unknown, maxLength = 200): string {
    let text: string;
    try {
        text = typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
    } catch {
        text = "[unprintable]";
    }
    const clean = text.replace(CONTROL_CHARS, " ");
    return clean.length > maxLength ? `${clean.slice(0, maxLength)}… (${clean.length} chars)` : clean;
}
