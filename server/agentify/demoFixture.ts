/**
 * DEMO MODE fixture: a fictional site bundled with the app. Demo analysis runs the real
 * analyzer on this HTML without fetching anything. Demo drafts can never be published.
 */
export const DEMO_URL = "https://demo-travel.example/";

export const DEMO_HTML = `<!doctype html><html><head>
<title>Skyline Demo Travel | Cheap flights</title>
<meta name="description" content="Fictional demo site: search flights, compare fares and book trips.">
<meta property="og:site_name" content="Skyline Demo Travel">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"TravelAgency","name":"Skyline Demo Travel"}</script>
</head><body>
<header><nav><a href="/flights">Flights</a><a href="/deals">Low fares</a><a href="/manage">Manage booking</a><a href="/status">Flight status</a><a href="/contact">Contact us</a></nav></header>
<main>
<h1>Search flights</h1>
<form action="/search" method="get">
  <label for="o">From</label><input id="o" name="origin">
  <label for="d">To</label><input id="d" name="destination">
  <label for="dd">Departure date</label><input id="dd" type="date" name="depart">
  <label for="p">Passengers</label><input id="p" type="number" name="passengers">
  <button type="submit">Search flights</button>
</form>
<h2>Compare fares across airlines</h2>
<h2>Baggage allowance and fare rules</h2>
<a class="btn" href="/book">Book now</a>
<p>Round trip and one-way flights from 200 airports. Passengers can check in online.</p>
</main></body></html>`;
