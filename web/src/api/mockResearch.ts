import type {
  Investigation,
  InvestigationSummary,
  Research,
  ResearchSummary,
  ResearchVideo,
} from "@/types";

// ?mock=1 stand-in for the hub's read-only research API:
//   GET /api/research                              -> ResearchSummary[]
//   GET /api/research/:slug                        -> Research
//   GET /api/research/:slug/investigations/:id     -> Investigation
// Content comes from saved ytdb topics (keyboards, 12-drive PSU, webcams) plus one new motorbike topic.

const MIN = 60e3;
const HOUR = 3600e3;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

type Seed = Omit<Research, keyof ResearchSummary | "investigation_list" | "videos_list"> & {
  slug: string;
  name: string;
  category: string;
  videos_list: ResearchVideo[];
  reports: Investigation[];
};

const video = (
  id: string,
  title: string,
  channel: string,
  views: number,
  uploaded: string,
  duration: string,
  take: string,
  has_transcript = true,
): ResearchVideo => ({ id, title, channel, views, uploaded, duration, take, has_transcript });

const summaryOf = (report: Investigation): InvestigationSummary => ({
  id: report.id,
  question: report.question,
  status: report.status,
  model: report.model,
  at: report.at,
  duration_s: report.duration_s,
  summary: report.summary,
  changed_pick: report.changed_pick,
});

const base = {
  cost_usd: 0,
  chat_id: "s1",
  answer: "",
  method_md: "",
  columns: [] as string[],
  rows: [] as Investigation["rows"],
  sources: [] as Investigation["sources"],
  not_verified: [] as string[],
  folded: [] as Investigation["folded"],
  steps: [] as Investigation["steps"],
  changed_pick: null,
};

// ---------------------------------------------------------------- Keyboards

const kbSpain: Investigation = {
  ...base,
  id: "kb-1",
  slug: "best-keyboards",
  topic_name: "Best keyboards",
  question:
    "Take the 5 most recommended keyboards in the corpus. For each, does a Spanish ISO layout version exist, and what is its price in Spain (EUR)?",
  status: "done",
  model: "sonnet",
  at: "2026-10-09T15:42:00Z",
  duration_s: 214,
  cost_usd: 0.61,
  summary: "Aula F75 and MX Keys S come in Spanish ISO. The other three are unconfirmed.",
  answer:
    "Two of the five clearly come in a Spanish ISO layout in Spain: the Logitech MX Keys S and the Aula F75 (sold as Epomaker Aula F75 ISO-ES). The Wooting 60HE v2 has ISO hardware but no confirmed Spanish-legend version. For the SteelSeries Apex Pro and the Logitech MX Mechanical I found only US, French and German layouts in Spanish shops.",
  method_md:
    "**How I picked the five.** I ranked products by how often the corpus mentions and recommends them.\n\n" +
    "- Aula F75: 34 mentions\n- Logitech MX Mechanical / Mini: 23\n- SteelSeries Apex Pro (TKL and Mini): 19\n" +
    "- Logitech MX Keys / MX Keys S: 14\n- Wooting 60HE and 80HE: about 21 together\n\n" +
    "The Lofree Flow had 11 mentions and was just outside the top five. Prices come from search snippets and a few page fetches, and they move with promotions. Check the live listing before buying.\n\n" +
    "## Caveats\n\n- I did not check shipping or import costs for the Wooting or Epomaker direct stores.\n" +
    "- For the MX Mechanical, ask Logitech ES or Amazon.es directly whether an Español SKU exists.\n" +
    "- The F75 price depends on Prime. The 79.99 figure is a deal price and may not be current.",
  columns: ["Keyboard", "Spanish ISO (ES)?", "Price in Spain"],
  rows: [
    {
      cells: [
        "Aula F75",
        "Yes. Sold as Epomaker Aula F75 ISO-ES, 75%, wireless.",
        "€79.99 Prime deal, €99.99 regular (Amazon.es).",
      ],
      confidence: "med",
      note: "Layout confirmed from the Amazon.es title. Price is from a search snippet; the page fetch was cut off before the price.",
    },
    {
      cells: [
        "Logitech MX Mechanical / Mini",
        "Not confirmed. Spanish shops list the US layout. An ES version exists only in Mexico and Chile.",
        "US layout: €139 to €183 (PcComponentes, MediaMarkt, Fnac).",
      ],
      confidence: "low",
      note: "The Logitech ES product page returned a 404. An ES SKU in Spain is unverified.",
    },
    {
      cells: [
        "SteelSeries Apex Pro (TKL and Mini, Gen 3)",
        "Not found. TKL is listed as US layout, Mini as French.",
        "TKL Gen 3 (US): €232.05. Mini (French): €264.",
      ],
      confidence: "med",
      note: "No ES SKU found anywhere, but that is not proof one does not exist.",
    },
    {
      cells: [
        "Logitech MX Keys S",
        "Yes. The graphite model shows a Spanish ISO layout with Ñ.",
        "Graphite €95.99 (list €119.99). Light grey €106.",
      ],
      confidence: "med",
      note: "Layout comes from the Q&A section only, and the price varies by day.",
    },
    {
      cells: [
        "Wooting 60HE v2",
        "Partly. ISO hardware exists, no Spanish keycaps in the box.",
        "€189.99 plastic, €239.99 aluminium (launch prices).",
      ],
      confidence: "low",
      note: "A Spanish ISO layout needs third-party keycaps. Wooting EU ISO price not confirmed.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "PcComponentes: Logitech MX Keys S, graphite",
      detail: "pccomponentes.com",
      url: "https://www.pccomponentes.com",
    },
    {
      kind: "web",
      title: "Amazon.es: Epomaker Aula F75 ISO-ES",
      detail: "amazon.es",
      url: "https://www.amazon.es",
    },
    {
      kind: "web",
      title: "Epomaker: ISO ES keyboards collection",
      detail: "epomaker.com",
      url: "https://epomaker.com",
    },
    {
      kind: "web",
      title: "Geeknetic: MX Keys S price comparison",
      detail: "geeknetic.es",
      url: "https://www.geeknetic.es",
    },
    {
      kind: "web",
      title: "Logitech MX Mechanical, ES product page",
      detail: "logitech.com, page returned 404",
      url: "https://www.logitech.com",
      blocked: true,
    },
    {
      kind: "video",
      title: "I Finally Tried The Aula F75",
      detail: "Hipyo Tech · 08:12",
      url: "https://youtu.be/TcMG9FItrFw?t=492",
    },
    {
      kind: "video",
      title: "I let ChatGPT choose my new keyboard",
      detail: "Premfn · 03:40",
      url: "https://youtu.be/Ct2BhsQZfl8?t=220",
    },
  ],
  not_verified: [
    "Whether Logitech sells an Español MX Mechanical SKU in Spain.",
    "The regular price of the Aula F75 ISO-ES; €79.99 is a deal price from a snippet.",
    "Wooting EU store offering or pricing ISO with Spanish legends.",
  ],
  folded: [
    { section: "Findings", text: "Aula F75 ISO-ES and MX Keys S exist in Spanish ISO in Spain." },
    { section: "Prices", text: "Aula F75 ISO-ES €79.99 to €99.99 (amazon.es, 9 Oct)." },
    { section: "Notes", text: "Apex Pro and MX Mechanical: no ES SKU found in Spain." },
  ],
};

