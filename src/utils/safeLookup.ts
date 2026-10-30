import { lookup } from "dns/promises";
import type { LookupAddressEntry } from "axios";
import ipaddr from "ipaddr.js";

/**
 * True only for globally routable unicast addresses. IPv4-mapped IPv6 (`::ffff:10.0.0.1`) is checked
 * as the IPv4 address it maps to; loopback, private, link-local, CGNAT, unspecified and the IPv6
 * transition ranges (6to4, NAT64, Teredo) that can embed private IPv4 addresses are all rejected.
 */
export const isPublicIp = (address: string): boolean => {
    if (!ipaddr.isValid(address)) return false;
    let parsed = ipaddr.parse(address);
    if (parsed.kind() === "ipv6" && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
        parsed = (parsed as ipaddr.IPv6).toIPv4Address();
    }
    return parsed.range() === "unicast";
};

/**
 * Async `lookup` hook for axios that refuses hosts resolving to non-public addresses. The check runs
 * on the very addresses the socket connects to, so a second DNS answer (rebinding) can't slip past
 * an earlier validation. Must stay an `async` function: axios only awaits native async lookups.
 */
export const safeLookup = async (hostname: string): Promise<[LookupAddressEntry[]]> => {
    const addresses = await lookup(hostname, { all: true });
    if (!addresses.length || addresses.some((entry) => !isPublicIp(entry.address))) {
        throw new Error(`Refusing to connect to ${hostname}: resolves to a non-public address`);
    }
    // Wrapped in a tuple: axios spreads the result into (addresses, family)
    return [addresses.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 }))];
};
