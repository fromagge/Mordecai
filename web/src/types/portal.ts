// One row of /api/portals: the app's reachability and what it reports via its /api/status.
export interface PortalStatus {
  name: string;
  public: boolean;
  up: boolean;
  ms: number;
  error?: string;
  title?: string;
  live: boolean;
  summary?: string;
  detail?: string;
}