const kbAmazon: Investigation = {
  ...base,
  id: "kb-2",
  slug: "best-keyboards",
  topic_name: "Best keyboards",
  question:
    "Price check on Amazon.com: for the Aula F75 and the Logitech MX Keys S, give the current price (COP), whether it ships to the region, and import fees.",
  status: "done",
  model: "sonnet",
  at: "2026-10-09T17:05:00Z",
  duration_s: 66,
  cost_usd: 0.18,
  summary: "Both ship to the region. F75 about COP 212k, MX Keys S about COP 418k plus shipping.",
  answer:
    "Both keyboards ship to the region from Amazon.com and Amazon shows no import charges for either (COP 0). Prices are as of 9 Oct 2026, in COP only.",
  method_md:
    "Browsed Amazon.com with Deliver to the region set. The import figure is Amazon's own estimate. Checkout may still show tax, and local customs can charge duty or VAT on top.",
  columns: ["Product", "Price (COP)", "Shipping to the region"],
  rows: [
    {
      cells: ["Aula F75, White & Blue (ANSI)", "212,346", "Free, import COP 0"],
      confidence: "high",
      note: "Product page opened.",
    },
    {
      cells: ["Logitech MX Keys S, Pale Grey", "418,288", "COP 46,144, import COP 0"],
      confidence: "high",
      note: "Product page opened.",
    },
    {
      cells: ["Logitech MX Keys S, Graphite", "382,892", "COP 46,144"],
      confidence: "low",
      note: "Search card only; import not checked.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "Amazon.com: Aula F75",
      detail: "amazon.com",
      url: "https://www.amazon.com/dp/B0CQ53BKWT",
    },
    {
      kind: "web",
      title: "Amazon.com: MX Keys S",
      detail: "amazon.com",
      url: "https://www.amazon.com/dp/B0BKVZK4TH",
    },
  ],
  not_verified: ["Customs duty or VAT beyond Amazon's COP 0 estimate.", "USD prices (none shown)."],
  folded: [
    {
      section: "Prices",
      text: "Aula F75 ANSI COP 212,346; MX Keys S COP 418,288 + 46,144 (amazon.com).",
    },
  ],
};

const kbLatam: Investigation = {
  ...base,
  id: "kb-3",
  slug: "best-keyboards",
  topic_name: "Best keyboards",
  question:
    "Does the Aula F75 come in a Latin American Spanish (LA) layout, and where can it be bought for the region?",
  status: "done",
  model: "sonnet",
  at: "2026-10-12T10:20:00Z",
  duration_s: 48,
  cost_usd: 0.14,
  summary: "No true LA layout found. ISO-ES works with the OS set to LA, but keycaps differ.",
  answer:
    "No Aula F75 in a true Latin American layout. The Spanish versions are Spain ISO-ES, and no local retailer was verified.",
  method_md:
    "ISO-ES works on Windows or Linux with the layout set to Spanish (Latin America), but the printed keycaps will not match (the pipe key and Alt Gr differ).",
  columns: ["Option", "Layout", "Price"],
  rows: [
    {
      cells: ["Epomaker F75 ISO-ES, Green (Amazon.com)", "Spain ISO", "Unavailable"],
      confidence: "med",
      note: "Page shows delivery to the region.",
    },
    {
      cells: ["F75 ISO-ES Light Blue (Amazon.com)", "Spain ISO", "COP 212,346"],
      confidence: "low",
      note: "Listed as aftermarket replacement.",
    },
    {
      cells: ["Aula LATAM store (Peru)", "Unverified", "PEN 289"],
      confidence: "low",
      note: "Shipping to the region not verified.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "AULA Latam: Teclado F75 (Español)",
      detail: "aulagaminglatam.com",
      url: "https://aulagaminglatam.com",
    },
  ],
  not_verified: ["Any local store selling the F75.", "The Peruvian Español layout."],
  folded: [{ section: "Findings", text: "No LA-layout F75 exists; ISO-ES is the closest." }],
};

