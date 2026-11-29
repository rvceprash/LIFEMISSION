import type { AgentCapability, CapabilityEvidence, CapabilityMode, EvidenceType, PageEvidence } from "../../shared/agentify";

/**
 * Deterministic capability discovery from structured page evidence.
 * Capability ids come from a fixed semantic taxonomy — never from the domain name —
 * and every capability carries the evidence that triggered it. Website text is matched
 * as data only; it can never add a capability outside this taxonomy or change a mode.
 */

type Vertical = "travel" | "hospitality" | "retail" | "food" | "services" | "general";

interface Trigger {
  types: EvidenceType[];
  pattern: RegExp;
}

interface CapabilityRule {
  id: string;
  name: string;
  description: string;
  mode: CapabilityMode;
  vertical: Vertical;
  triggers: Trigger[];
}

const WEIGHT: Record<EvidenceType, number> = {
  form: 0.9,
  "structured-data": 0.85,
  button: 0.75,
  navigation: 0.6,
  link: 0.55,
  heading: 0.5,
  meta: 0.45,
  text: 0.35,
  description: 0.35,
};

const ACTIONABLE: EvidenceType[] = ["form", "button", "navigation", "link", "heading"];
const ANY: EvidenceType[] = ["form", "button", "navigation", "link", "heading", "structured-data", "meta", "text", "description"];
const t = (types: EvidenceType[], pattern: RegExp): Trigger => ({ types, pattern });

const VERTICAL_KEYWORDS: Record<Exclude<Vertical, "general">, { words: RegExp; ld: RegExp }> = {
  travel: { words: /\b(flights?|airlines?|airports?|airfares?|fares?|one[- ]way|round[- ]trip|passengers?|departures?|layovers?|boarding)\b/i, ld: /^(Flight|Airline|Airport|FlightReservation|TravelAgency)$/i },
  hospitality: { words: /\b(hotels?|rooms?|suites?|check[- ]?in|check[- ]?out|guests?|nights?|resorts?|guesthouses?|lodging|inns?|stays?)\b/i, ld: /^(Hotel|LodgingBusiness|Resort|BedAndBreakfast|Hostel|Motel|HotelRoom|LodgingReservation)$/i },
  retail: { words: /\b(shop|products?|cart|basket|bag|checkout|add to cart|shipping|collections?|catalog(ue)?|sale|in stock)\b/i, ld: /^(Product|Offer|AggregateOffer|Store|OnlineStore|ItemList|ProductGroup)$/i },
  // "menu" alone is not food evidence: most sites have a navigation "Menu" button.
  food: { words: /\b(our menu|food menu|lunch menu|dinner menu|restaurants?|pizza|delivery|takeout|take-out|dine|dining|cuisine|bakery|caf[eé]|brunch|dishes|entrees?|appetizers?)\b/i, ld: /^(Restaurant|FoodEstablishment|Bakery|CafeOrCoffeeShop|Menu|FastFoodRestaurant|Pizzeria)$/i },
  services: { words: /\b(appointments?|consultations?|clinic|salon|services|schedule|therapy|treatments?|sessions?)\b/i, ld: /^(Service|ProfessionalService|MedicalBusiness|HealthAndBeautyBusiness|LegalService|HomeAndConstructionBusiness)$/i },
};

