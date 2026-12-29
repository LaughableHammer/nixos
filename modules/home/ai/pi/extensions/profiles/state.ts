import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export const entryType = "pi-profile.config";
export const selection = { version: 1, profile: "pentest", enabled: true } as const;

export function selected(branch: SessionEntry[]) {
  return branch.some((entry) => {
    if (entry.type !== "custom" || entry.customType !== entryType) return false;
    const data = entry.data as Partial<typeof selection> | null;
    return data?.version === 1 && data.profile === "pentest" && data.enabled === true;
  });
}