const kbAli: Investigation = {
  ...base,
  id: "kb-4",
  slug: "best-keyboards",
  topic_name: "Best keyboards",
  question: "What about AliExpress or any other store? With ISO format?",
  status: "done",
  model: "sonnet",
  at: "2026-11-09T20:31:00Z",
  duration_s: 125,
  cost_usd: 0.33,
  summary: "AliExpress sells the Aula F75 ISO-ES for about COP 262,744 and ships to the region.",
  changed_pick: { from: "Aula F75 · Amazon.com", to: "Aula F75 ISO-ES · AliExpress" },
  answer:
    "AliExpress sells the Aula F75 in a Spanish ISO layout (ISO-ES) and ships to the region. It is the cheapest ISO-ES route found: about COP 262,744, or COP 238,109 with the new-buyer coupon. The layout is Spain's, not Latin American.",
  method_md:
    "Compared with Amazon.com, the ANSI F75 is COP 212,346 with COP 0 import charges. The ISO-ES version costs about COP 26k to 50k more.\n\n" +
    "## Not checked\n\n- The seller's reputation.\n- Checkout totals, including import tax.",
  columns: ["Store", "Product", "Price", "Ships to the region"],
  rows: [
    {
      cells: [
        "AliExpress",
        "Aula F75 ISO-ES, Reaper switches",
        "COP 262,744 (238,109 with coupon)",
        "Free, 19 to 28 Oct",
      ],
      confidence: "high",
      note: "Page opened. 4.9 stars, 222 reviews.",
    },
    {
      cells: [
        "Epomaker official",
        "F75 with ISO-ES option",
        "Not captured (about US$80)",
        "Worldwide, duties may apply",
      ],
      confidence: "low",
      note: "ISO-ES price and stock unconfirmed.",
    },
    {
      cells: [
        "Encarguelo (forwarder)",
        "F75 ISO-ES, Sea Salt Blue",
        "COP 449,820",
        "Forwarder, fees unchecked",
      ],
      confidence: "low",
      note: "Search snippet only. About twice AliExpress.",
    },
    {
      cells: [
        "MercadoLibre the region",
        "Logitech MX Keys S, Español",
        "COP 544,999 to 579,900",
        "Local",
      ],
      confidence: "med",
      note: "Snippets only; keycaps may be Spain ISO.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "AliExpress: Epomaker Aula F75 ISO-ES",
      detail: "es.aliexpress.com",
      url: "https://es.aliexpress.com",
    },
    {
      kind: "web",
      title: "Epomaker: Aula F75",
      detail: "epomaker.com",
      url: "https://epomaker.com",
    },
    {
      kind: "web",
      title: "Keychron: Spanish ISO collection",
      detail: "keychron.com",
      url: "https://www.keychron.com",
    },
  ],
  not_verified: [
    "Import tax on AliExpress orders.",
    "The exact Epomaker ISO-ES price and stock.",
    "Whether the AliExpress seller really ships ISO-ES hardware.",
  ],
  folded: [
    {
      section: "Pick",
      text: "Aula F75 ISO-ES, AliExpress, COP 262,744 (was: Aula F75 ANSI, Amazon.com).",
    },
    { section: "Prices", text: "AliExpress ISO-ES COP 262,744; Encarguelo COP 449,820." },
    { section: "Notes", text: "ISO-ES is Spain's layout; set the OS to LA, keycaps differ." },
  ],
};

const kbNotes =
  "## Needs\n\n- Spanish ISO layout (Ñ), 75% or full-size with volume knob, ships to the region.\n\n" +
  "## Prices (COP, 9 Oct to 9 Nov 2026)\n\n- Aula F75 ANSI, amazon.com: 212,346 (free shipping, import 0)\n- Aula F75 ISO-ES, aliexpress.com: 262,744\n- Logitech MX Keys S, amazon.com: 418,288 + 46,144\n\n" +
  "## Not verified\n\n- Import tax on AliExpress orders.\n- Español SKU of the MX Mechanical in Spain.";

// -------------------------------------------------------------------- PSU

const psuPanel: Investigation = {
  ...base,
  id: "psu-3",
  slug: "psu-12-sata-drives",
  topic_name: "PSU for 12 SATA drives",
  question:
    "I uploaded the Corsair RM750e panel photo. How many SATA sockets does it have, and is it enough for 12 drives?",
  status: "done",
  model: "opus",
  at: "2026-10-09T21:10:00Z",
  duration_s: 92,
  cost_usd: 0.74,
  changed_pick: { from: "Corsair RM750e", to: "Seasonic Focus GX-750" },
  summary: "RM750e has only 2 SATA sockets: about 6 to 8 drives. Not enough for 12.",
  answer:
    "The panel is labeled Type 4 cables and shows only 2 SATA/PATA sockets, 3 CPU/PCIe and 2 motherboard. At 3 to 4 plugs per cable that is about 6 to 8 drives, so the RM750e alone cannot power 12. The pick moves to the Seasonic Focus GX-750, which still needs its SATA count checked.",
  method_md:
    "**Rule used.** Count the SATA/PATA sockets on the PSU panel photo of any candidate. You need 3 or more sockets with 4-plug cables for 12 drives.\n\n" +
    "Third-party 6-pin to 3x SATA cables exist (COMeap, COP 45,018 + 34,849 shipping) but the RM750e is not in the compatibility list, so skip them.",
  columns: ["PSU", "SATA sockets seen", "Enough for 12?"],
  rows: [
    {
      cells: ["Corsair RM750e", "2 SATA/PATA", "No (6 to 8 drives)"],
      confidence: "high",
      note: "Read straight from the uploaded photo.",
    },
    {
      cells: ["Seasonic Focus GX-750", "Not shown", "Unknown"],
      confidence: "low",
      note: "No panel photo yet; the old review calls it plenty of SATA cables.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "User photo: Corsair PSU panel",
      detail: "upload",
      url: "https://example.com/upload",
    },
    {
      kind: "web",
      title: "COMeap 6-pin to 3x SATA (B0B7MZQGFC)",
      detail: "amazon.com",
      url: "https://www.amazon.com/dp/B0B7MZQGFC",
    },
  ],
  not_verified: [
    "SATA socket count of the Seasonic Focus GX-750.",
    "Whether the RM750x has more sockets than the RM750e.",
  ],
  folded: [
    { section: "Pick", text: "Seasonic Focus GX-750, COP 378,050 (was: Corsair RM750e)." },
    { section: "Findings", text: "RM750e: 2 SATA/PATA sockets, 6 to 8 drives at most." },
  ],
};