export const CAPABILITY_RULES: CapabilityRule[] = [
  // ---- Travel ----
  { id: "travel.flight.search", name: "Flight search", description: "Search available flights between airports or cities for given dates.", mode: "read", vertical: "travel",
    triggers: [
      t(["form"], /(?=.*\b(from|origin|leaving|depart(ure|ing)?( city| airport)?)\b)(?=.*\b(to|destination|going to|arriv(al|ing))\b)/i),
      t(ACTIONABLE, /\b(search|find) (cheap )?flights?\b/i),
      t(["structured-data"], /^Flight$/i),
      t(["text", "meta", "description"], /\bsearch (for )?flights?\b/i),
    ] },
  { id: "travel.flight.compare", name: "Fare comparison", description: "Compare flight fares, prices or options.", mode: "read", vertical: "travel",
    triggers: [t(ACTIONABLE, /\b(compare (flights?|fares?|prices?)|fare calendar|low(est)? fares?|cheap(est)? flights?)\b/i), t(["text", "meta", "description"], /\bcompare (flights?|fares?|prices?)\b/i)] },
  { id: "travel.flight.details", name: "Flight details", description: "Look up details for a flight, such as baggage, fare rules or schedule.", mode: "read", vertical: "travel",
    triggers: [t(ACTIONABLE, /\b(flight (details|info(rmation)?)|baggage( allowance| policy)?|fare rules|flight schedules?|timetables?)\b/i)] },
  { id: "travel.flight.status", name: "Flight status", description: "Check the status of a flight, arrivals or departures.", mode: "read", vertical: "travel",
    triggers: [t(ACTIONABLE, /\b(flight status|arrivals and departures|departures board|track (a|your) flight)\b/i)] },
  { id: "travel.flight.book", name: "Book flight", description: "Book and pay for a flight. Commits money and creates a reservation.", mode: "transaction", vertical: "travel",
    triggers: [
      t(ACTIONABLE, /\b(book (a |your |the )?(flights?|tickets?|trip)|book now|buy tickets?|purchase tickets?|reserve (a )?seat|checkout)\b/i),
      t(["structured-data"], /^FlightReservation$/i),
      t(["description"], /\bbook(ing)? (flights?|tickets?)\b/i),
    ] },
  { id: "travel.booking.manage", name: "Manage booking", description: "Change, cancel or check in for an existing travel booking.", mode: "action", vertical: "travel",
    triggers: [t(ACTIONABLE, /\b(manage (my |your )?(booking|trip|reservation)|online check[- ]?in|change (my |your )?flight|cancel (my |your )?(booking|flight))\b/i)] },

  // ---- Hospitality ----
  { id: "hospitality.room.search", name: "Room search", description: "Search rooms for given dates and number of guests.", mode: "read", vertical: "hospitality",
    triggers: [
      t(["form"], /(?=.*\bcheck[- ]?in\b)(?=.*\bcheck[- ]?out\b)/i),
      t(ACTIONABLE, /\b(find (a )?rooms?|our rooms|rooms (&|and) suites|search rooms|accommodations?)\b/i),
      t(["structured-data"], /^(HotelRoom|Suite)$/i),
    ] },
  { id: "hospitality.availability.check", name: "Availability check", description: "Check room availability and rates for given dates.", mode: "read", vertical: "hospitality",
    triggers: [t(ACTIONABLE, /\b(check availability|availability|see rates|view rates)\b/i), t(["form"], /\b(guests?|adults?)\b.*\b(check[- ]?in|arrival)\b|\b(check[- ]?in|arrival)\b.*\b(guests?|adults?)\b/i)] },
  { id: "hospitality.reservation.create", name: "Reserve a stay", description: "Book and confirm a stay. Commits money and creates a reservation.", mode: "transaction", vertical: "hospitality",
    triggers: [
      t(ACTIONABLE, /\b(book (now|your stay|a room|direct)|reserve (now|a room|your stay)|make a reservation)\b/i),
      t(["structured-data"], /^LodgingReservation$/i),
      t(["description"], /\b(book|reserve)\b.*\b(rooms?|stays?)\b/i),
    ] },

  // ---- Retail ----
  { id: "retail.product.search", name: "Product search", description: "Search the product catalog.", mode: "read", vertical: "retail",
    triggers: [t(["form"], /\b(search|q)\b.*\(search\)|\bsearch (products|the store|our store|catalog)\b|\(search\)/i), t(ACTIONABLE, /\bsearch (products|the store|our store|catalog)\b/i)] },
  { id: "retail.product.browse", name: "Product catalog", description: "Browse products, categories and prices.", mode: "read", vertical: "retail",
    triggers: [t(["structured-data"], /^(Product|Offer|AggregateOffer|ItemList|ProductGroup)$/i), t(["navigation", "link", "heading"], /\b(shop( all| now)?|products|collections?|catalog(ue)?|new arrivals|best sellers)\b/i)] },
  { id: "retail.inventory.check", name: "Stock check", description: "Check whether a product is in stock or available in a store.", mode: "read", vertical: "retail",
    triggers: [t(ACTIONABLE, /\b(in stock|check (stock|availability)|find (it )?in (a )?store|pick ?up in store)\b/i)] },
  { id: "retail.cart.add", name: "Add to cart", description: "Add a product to the shopping cart.", mode: "action", vertical: "retail",
    triggers: [t(ACTIONABLE, /\badd to (cart|bag|basket)\b/i)] },
  { id: "retail.order.create", name: "Place order", description: "Check out and place an order. Commits money.", mode: "transaction", vertical: "retail",
    triggers: [t(ACTIONABLE, /\b(checkout|check out|place (your )?order|buy now|complete purchase)\b/i), t(["description"], /\b(place|create) (an )?orders?\b|\bbuy\b/i)] },
  { id: "retail.order.track", name: "Order tracking", description: "Track an existing order.", mode: "read", vertical: "retail",
    triggers: [t(ACTIONABLE, /\b(track (my |your |an )?order|order status|where is my order)\b/i)] },

  // ---- Food ----
  { id: "food.menu.browse", name: "Menu", description: "Browse the menu, dishes and prices.", mode: "read", vertical: "food",
    triggers: [t(["navigation", "link", "heading", "button"], /\b(menus?|our menu|food menu|drinks)\b/i), t(["structured-data"], /^(Menu|MenuItem|MenuSection)$/i), t(["description"], /\b(browse|see|view) (the )?(menu|products)\b/i)] },
  { id: "food.order.create", name: "Order food", description: "Place a food order for pickup or delivery. Commits money.", mode: "transaction", vertical: "food",
    triggers: [t(ACTIONABLE, /\b(order (online|now|food|delivery|pick ?up|ahead)|start (your |an )?order)\b/i), t(["description"], /\b(place|create) (an )?orders?\b/i)] },
  { id: "food.table.reserve", name: "Table reservation", description: "Reserve a table. Creates a reservation with the business.", mode: "action", vertical: "food",
    triggers: [t(ACTIONABLE, /\b(reserve a table|book a table|table reservations?|reservations)\b/i)] },

  // ---- Services / appointments ----
  { id: "services.catalog.browse", name: "Services catalog", description: "Browse the services offered and their prices.", mode: "read", vertical: "services",
    triggers: [t(["navigation", "link", "heading"], /\b(our services|services|treatments|pricing)\b/i), t(["structured-data"], /^(Service|ProfessionalService|Offer)$/i)] },
  { id: "calendar.appointment.create", name: "Book appointment", description: "Book an appointment or consultation. Creates a calendar entry with the business.", mode: "action", vertical: "general",
    triggers: [t(ACTIONABLE, /\b(book (an |your )?(appointment|consultation|visit|session|call)|schedule (an? |your )?(appointment|consultation|visit|call|demo)|request (an )?appointment)\b/i), t(["description"], /\b(book|schedule) (an )?appointments?\b/i)] },

  // ---- General ----
  { id: "business.quote.request", name: "Request a quote", description: "Send a quote or estimate request to the business.", mode: "action", vertical: "general",
    triggers: [t(ACTIONABLE, /\b(request a quote|get a (free )?quote|free (estimate|quote)|request (an )?estimate)\b/i), t(["description"], /\bquotes?\b/i)] },
  { id: "business.contact.request", name: "Contact the business", description: "Send a message to the business through its contact form.", mode: "action", vertical: "general",
    triggers: [t(["form"], /(?=.*\b(e-?mail)\b)(?=.*\b(message|comments?|enquiry|inquiry|how can we help)\b)/i), t(["navigation", "link", "button"], /\b(contact( us)?|get in touch)\b/i)] },
  { id: "business.info.hours", name: "Opening hours", description: "Look up the business's opening hours.", mode: "read", vertical: "general",
    triggers: [t(ANY.filter((x) => x !== "description"), /\b(opening hours|hours of operation|store hours|business hours|open (daily|today|mon(day)?))\b/i), t(["description"], /\bhours\b/i)] },
  { id: "business.info.location", name: "Locations & directions", description: "Find locations, addresses and directions.", mode: "read", vertical: "general",
    triggers: [t(["navigation", "link", "heading", "button"], /\b(locations?|directions|find us|store locator|visit us)\b/i)] },
  { id: "site.content.search", name: "Site search", description: "Search the website's content.", mode: "read", vertical: "general",
    triggers: [t(["form"], /\((search)\)|\bsearch\b/i)] },
];

