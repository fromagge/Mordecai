export type Confidence = "high" | "med" | "low";
export type InvestigationStatus = "running" | "done" | "failed";
export type InvestigationModel = "sonnet" | "opus" | "haiku";

/** The verdict a topic currently stands on. Every field is dated and sourced. */
export interface ResearchPick {
  name: string;
  /** One line: why this one. */
  why: string;
  /** Display text, e.g. "COP 289,574". Empty when no price has been checked yet. */
  price: string;
  /** ISO date the price was seen. */
  checked: string;
  /** Where the price was seen, e.g. "amazon.com, delivered to Colombia". */
  source: string;
  source_url: string;
  confidence: Confidence;
  /** The investigation that set this pick. */
  investigation_id: string;
}

/** One row of GET /api/research. */
export interface ResearchSummary {
  slug: string;
  name: string;
  /** Short group for the list page, e.g. "GPUs". Empty when none was given. */
  category: string;
  /** Snippet around the search text; only present when listing with a search. */
  match?: string;
  pick: Pick<ResearchPick, "name" | "price"> | null;
  videos: number;
  investigations: number;
  /** Set while an investigation is running. */
  running: { id: string; started_at: string } | null;
  updated_at: string;
}

export interface ResearchVideo {
  id: string;
  title: string;
  channel: string;
  views: number;
  /** ISO date. */
  uploaded: string;
  duration: string;
  take: string;
  has_transcript: boolean;
}

export interface PriceRow {
  item: string;
  price: string;
  /** ISO date. */
  checked: string;
  source: string;
  source_url: string;
}

export interface Findings {
  agreed: string[];
  disagreed: string[];
  red_flags: string[];
  prices: PriceRow[];
}

export interface InvestigationSummary {
  id: string;
  question: string;
  status: InvestigationStatus;
  model: InvestigationModel;
  /** ISO start time. */
  at: string;
  duration_s: number | null;
  /** One line on the outcome. Empty while running. */
  summary: string;
  /** Set when the report moved the topic's pick. */
  changed_pick: { from: string; to: string } | null;
}

/** GET /api/research/:slug */
export interface Research extends ResearchSummary {
  /** What was asked when the topic was created. */
  brief: string;
  pick_card: ResearchPick | null;
  findings: Findings;
  videos_list: ResearchVideo[];
  notes_md: string;
  investigation_list: InvestigationSummary[];
}

export interface ReportRow {
  cells: string[];
  confidence: Confidence;
  /** Why this confidence. */
  note: string;
}

export interface ReportSource {
  kind: "video" | "web";
  title: string;
  /** "12:40" for videos, host for web pages. */
  detail: string;
  url: string;
  /** Web pages the agent could not read. */
  blocked?: boolean;
}

export interface FoldedFact {
  section: "Pick" | "Findings" | "Prices" | "Notes";
  text: string;
}

export type StepState = "done" | "running" | "blocked";
export interface InvestigationStep {
  text: string;
  state: StepState;
}

/** GET /api/research/:slug/investigations/:id */
export interface Investigation extends InvestigationSummary {
  slug: string;
  topic_name: string;
  cost_usd: number;
  /** Chat the agent worked in; "Open as chat" links to it. */
  chat_id: string;
  /** Short answer shown above the report. */
  answer: string;
  /** Method and caveats, as markdown (no table, no sources). */
  method_md: string;
  /** Comparison table; the Confidence column is rendered from each row. */
  columns: string[];
  rows: ReportRow[];
  sources: ReportSource[];
  not_verified: string[];
  /** What got written into the topic's Pick, Findings and Notes. */
  folded: FoldedFact[];
  /** Live progress while running. */
  steps: InvestigationStep[];
}

export interface NewResearch {
  query: string;
  notes: string;
}
export interface NewInvestigation {
  question: string;
  model?: InvestigationModel;
}
export interface AddVideos {
  /** A search query or a YouTube link. */
  input: string;
}