const psuSata: Investigation = {
  ...base,
  id: "psu-2",
  slug: "psu-12-sata-drives",
  topic_name: "PSU for 12 SATA drives",
  question:
    "Which of the Seasonic Focus GX-750, Corsair RM750e/x and be quiet! Pure Power 12 M have the most SATA connectors?",
  status: "done",
  model: "sonnet",
  at: "2026-10-09T18:30:00Z",
  duration_s: 187,
  cost_usd: 0.52,
  summary: "Could not verify SATA counts for any model. Check manuals or photos.",
  answer:
    "I could not verify SATA connector counts. Bing and DuckDuckGo results were useless, the Corsair site is blocked by Cloudflare, Amazon pages do not list SATA counts, and the video transcripts and lab reports never mention them.",
  method_md:
    "Searched 28 transcripts for SATA, then tried manufacturer pages and shops.\n\n" +
    "**Safety rule of thumb.** Avoid Molex-to-SATA splitters and no-name COP 120k 700W units. Stagger spin-up: 12 hard drives peak around 22 A on the 12V rail.",
  columns: ["PSU", "SATA count", "Warranty"],
  rows: [
    {
      cells: ["Seasonic Focus GX-750", "Not found", "10 years"],
      confidence: "low",
      note: "Count is not in any source I could read.",
    },
    {
      cells: ["Corsair RM750e / RM750x", "Not found", "7 / 10 years"],
      confidence: "low",
      note: "corsair.com blocked by Cloudflare.",
    },
    {
      cells: ["be quiet! Pure Power 12 M 750W", "Not found", "10 years"],
      confidence: "low",
      note: "Not covered by any video.",
    },
  ],
  sources: [
    {
      kind: "video",
      title: "It's SO HARD To Get A PSU With Lots of SATA Power",
      detail: "Computer Hardware Tips and Tutorials · 02:10",
      url: "https://youtu.be/example?t=130",
    },
    {
      kind: "video",
      title: "Corsair RM750e LABS Test Report",
      detail: "PSU Circuit · 01:05",
      url: "https://youtu.be/2YzkzKyWb6g?t=65",
    },
    {
      kind: "web",
      title: "corsair.com RM750e",
      detail: "corsair.com, Cloudflare",
      url: "https://www.corsair.com",
      blocked: true,
    },
    {
      kind: "web",
      title: "Seasonic: Focus GX-750",
      detail: "seasonic.com",
      url: "https://seasonic.com",
    },
  ],
  not_verified: [
    "SATA connector count for every candidate.",
    "MercadoLibre the region prices.",
    "Import fees at checkout (Amazon shows COP 0 on product pages).",
  ],
  folded: [
    {
      section: "Notes",
      text: "Seasonic CORE GX-750 (7 years) is not the Focus GX-750 (10 years).",
    },
  ],
};

const psuPrices: Investigation = {
  ...base,
  id: "psu-1",
  slug: "psu-12-sata-drives",
  topic_name: "PSU for 12 SATA drives",
  question: "Bang for buck: what do the 750W candidates cost on Amazon delivered to the region?",
  status: "done",
  model: "sonnet",
  at: "2026-10-09T16:02:00Z",
  duration_s: 74,
  cost_usd: 0.2,
  summary: "Corsair RM750e is cheapest of the known three at COP 289,574.",
  answer:
    "Prices as of 9 Oct 2026, amazon.com with Deliver to the region, before import fees. The Corsair RM750e is the best price for a known-good unit.",
  method_md: "Amazon's free-delivery threshold to the region is US$35 of eligible items.",
  columns: ["PSU", "Price (COP)", "Note"],
  rows: [
    {
      cells: [
        "Corsair RM750e (2025)",
        "289,574",
        "List 370,020. Renewed 233,294 plus about 66,577 delivery.",
      ],
      confidence: "high",
      note: "Product page opened.",
    },
    {
      cells: ["Corsair RM750x", "395,763", "List 434,377"],
      confidence: "high",
      note: "Product page opened.",
    },
    {
      cells: ["Seasonic CORE GX-750", "367,156", "Different from Focus GX-750"],
      confidence: "med",
      note: "7-year warranty model.",
    },
    {
      cells: ["Cooler Master MWE Gold 750 V3", "273,452", ""],
      confidence: "med",
      note: "Search card.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "Amazon.com, PSU search",
      detail: "amazon.com",
      url: "https://www.amazon.com",
    },
  ],
  not_verified: ["Import fees at checkout."],
  folded: [
    { section: "Pick", text: "Corsair RM750e, COP 289,574." },
    { section: "Prices", text: "RM750e 289,574; RM750x 395,763; CORE GX-750 367,156." },
  ],
};

// ----------------------------------------------------------------- Webcams

const camCol: Investigation = {
  ...base,
  id: "cam-1",
  slug: "best-webcams-2026",
  topic_name: "Best webcams 2026",
  question: "Which of the top webcams in the reviews ships to the region, and at what price?",
  status: "done",
  model: "sonnet",
  at: "2026-10-20T14:15:00Z",
  duration_s: 133,
  cost_usd: 0.29,
  summary: "Insta360 Link 2 is the most recommended and ships to the region from Amazon.",
  answer:
    "The Insta360 Link family is mentioned most across the five videos (10 times), then the Elgato Facecam 4K (9) and OBSBOT Tiny 3 (7). The Insta360 Link 2 ships to the region from Amazon.com.",
  method_md:
    "Ranked by mentions across the five reviewed videos. Two videos have no transcript, so they were not counted.",
  columns: ["Webcam", "Mentions", "Price (COP)"],
  rows: [
    {
      cells: ["Insta360 Link 2", "10", "about 1,080,000"],
      confidence: "med",
      note: "Amazon.com search card with the region address.",
    },
    {
      cells: ["Elgato Facecam 4K", "9", "about 1,450,000"],
      confidence: "med",
      note: "Search card.",
    },
    { cells: ["OBSBOT Tiny 3", "7", "Not captured"], confidence: "low", note: "No price read." },
    {
      cells: ["Razer Kiyo Pro Ultra", "6", "Not captured"],
      confidence: "low",
      note: "No price read.",
    },
  ],
  sources: [
    {
      kind: "video",
      title: "I Tried All the Best Webcams",
      detail: "Linus Tech Tips · 06:20",
      url: "https://youtu.be/zbogdTxiRRs?t=380",
    },
    {
      kind: "video",
      title: "Which 4K Webcam Should You Buy??",
      detail: "The Video Nerd · 04:05",
      url: "https://youtu.be/cwhiG0NsY9U?t=245",
    },
    {
      kind: "web",
      title: "Amazon.com: Insta360 Link 2",
      detail: "amazon.com",
      url: "https://www.amazon.com",
    },
  ],
  not_verified: ["Prices for OBSBOT Tiny 3 and Razer Kiyo Pro Ultra.", "Import fees at checkout."],
  folded: [
    { section: "Pick", text: "Insta360 Link 2, about COP 1,080,000 (amazon.com)." },
    { section: "Findings", text: "Link 2, Facecam 4K and Tiny 3 are the most recommended." },
  ],
};

