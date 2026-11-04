import { UserLocation } from "../db/models/user";

export const FALLBACK_GUEST_TIMEZONE = "America/New_York";
export const FALLBACK_GUEST_LOCATION: UserLocation = { name: "New York", lat: 40.7128, lon: -74.006 };

// Big zones only; a guest elsewhere keeps their timezone (so the clock is right) and gets New York weather
const LOCATIONS_BY_TIMEZONE: Record<string, UserLocation> = {
    "America/New_York": FALLBACK_GUEST_LOCATION,
    "America/Toronto": { name: "Toronto", lat: 43.6532, lon: -79.3832 },
    "America/Chicago": { name: "Chicago", lat: 41.8781, lon: -87.6298 },
    "America/Denver": { name: "Denver", lat: 39.7392, lon: -104.9903 },
    "America/Los_Angeles": { name: "Los Angeles", lat: 34.0522, lon: -118.2437 },
    "America/Mexico_City": { name: "Mexico City", lat: 19.4326, lon: -99.1332 },
    "America/Sao_Paulo": { name: "São Paulo", lat: -23.5505, lon: -46.6333 },
    "Europe/London": { name: "London", lat: 51.5074, lon: -0.1278 },
    "Europe/Dublin": { name: "Dublin", lat: 53.3498, lon: -6.2603 },
    "Europe/Paris": { name: "Paris", lat: 48.8566, lon: 2.3522 },
    "Europe/Madrid": { name: "Madrid", lat: 40.4168, lon: -3.7038 },
    "Europe/Amsterdam": { name: "Amsterdam", lat: 52.3676, lon: 4.9041 },
    "Europe/Brussels": { name: "Brussels", lat: 50.8503, lon: 4.3517 },
    "Europe/Berlin": { name: "Berlin", lat: 52.52, lon: 13.405 },
    "Europe/Zurich": { name: "Zurich", lat: 47.3769, lon: 8.5417 },
    "Europe/Vienna": { name: "Vienna", lat: 48.2082, lon: 16.3738 },
    "Europe/Rome": { name: "Rome", lat: 41.9028, lon: 12.4964 },
    "Europe/Stockholm": { name: "Stockholm", lat: 59.3293, lon: 18.0686 },
    "Europe/Warsaw": { name: "Warsaw", lat: 52.2297, lon: 21.0122 },
    "Asia/Dubai": { name: "Dubai", lat: 25.2048, lon: 55.2708 },
    "Asia/Kolkata": { name: "Kolkata", lat: 22.5726, lon: 88.3639 },
    "Asia/Singapore": { name: "Singapore", lat: 1.3521, lon: 103.8198 },
    "Asia/Shanghai": { name: "Shanghai", lat: 31.2304, lon: 121.4737 },
    "Asia/Seoul": { name: "Seoul", lat: 37.5665, lon: 126.978 },
    "Asia/Tokyo": { name: "Tokyo", lat: 35.6762, lon: 139.6503 },
    "Australia/Sydney": { name: "Sydney", lat: -33.8688, lon: 151.2093 },
};

export function guestLocationFor(timezone: string): UserLocation {
    return LOCATIONS_BY_TIMEZONE[timezone] ?? FALLBACK_GUEST_LOCATION;
}
