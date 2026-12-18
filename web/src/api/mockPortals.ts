import type { PortalStatus } from "@/types";

// ?mock=1 stand-in for /api/portals: one playing app, one idle, one whose tunnel is down.
export const mockPortalsApi = {
  portals: async (): Promise<PortalStatus[]> => [
    {
      name: "djx",
      title: "DJ X",
      public: false,
      up: true,
      ms: 38,
      live: true,
      summary: "Playing Ojitos Lindos · Bad Bunny",
      detail: "Song 2 of 6",
    },
    { name: "navidrome", public: false, up: true, ms: 12, live: false, summary: "Idle" },
    { name: "photos", public: true, up: false, ms: 3001, error: "timed out", live: false },
  ],
};