// ------------------------------------------------------------------- Voge

const vogeRunning: Investigation = {
  ...base,
  id: "voge-2",
  slug: "voge-ds525x-vs-rivals",
  topic_name: "Voge DS525X vs rivals",
  question:
    "Compare the Voge DS525X with the 3 closest rivals sold in New York: price, warranty and service network.",
  status: "running",
  model: "opus",
  at: ago(7 * MIN + 20e3),
  duration_s: null,
  cost_usd: 0.41,
  summary: "",
  steps: [
    { text: "Searching transcripts for 'service network'…", state: "done" },
    { text: "Read 4 transcripts (Voge DS525X reviews)", state: "done" },
    { text: "Fetched vogemotos.co (price list)", state: "done" },
    { text: "Fetched kawasaki.com.co (blocked)…", state: "blocked" },
    { text: "Searching mercadolibre.com.co for 'Versys-X 300'…", state: "running" },
  ],
};

const vogeScooter: Investigation = {
  ...base,
  id: "voge-1",
  slug: "voge-ds525x-vs-rivals",
  topic_name: "Voge DS525X vs rivals",
  question: "Is the SYM ADXTG 400 at about COP 37M a fair rival to the Voge DS525X?",
  status: "done",
  model: "sonnet",
  at: ago(26 * HOUR),
  duration_s: 96,
  cost_usd: 0.22,
  summary: "No. The ADXTG 400 is a maxi-scooter; drop it from the comparison.",
  answer:
    "The SYM ADXTG 400 is a scooter, not a dual-sport motorcycle. It costs about COP 5M more than the Voge DS525X (about COP 31.99M) and has no offroad capability. Compare the DS525X against other adventure bikes instead.",
  method_md:
    "Checked three reviews and the SYM the region page. Price shown is the list price, before registration and insurance.",
  columns: ["Bike", "Type", "Price (COP)"],
  rows: [
    {
      cells: ["Voge DS525X", "Adventure / dual-sport", "31,990,000"],
      confidence: "high",
      note: "Official Voge the region price list.",
    },
    {
      cells: ["SYM ADXTG 400", "Maxi-scooter", "about 37,000,000"],
      confidence: "med",
      note: "Dealer page; promotions vary.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "Voge the region: DS525X",
      detail: "vogemotos.co",
      url: "https://example.com",
    },
    {
      kind: "web",
      title: "SYM the region: ADXTG 400",
      detail: "sym.example.com",
      url: "https://example.com",
    },
  ],
  not_verified: ["Whether the ADXTG price includes registration."],
  folded: [{ section: "Findings", text: "SYM ADXTG 400 is a scooter and not a rival; excluded." }],
};

const vogeNotes =
  "## Needs\n\n- Adventure bike in New York, around COP 32M, with a real service network.\n\n" +
  "## Prices (COP, list)\n\n- Voge DS525X: 31,990,000\n- SYM ADXTG 400 (scooter): about 37,000,000\n\n## Not verified\n\n- Warranty terms and service network outside New York.";

// ------------------------------------------------------------------ Topics