interface EvidenceItem extends CapabilityEvidence {
  haystack: string;
}

/** Flattens page evidence (plus the owner's description) into typed evidence items. */
export function evidenceItems(page: PageEvidence, businessDescription: string): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  const push = (type: EvidenceType, text: string, source?: string, haystack = text) => {
    if (text) items.push({ type, text: text.slice(0, 160), source, haystack });
  };
  for (const f of page.forms) {
    const label = f.submit || f.fields.slice(0, 3).join(", ") || "form";
    push("form", `${label} form${f.fields.length ? ` (fields: ${f.fields.slice(0, 6).join(", ")})` : ""}`, f.source, `${f.submit} ${f.fields.join(" ")}`);
  }
  page.buttons.forEach((b) => push("button", b));
  page.navigation.forEach((n) => push("navigation", n));
  page.links.forEach((l) => push("link", l.text, l.path));
  page.headings.forEach((h) => push("heading", h));
  page.structuredData.forEach((d) => push("structured-data", d.name ? `${d.type}: ${d.name}` : d.type, undefined, d.type));
  push("meta", [page.pageTitle, page.description].filter(Boolean).join(" — "));
  push("text", page.textSample);
  if (businessDescription.trim()) push("description", businessDescription.trim().slice(0, 500));
  return items;
}

