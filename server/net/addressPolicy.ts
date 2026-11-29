import { BlockList, isIP } from "node:net";

/**
 * Destinations Agentify must never contact: loopback, private, CGNAT, link-local
 * (incl. cloud metadata 169.254.169.254), multicast, reserved, documentation and
 * translation ranges. Uses Node's native BlockList.
 */
const blocked = new BlockList();
const V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6: [string, number][] = [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
];
for (const [net, prefix] of V4) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of V6) blocked.addSubnet(net, prefix, "ipv6");

/** Extracts the IPv4 address from an IPv4-mapped/compatible IPv6 address, if any. */
function embeddedV4(address: string): string | null {
  const m = address.toLowerCase().match(/^::(?:ffff:(?:0:)?)?(\d+\.\d+\.\d+\.\d+)$/);
  if (m) return m[1];
  const hex = address.toLowerCase().match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

export type AddressPolicy = (address: string) => boolean;

/** True when the address must NOT be contacted. Unknown formats are blocked (fail closed). */
export const isBlockedAddress: AddressPolicy = (address) => {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) {
    const v4 = embeddedV4(address);
    if (v4) return blocked.check(v4, "ipv4");
    if (address.toLowerCase().startsWith("::ffff:")) return true;
    return blocked.check(address, "ipv6");
  }
  return true;
};

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home.arpa", ".corp"];

/** Hostname-level checks before DNS. Returns a reason when blocked. */
export function blockedHostname(hostname: string): string | null {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h === "metadata.google.internal" || h === "metadata") return "reserved hostname";
  if (BLOCKED_HOST_SUFFIXES.some((s) => h.endsWith(s))) return "internal hostname";
  return null;
}