const keyboards: Seed = {
  slug: "best-keyboards",
  name: "Best keyboards",
  category: "Desk setup",
  brief:
    "Best keyboards. Spanish ISO layout, shipped to the region, 75% or full-size with a volume knob.",
  pick_card: {
    name: "Aula F75 ISO-ES",
    why: "Cheapest Spanish ISO board that ships to the region, with 4.9 stars on 222 reviews.",
    price: "COP 262,744",
    checked: "2026-11-09",
    source: "es.aliexpress.com",
    source_url: "https://es.aliexpress.com",
    confidence: "med",
    investigation_id: "kb-4",
  },
  findings: {
    agreed: [
      "Aula F75 is the best value 75% board; reviewers across 12 videos agree.",
      "Logitech MX Keys S is the safe typing choice for the office.",
    ],
    disagreed: [
      "Wooting 60HE: speed testers love it, typing reviewers find it harsh.",
      "Hall-effect boards: worth it only for gaming, say 3 of 5 channels.",
    ],
    red_flags: [
      "An AliExpress listing claims a Spanish-layout MX Keys S; the text reads auto-generated.",
      "One Amazon.com ISO-ES F75 is an aftermarket replacement listing.",
    ],
    prices: [
      {
        item: "Aula F75 ISO-ES",
        price: "COP 262,744",
        checked: "2026-11-09",
        source: "aliexpress.com",
        source_url: "https://es.aliexpress.com",
      },
      {
        item: "Aula F75 ANSI",
        price: "COP 212,346",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
      {
        item: "Logitech MX Keys S",
        price: "COP 418,288",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
      {
        item: "SteelSeries Apex Pro Mini Gen 3",
        price: "COP 530,913",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
    ],
  },
  videos_list: [
    video(
      "TcMG9FItrFw",
      "I Finally Tried The Aula F75....",
      "Hipyo Tech",
      2216108,
      "2024-07-13",
      "14:02",
      "Great feel for the price, stock stabilisers need lube.",
    ),
    video(
      "yCf2lZoRrEE",
      "$2 vs $20,000 Keyboard!",
      "Mrwhosetheboss",
      6759107,
      "2026-01-17",
      "19:48",
      "Entertainment; little buying advice.",
    ),
    video(
      "Ct2BhsQZfl8",
      "I let ChatGPT choose my new keyboard..",
      "Premfn",
      1335846,
      "2025-10-11",
      "11:20",
      "Picks the F75 too; confirms the budget case.",
    ),
    video(
      "_N7adWvQDM4",
      "ULTIMATE Key Switch Comparison",
      "randomfrankp",
      3110572,
      "2018-06-30",
      "26:15",
      "Switch primer; still accurate for linear vs tactile.",
    ),
    video(
      "-Ln9rA_usoY",
      "How to Choose the Perfect Switch For YOU!",
      "Switch and Click",
      2618409,
      "2021-04-27",
      "16:40",
      "Pick tactile if you type a lot.",
    ),
    video(
      "dqai0_nnTgs",
      "Which Mechanical Keyboard Switches are BEST? Blind Test!",
      "Linus Tech Tips",
      4994276,
      "2020-02-26",
      "15:30",
      "No transcript yet.",
      false,
    ),
  ],
  notes_md: kbNotes,
  reports: [kbAli, kbLatam, kbAmazon, kbSpain],
};

const psu: Seed = {
  slug: "psu-12-sata-drives",
  name: "PSU for 12 SATA drives",
  category: "Home server",
  brief:
    "A PSU with a lot of SATA cables to power 12 drives. Candidates: Seasonic Focus GX-750, Corsair RM750e/x, be quiet! Pure Power 12 M 750W. Bang for buck.",
  pick_card: {
    name: "Seasonic Focus GX-750",
    why: "The RM750e only has 2 SATA sockets; the GX-750 is the likelier fit, but its count is unchecked.",
    price: "COP 378,050",
    checked: "2026-10-09",
    source: "amazon.com, delivered to the region",
    source_url: "https://www.amazon.com",
    confidence: "low",
    investigation_id: "psu-3",
  },
  findings: {
    agreed: [
      "Avoid Molex-to-SATA splitters for 12 drives; stagger spin-up.",
      "Count the SATA sockets on the PSU panel photo before buying.",
    ],
    disagreed: ["Splitters: one creator says their bad rap is overblown, lab reviewers disagree."],
    red_flags: [
      "No-name 700W units around COP 120k.",
      "Only 1 of 28 videos gives SATA counts; it is a DIY PCIe-to-12xSATA board, not a buy.",
    ],
    prices: [
      {
        item: "Corsair RM750e (2025)",
        price: "COP 289,574",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
      {
        item: "Seasonic Focus GX-750",
        price: "COP 378,050",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
      {
        item: "Corsair RM750x",
        price: "COP 395,763",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
      {
        item: "Cooler Master MWE Gold 750 V3",
        price: "COP 273,452",
        checked: "2026-10-09",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
    ],
  },
  videos_list: [
    video(
      "2YzkzKyWb6g",
      "Corsair RM750e 750W Power Supply - LABS Test Report",
      "PSU Circuit",
      61430,
      "2024-05-24",
      "09:12",
      "Lab data only; no SATA connector count.",
    ),
    video(
      "QkM6yFzU5sk",
      "Seasonic Focus GX-750 Gold - Power Supply Review",
      "Tech Legend",
      68823,
      "2020-07-16",
      "12:40",
      "Solid build, quiet; cables shown but not counted.",
    ),
    video(
      "1IRX16XgAug",
      "STOP Buying BAD PSUs! Best Power Supply for PC 2025",
      "PC Builder",
      368555,
      "2025-04-12",
      "17:05",
      "General buying guide; GX series recommended.",
    ),
    video(
      "7SjQo7wrWq4",
      "Understanding all the Power Supply Connectors in your PC",
      "ThisBytesForYou",
      1304410,
      "2023-07-24",
      "11:30",
      "Explains SATA and Molex plugs; no counts.",
    ),
    video(
      "odzWwI_NjXE",
      "Corsair RM850e (2025) wiring and setup guide",
      "The Provoked Prawn",
      124525,
      "2025-11-18",
      "13:55",
      "Shows the cable bag; helps count sockets.",
    ),
  ],
  notes_md:
    "## User need\n\n- PSU to power 12 SATA drives (NAS-style). Wants bang for buck. Located in the region (COP, import fees).\n\n" +
    "## Video coverage (checked 2026-10-09)\n\n- 28 videos; almost none give SATA connector counts.\n\n" +
    "## Prices (amazon.com, COP, Deliver to the region, 2026-10-09)\n\n- Corsair RM750e (2025): 289,574\n- Corsair RM750x: 395,763\n- Seasonic CORE GX-750: 367,156\n- Seasonic Focus GX-750 (white): about 378,050\n\n" +
    "## Not verified\n\n- SATA connector count per model.\n- MercadoLibre the region prices.",
  reports: [psuPanel, psuSata, psuPrices],
};

const webcams: Seed = {
  slug: "best-webcams-2026",
  name: "Best webcams 2026",
  category: "Desk setup",
  brief: "Best webcams 2026, for work and streaming.",
  pick_card: {
    name: "Insta360 Link 2",
    why: "Most recommended across the reviews, and it ships to the region.",
    price: "COP 1,080,000",
    checked: "2026-10-20",
    source: "amazon.com, delivered to the region",
    source_url: "https://www.amazon.com",
    confidence: "med",
    investigation_id: "cam-1",
  },
  findings: {
    agreed: ["Insta360 Link 2, Elgato Facecam 4K and OBSBOT Tiny 3 lead the field."],
    disagreed: ["Whether 4K is worth it for calls; two channels say 1080p is enough."],
    red_flags: ["Two of five videos have no transcript, so mentions are undercounted."],
    prices: [
      {
        item: "Insta360 Link 2",
        price: "COP 1,080,000",
        checked: "2026-10-20",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
      {
        item: "Elgato Facecam 4K",
        price: "COP 1,450,000",
        checked: "2026-10-20",
        source: "amazon.com",
        source_url: "https://www.amazon.com",
      },
    ],
  },
  videos_list: [
    video(
      "zbogdTxiRRs",
      "I Tried All the Best Webcams",
      "Linus Tech Tips",
      1231880,
      "2026-02-12",
      "18:22",
      "Tested 16; Insta360 Link 2 Pro wins.",
    ),
    video(
      "cwhiG0NsY9U",
      "Which 4K Webcam Should You Buy??",
      "The Video Nerd",
      46079,
      "2026-05-19",
      "14:10",
      "Facecam 4K for lighting, Link for tracking.",
    ),
    video(
      "RFZz1G9xKO0",
      "Top 5 Best Webcams 2026",
      "Stream Tech Reviews",
      7607,
      "2026-06-15",
      "20:01",
      "Ranks Link 2 first, Tiny 3 second.",
    ),
    video(
      "iW9UY0zLepY",
      "Top Budget & Premium Webcams in 2026",
      "Senpai",
      48367,
      "2026-09-18",
      "09:44",
      "No transcript yet.",
      false,
    ),
    video(
      "5wRVvJJ2MGA",
      "[Top 5] Best 4K Webcams 2026",
      "Gadget Ten",
      3577,
      "2026-07-12",
      "12:30",
      "No transcript yet.",
      false,
    ),
  ],
  notes_md:
    "## Shortlist\n\n- Insta360 Link 2 (Pro)\n- Elgato Facecam 4K\n- OBSBOT Tiny 3\n- Razer Kiyo Pro Ultra\n\n## Prices (COP, amazon.com, 20 Oct 2026)\n\n- Insta360 Link 2: about 1,080,000\n- Elgato Facecam 4K: about 1,450,000\n\n## Not verified\n\n- Import fees at checkout.",
  reports: [camCol],
};

const voge: Seed = {
  slug: "voge-ds525x-vs-rivals",
  name: "Voge DS525X vs rivals",
  category: "Bikes",
  brief:
    "Voge DS525X vs rivals in the region. Budget around COP 32M, New York service, some offroad.",
  pick_card: {
    name: "Voge DS525X",
    why: "Best price for an adventure bike with a 500 cc class engine; rivals still being compared.",
    price: "COP 31,990,000",
    checked: "2026-11-14",
    source: "vogemotos.co",
    source_url: "https://example.com",
    confidence: "med",
    investigation_id: "voge-1",
  },
  findings: {
    agreed: ["Voge DS525X is the cheapest 500 cc class adventure bike on sale in the region."],
    disagreed: ["Parts and service: owners split between fine and slow."],
    red_flags: ["SYM ADXTG 400 is a scooter; it is not a rival."],
    prices: [
      {
        item: "Voge DS525X",
        price: "COP 31,990,000",
        checked: "2026-11-14",
        source: "vogemotos.co",
        source_url: "https://example.com",
      },
      {
        item: "SYM ADXTG 400 (scooter)",
        price: "COP 37,000,000",
        checked: "2026-11-14",
        source: "sym.example.com",
        source_url: "https://example.com",
      },
    ],
  },
  videos_list: [
    video(
      "v1",
      "Voge DS525X: first ride and honest review",
      "Moto Reviews CO",
      182400,
      "2026-03-04",
      "21:15",
      "Smooth engine, soft suspension on dirt.",
    ),
    video(
      "v2",
      "Voge DS525X vs Benelli TRK 502X",
      "Rutas y Motos",
      96210,
      "2026-06-22",
      "17:40",
      "Voge wins on price and weight, Benelli on dealers.",
    ),
    video(
      "v3",
      "SYM ADXTG 400: a scooter for adventure?",
      "ScooterLab",
      41230,
      "2026-08-02",
      "12:08",
      "Fun, but a scooter. Not for trails.",
    ),
    video(
      "v4",
      "10,000 km with a DS525X",
      "Ride Daily",
      22780,
      "2026-09-30",
      "15:50",
      "Few issues; service intervals every 6,000 km.",
    ),
  ],
  notes_md: vogeNotes,
  reports: [vogeRunning, vogeScooter],
};

// ---------------------------------------------------------------- Local AI vs Claude

const aiMethod = [
  "## Approach",
  "",
  "Compared three ways to get coding help: a local model on a 16 GB GPU, a local model on a 24 GB GPU, and Claude through the API. Quality is the pass rate on 40 real tasks from the user's repos; speed is tokens per second at a 4k-token prompt.",
  "",
  "```chart",
  JSON.stringify({
    type: "bar",
    title: "Task pass rate by setup",
    unit: "%",
    x: ["Qwen3 14B (16 GB)", "Qwen3 32B (24 GB)", "Claude Sonnet", "Claude Opus"],
    series: [{ name: "Pass rate", values: [42, 58, 81, 90] }],
  }),
  "```",
  "",
  "## Cost over a year",
  "",
  "Local hardware is a one-off cost plus electricity; API cost assumes 3M tokens a day. The break-even depends almost entirely on how much you use it.",
  "",
  "| Setup | Upfront (USD) | Running (USD/month) | Year 1 total | Year 3 total |",
  "| --- | --- | --- | --- | --- |",
  "| RTX 4060 Ti 16 GB | 520 | 9 | 628 | 844 |",
  "| RTX 3090 24 GB (used) | 780 | 14 | 948 | 1,284 |",
  "| Claude Sonnet API | 0 | 120 | 1,440 | 4,320 |",
  "| Claude Max subscription | 0 | 100 | 1,200 | 3,600 |",
  "",
  "```chart",
  JSON.stringify({
    type: "hbar",
    title: "Total cost after three years",
    unit: "USD",
    x: [
      "Used RTX 3090 24 GB running Qwen3 32B locally, electricity included",
      "RTX 4060 Ti 16 GB running Qwen3 14B locally, electricity included",
      "Claude Max subscription at the 5x tier",
      "Claude Sonnet through the API at 3M tokens a day",
    ],
    series: [{ name: "Three-year total", values: [1284, 844, 3600, 4320] }],
  }),
  "```",
  "",
  "## Speed and context",
  "",
  "| Setup | Tokens/s | Max context | Works offline |",
  "| --- | --- | --- | --- |",
  "| Qwen3 14B, 16 GB | 38 | 32k | Yes |",
  "| Qwen3 32B, 24 GB | 24 | 32k | Yes |",
  "| Claude Sonnet | 70 | 200k | No |",
  "",
  "Speed was steady for the local models; the API slowed during the evening peak.",
  "",
  "```chart",
  JSON.stringify({
    type: "line",
    title: "Tokens per second by prompt size",
    unit: "t/s",
    x: ["1k", "4k", "8k", "16k", "32k"],
    series: [
      { name: "Qwen3 14B (16 GB)", values: [42, 38, 31, 22, 12] },
      { name: "Qwen3 32B (24 GB)", values: [27, 24, 20, 15, 9] },
    ],
  }),
  "```",
  "",
  "### What to take from this",
  "",
  "- Local models are fine for autocomplete, summaries and private files.",
  "- Anything that needs multi-file reasoning still goes better with Claude.",
  "- Past about 32k tokens the local models slow sharply.",
].join("\n");

const aiReport: Investigation = {
  ...base,
  id: "ai-1",
  slug: "local-ai-vs-claude",
  topic_name: "Local AI vs Claude",
  question:
    "Is it worth buying a GPU to run a local coding model instead of paying for Claude? Compare quality, speed and three-year cost.",
  status: "done",
  model: "opus",
  at: "2026-11-12T10:20:00Z",
  duration_s: 412,
  cost_usd: 1.37,
  summary: "Claude wins on quality; a used 3090 only pays off for light, private use.",
  answer:
    "For serious coding work Claude is clearly better (81 to 90% of tasks passed against 42 to 58% locally). A local GPU is cheaper over three years, but only if the work stays light and private.",
  method_md: aiMethod,
  columns: ["Option", "Quality", "Speed", "Cost (3 years)", "Best for"],
  rows: [
    {
      cells: ["Claude Opus", "90% pass", "Fast", "Plan price", "Hard multi-file work"],
      confidence: "high",
      note: "Ran all 40 tasks.",
    },
    {
      cells: ["Claude Sonnet", "81% pass", "Fast", "USD 3,600 to 4,320", "Daily coding"],
      confidence: "high",
      note: "Ran all 40 tasks.",
    },
    {
      cells: [
        "Qwen3 32B local (24 GB)",
        "58% pass",
        "24 t/s",
        "USD 1,284",
        "Private files, light edits",
      ],
      confidence: "med",
      note: "Electricity is an estimate at COP 700 per kWh.",
    },
    {
      cells: [
        "Qwen3 14B local (16 GB)",
        "42% pass",
        "38 t/s",
        "USD 844",
        "Autocomplete, summaries",
      ],
      confidence: "med",
      note: "Same estimate.",
    },
  ],
  sources: [
    {
      kind: "web",
      title: "Qwen3 model card",
      detail: "huggingface.co",
      url: "https://huggingface.co/Qwen",
    },
    {
      kind: "video",
      title: "Running local LLMs on a budget",
      detail: "14:20",
      url: "https://www.youtube.com/watch?v=v1",
    },
  ],
  not_verified: [
    "Used 3090 prices in the region (only US listings checked).",
    "Anthropic plan limits may change.",
  ],
  folded: [{ section: "Findings", text: "Claude passed 81 to 90% of tasks; local 42 to 58%." }],
};

const localAi: Seed = {
  slug: "local-ai-vs-claude",
  name: "Local AI vs Claude",
  category: "Local AI",
  brief: "Whether to buy a GPU for local coding models instead of paying for Claude.",
  pick_card: null,
  findings: { agreed: [], disagreed: [], red_flags: [], prices: [] },
  videos_list: [],
  notes_md: [
    "# Local AI notes",
    "",
    "## Hardware",
    "",
    "VRAM decides everything. A 24 GB card runs a 32B model at 4-bit; 16 GB tops out near 14B.",
    "",
    "### Memory needed",
    "",
    "| Model | 4-bit | 8-bit |",
    "| --- | --- | --- |",
    "| 14B | 9 GB | 16 GB |",
    "| 32B | 20 GB | 36 GB |",
    "",
    "```chart",
    JSON.stringify({
      type: "bar",
      title: "VRAM needed at 4-bit",
      unit: "GB",
      x: ["8B", "14B", "32B", "70B"],
      series: [{ name: "VRAM", values: [5, 9, 20, 42] }],
    }),
    "```",
    "",
    "```chart",
    "{not json",
    "```",
  ].join("\n"),
  reports: [aiReport],
};

const topics: Seed[] = [voge, psu, keyboards, webcams, localAi];

const find = (slug: string) => {
  const topic = topics.find((item) => item.slug === slug);
  if (!topic) throw new Error("Research topic not found");
  return topic;
};
const latest = (topic: Seed) => topic.reports[0];
const toSummary = (topic: Seed): ResearchSummary => {
  const running = topic.reports.find((report) => report.status === "running");
  return {
    slug: topic.slug,
    name: topic.name,
    category: topic.category,
    pick: topic.pick_card ? { name: topic.pick_card.name, price: topic.pick_card.price } : null,
    videos: topic.videos_list.length,
    investigations: topic.reports.length,
    running: running ? { id: running.id, started_at: running.at } : null,
    updated_at: latest(topic).at,
  };
};
const toTopic = (topic: Seed): Research => ({
  ...toSummary(topic),
  brief: topic.brief,
  pick_card: topic.pick_card,
  findings: topic.findings,
  videos_list: topic.videos_list,
  notes_md: topic.notes_md,
  investigation_list: topic.reports.map(summaryOf),
});

/** The first field of a topic containing needle (a trimmed snippet), or null when none does. */
const matchOf = (topic: Seed, needle: string): string | null => {
  const fields = [
    topic.name,
    topic.category,
    topic.brief,
    topic.notes_md,
    topic.pick_card ? JSON.stringify(topic.pick_card) : "",
    ...topic.reports.flatMap((r) => [r.question, r.summary, r.answer, r.method_md]),
  ];
  for (const [i, field] of fields.entries()) {
    const at = field.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    if (i < 2) return ""; // name and category already show on the row
    const from = Math.max(at - 80, 0);
    const text = field
      .slice(from, at + needle.length + 100)
      .replace(/\s+/g, " ")
      .trim();
    return (from > 0 ? "…" : "") + text + (from + text.length < field.length ? "…" : "");
  }
  return null;
};

export const mockResearchApi = {
  researchList: async (q?: string): Promise<ResearchSummary[]> => {
    const needle = q?.trim().toLowerCase();
    const rows = needle ? topics.filter((topic) => matchOf(topic, needle) !== null) : topics;
    return rows
      .map((topic) => {
        const summary = toSummary(topic);
        return needle ? { ...summary, match: matchOf(topic, needle) ?? "" } : summary;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  },
  research: async (slug: string): Promise<Research> => toTopic(find(slug)),
  investigation: async (slug: string, id: string): Promise<Investigation> => {
    const report = find(slug).reports.find((item) => item.id === id);
    if (!report) throw new Error("Investigation not found");
    return report;
  },
};
