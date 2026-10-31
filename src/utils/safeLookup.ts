import { lookup } from "dns/promises";
import net from "net";
import type { LookupAddressEntry } from "axios";
import ipaddr from "ipaddr.js";

export const isPublicIp = (address: string): boolean => {
    if (!ipaddr.isValid(address)) return false;
    let parsed = ipaddr.parse(address);
    if (parsed.kind() === "ipv6" && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
        parsed = (parsed as ipaddr.IPv6).toIPv4Address();
    }
    return parsed.range() === "unicast";
};

export const ipLiteralOf = (url: URL): string | null => {
    const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
    return net.isIP(host) ? host : null;
};

export const safeLookup = async (hostname: string): Promise<[LookupAddressEntry[]]> => {
    const addresses = await lookup(hostname, { all: true });
    if (!addresses.length || addresses.some((entry) => !isPublicIp(entry.address))) {
        throw new Error(`Refusing to connect to ${hostname}: resolves to a non-public address`);
    }
    return [addresses.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 }))];
};