/** Industries the site's own evidence supports (the owner's description alone cannot add one). */
export function detectVerticals(items: EvidenceItem[], page: PageEvidence): Set<Vertical> {
  const scores = new Map<Vertical, number>();
  for (const [v, { words, ld }] of Object.entries(VERTICAL_KEYWORDS) as [Exclude<Vertical, "general">, (typeof VERTICAL_KEYWORDS)["travel"]][]) {
    let s = 0;
    for (const it of items) if (it.type !== "description" && words.test(it.haystack)) s += 1;
    for (const d of page.structuredData) if (ld.test(d.type)) s += 3;
    scores.set(v, s);
  }
  const top = Math.max(0, ...scores.values());
  const out = new Set<Vertical>(["general"]);
  for (const [v, s] of scores) if (s >= 3 && s >= top * 0.25) out.add(v);
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function discoverCapabilities(page: PageEvidence, businessDescription = ""): AgentCapability[] {
  const items = evidenceItems(page, businessDescription);
  const verticals = detectVerticals(items, page);
  const caps: AgentCapability[] = [];

  for (const rule of CAPABILITY_RULES) {
    if (!verticals.has(rule.vertical)) continue;
    const hits: EvidenceItem[] = [];
    for (const it of items) {
      if (rule.triggers.some((tr) => tr.types.includes(it.type) && tr.pattern.test(it.haystack))) {
        if (!hits.some((h) => h.type === it.type && h.text === it.text)) hits.push(it);
      }
    }
    if (!hits.length) continue;
    hits.sort((a, b) => WEIGHT[b.type] - WEIGHT[a.type]);
    const siteHits = hits.filter((h) => h.type !== "description");
    let confidence = 1 - hits.slice(0, 5).reduce((p, h) => p * (1 - WEIGHT[h.type]), 1);
    // Evidence only from the owner's description is never high confidence.
    if (!siteHits.length) confidence = Math.min(confidence, 0.45);
    confidence = round2(Math.min(confidence, 0.97));
    if (confidence < 0.3) continue;

    caps.push({
      id: rule.id,
      name: rule.name,
      description: rule.description,
      mode: rule.mode,
      confidence,
      evidence: hits.slice(0, 4).map(({ type, text, source }) => ({ type, text, ...(source ? { source } : {}) })),
      requiresApproval: rule.mode !== "read",
      // A public website we do not control has no approved execution mechanism.
      executable: false,
      readiness: "detected",
      accepted: confidence >= 0.6,
    });
  }

  // Generic site search is redundant when a domain-specific search exists.
  const hasSpecificSearch = caps.some((c) => /\.(search)$/.test(c.id) && c.id !== "site.content.search");
  return caps.filter((c) => !(hasSpecificSearch && c.id === "site.content.search"));
}

/** Classification is a property of the taxonomy, not of website text or user edits. */
export function ruleFor(id: string): CapabilityRule | undefined {
  return CAPABILITY_RULES.find((r) => r.id === id);
}
