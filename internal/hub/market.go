package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Marketplace reading through the shared browser: search result cards and
// product pages from MercadoLibre Colombia and Amazon, with red flags for
// listings whose details contradict their titles (the usual fake "deals").

type marketItem struct {
	Title    string   `json:"title"`
	Price    string   `json:"price"`
	Was      string   `json:"was,omitempty"`
	Currency string   `json:"currency"`
	URL      string   `json:"url"`
	Image    string   `json:"image,omitempty"`
	Rating   string   `json:"rating,omitempty"`
	Reviews  string   `json:"reviews,omitempty"`
	Seller   string   `json:"seller,omitempty"`
	Shipping string   `json:"shipping,omitempty"`
	Location string   `json:"location,omitempty"`
	Listed   string   `json:"listed,omitempty"`
	Ad       bool     `json:"ad,omitempty"`
	Warnings []string `json:"warnings,omitempty"`
	// Set when this search ran before: a listing not in the last results, or
	// the price the last results showed when it has changed since.
	New       bool   `json:"new,omitempty"`
	PrevPrice string `json:"prev_price,omitempty"`
}

// fbPriceJS matches one Facebook price in the viewer's or the city's money:
// "COP80,000", "CA$500", "US$20", "$20", "€15", "£15", or Free.
const fbPriceJS = `(?:[A-Z]{1,3}\\$|[A-Z]{3}|[$€£¥₹])\\d[\\d.,]*|Free|FREE|Gratis`

// Facebook Marketplace works logged out: search cards are links to
// /marketplace/item/<id>/ whose text is "[Just listed] price [was] title place".
const fbSearchJS = `[...document.querySelectorAll('a[href*="/marketplace/item/"]')].map(a => {
  const lines = a.innerText.split('\n').map(l => l.trim()).filter(Boolean);
  const fresh = lines[0] === 'Just listed';
  if (fresh) lines.shift();
  const prices = [], P = new RegExp('^(?:' + "` + fbPriceJS + `" + ')+$'), G = new RegExp("` + fbPriceJS + `", 'g');
  while (lines.length > 1 && prices.length < 2 && P.test(lines[0])) prices.push(...lines.shift().match(G));
  const img = a.querySelector('img');
  const id = (a.href.match(/\/marketplace\/item\/(\d+)/) || [])[1];
  // Some sellers post without a title; the card then holds only price and place.
  return {title: lines.length > 1 ? lines[0] : '(no title)', location: lines[lines.length - 1] || '',
    url: id ? 'https://www.facebook.com/marketplace/item/' + id + '/' : '',
    price: prices[0] || '', was: prices[1] || '', image: img ? img.src : '',
    listed: fresh ? 'just listed' : '', rating: '', reviews: '', seller: '', shipping: '',
    intl: false, ad: false};
})`

// The item page body reads: title, price, category › subcategory, "Listed X
// ago in Place", Details, Condition, description, Seller details, name,
// "Joined Facebook in YEAR". Read the slice between the title and the end of
// the seller block; og tags give the clean title, description and photo.
const fbItemJS = `(() => {
  const og = p => ((document.querySelector('meta[property="og:' + p + '"]') || {}).content || '').trim();
  // Logged in, Facebook drops og:title; the tab title is "Marketplace - <title> | Facebook".
  const title = og('title') || document.title.replace(/^(\(\d+\) )?Marketplace - /, '').replace(/ \| Facebook$/, '').trim();
  const all = document.body.innerText.split('\n').map(l => l.trim()).filter(Boolean);
  const end = all.indexOf('Related searches') > 0 ? all.indexOf('Related searches') : all.length;
  // The title shows twice (header, then the description's first line): take the one followed by a price.
  const priced = l => new RegExp('^(?:' + "` + fbPriceJS + `" + ')').test(l || '');
  let i = all.findIndex((l, k) => k < end && l === title && priced(all[k + 1]));
  if (i < 0) i = Math.max(all.indexOf(title), 0);
  const lines = all.slice(i, end);
  const after = k => { const j = lines.indexOf(k); return j >= 0 ? (lines[j + 1] || '') : ''; };
  const listed = lines.find(l => /^Listed /.test(l)) || '';
  // One line can hold both prices ("COP1,700,000COP2,000,000") or a price and stock.
  const prices = lines.slice(1, 4).flatMap(l => priced(l) ? l.match(new RegExp("` + fbPriceJS + `", 'g')) : []);
  const rated = lines.find(l => /^\(\d[\d,.]*\)$/.test(l));
  const arrow = lines.indexOf('›');
  let d = lines.indexOf('Condition'); d = d >= 0 ? d + 2 : lines.indexOf('Details') + 1;
  let e = lines.findIndex(l => /Location is approximate$/.test(l) || l === 'Tags' || l === 'Seller information');
  const desc = d > 0 ? lines.slice(d, e > d ? e : d + 40).filter(l => l !== 'See more').join('\n') : '';
  return {title, sub: after('Condition'), price: prices[0] || '', was: prices[1] || '',
    image: og('image') || ((document.querySelector('img[alt^="Product photo"]') || {}).src || ''),
    seller: after('Seller details'),
    sellerInfo: lines.find(l => /^Joined Facebook in /.test(l)) || '',
    rating: lines.includes('Highly rated on Marketplace') ? 'highly rated' : '',
    reviews: rated ? rated.replace(/[()]/g, '') : '', shipping: listed, intl: false, returns: false,
    bullets: [(desc || og('description')).slice(0, 3000)].filter(Boolean),
    specs: {Category: arrow > 0 ? lines[arrow - 1] + ' › ' + lines[arrow + 1] : '',
      Listed: listed}};
})()`

const mlSearchJS = `[...document.querySelectorAll('.poly-card')].map(c => {
  const q = s => c.querySelector(s), t = s => ((q(s) || {}).innerText || '').trim();
  const img = q('img.poly-component__picture, img');
  return {title: t('.poly-component__title'),
    url: ((q('a.poly-component__title') || q('.poly-component__title a') || q('a') || {}).href || '').split('#')[0],
    price: t('.poly-price__current .andes-money-amount__fraction'),
    was: t('s .andes-money-amount__fraction'),
    image: img ? (img.getAttribute('data-src') || img.src || '') : '',
    rating: t('.poly-reviews__rating'), reviews: t('.poly-reviews__total').replace(/[()]/g, ''),
    seller: t('.poly-component__seller'), shipping: t('.poly-component__shipping'),
    intl: /Compra Internacional/i.test(c.innerText),
    ad: /Promocionado/i.test(c.innerText)};
})`

const amazonSearchJS = `[...document.querySelectorAll('div[data-component-type="s-search-result"]')].map(c => {
  const q = s => c.querySelector(s), t = s => ((q(s) || {}).innerText || '').trim();
  const a = q('a.a-link-normal[href*="/dp/"]') || q('h2 a');
  const rating = (q('.a-icon-alt') || {}).textContent || '';
  return {title: t('h2'), url: a ? a.href.split('/ref=')[0] : '',
    price: ((q('.a-price:not(.a-text-price) .a-offscreen') || {}).textContent || '').trim(),
    was: ((q('.a-text-price .a-offscreen') || {}).textContent || '').trim(),
    image: (q('img.s-image') || {}).src || '',
    rating: rating.split(' ')[0], reviews: t('a[href*="customerReviews"] span, span.s-underline-text'),
    seller: '', shipping: q('i.a-icon-prime') ? 'Prime' : t('[data-cy="delivery-recipe"]'),
    intl: false, ad: /Sponsored|Patrocinado/.test(t('.puis-sponsored-label-text, .s-label-popover-default'))};
})`

const mlItemJS = `(() => {
  const t = s => ((document.querySelector(s) || {}).innerText || '').trim();
  const specs = {};
  document.querySelectorAll('.andes-table__row, .ui-vpp-highlighted-specs__key-value').forEach(r => {
    const k = (r.querySelector('th, .ui-pdp-family--REGULAR') || {}).innerText,
      v = (r.querySelector('td, .ui-pdp-family--SEMIBOLD') || {}).innerText;
    if (k && v && !(k.trim() in specs)) specs[k.trim().replace(/:$/, '')] = v.trim();
  });
  const og = document.querySelector('meta[property="og:image"]');
  return {title: t('h1'), sub: t('.ui-pdp-header__subtitle'),
    price: t('.ui-pdp-price__second-line .andes-money-amount__fraction'),
    was: t('.ui-pdp-price__original-value .andes-money-amount__fraction'),
    image: og ? og.content : '',
    seller: t('.ui-pdp-seller__header__title') || t('.ui-seller-data-header__title') ||
      t('.ui-pdp-seller__link-trigger-button'),
    sellerInfo: t('.ui-seller-data-status') || t('.ui-pdp-seller__status-info'),
    rating: t('.ui-review-capability__rating__average'), reviews: t('.ui-review-capability__rating__label'),
    shipping: t('.ui-pdp-media__title') || t('.ui-pdp-shipping'),
    intl: /Compra Internacional/i.test(document.body.innerText),
    returns: /Devoluci[oó]n gratis/i.test(document.body.innerText),
    bullets: [...document.querySelectorAll('.ui-pdp-features li, .ui-vpp-highlighted-specs__features-list li')].map(l => l.innerText.trim()).slice(0, 12),
    specs};
})()`

const amazonItemJS = `(() => {
  const t = s => ((document.querySelector(s) || {}).innerText || '').trim();
  const specs = {};
  document.querySelectorAll('#productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr, .prodDetTable tr, #productOverview_feature_div tr').forEach(r => {
    const k = (r.querySelector('th, td:first-child') || {}).innerText, v = (r.querySelector('td:last-child') || {}).innerText;
    if (k && v && k !== v) specs[k.trim()] = v.trim();
  });
  return {title: t('#productTitle'), sub: t('#availability'),
    price: ((document.querySelector('#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-offscreen, .a-price .a-offscreen') || {}).textContent || '').trim(),
    was: ((document.querySelector('.basisPrice .a-offscreen') || {}).textContent || '').trim(),
    image: (document.querySelector('#landingImage') || {}).src || '',
    seller: t('#sellerProfileTriggerId') || t('#merchantInfo') || t('#merchant-info'),
    sellerInfo: t('#tabular-buybox'), rating: ((document.querySelector('#acrPopover') || {}).title || '').split(' ')[0],
    reviews: t('#acrCustomerReviewText'), shipping: t('#mir-layout-DELIVERY_BLOCK'),
    intl: false, returns: /FREE Returns|Devoluciones GRATIS/i.test(document.body.innerText),
    bullets: [...document.querySelectorAll('#feature-bullets li')].map(l => l.innerText.trim()).slice(0, 12),
    specs};
})()`

type rawItem struct {
	Title, URL, Price, Was, Image, Rating, Reviews, Seller, Shipping string
	Location, Listed                                                 string
	Intl, Ad                                                         bool
}

// searchArgs are the filters a search page URL can carry; MercadoLibre and
// Amazon use the query, prices and page, Facebook the query, prices, place,
// age and sort.
type searchArgs struct {
	Query    string `json:"query"`
	MinPrice int    `json:"min_price"`
	MaxPrice int    `json:"max_price"`
	Page     int    `json:"page"`
	Location string `json:"location"`
	Days     int    `json:"days_since_listed"`
	Radius   int    `json:"radius_km"`
	Newest   bool   `json:"newest"`
}

var fbPlace = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,60}$`)

var site = map[string]struct {
	currency string
	search   func(a searchArgs) string
	searchJS string
	itemJS   string
	host     *regexp.Regexp
	path     *regexp.Regexp // product page paths; nil = any
}{
	"facebook": {
		currency: "COP", // bare "$" on an item page; searches use the city's
		search: func(a searchArgs) string {
			v := url.Values{"query": {a.Query}}
			if a.MinPrice > 0 {
				v.Set("minPrice", strconv.Itoa(a.MinPrice))
			}
			if a.MaxPrice > 0 {
				v.Set("maxPrice", strconv.Itoa(a.MaxPrice))
			}
			if a.Radius > 0 {
				v.Set("radius", strconv.Itoa(a.Radius))
			}
			if a.Days > 0 {
				v.Set("daysSinceListed", strconv.Itoa(a.Days))
			}
			if a.Newest {
				v.Set("sortBy", "creation_time_descend")
			}
			return "https://www.facebook.com/marketplace/" + a.Location + "/search?" + v.Encode()
		},
		searchJS: fbSearchJS, itemJS: fbItemJS,
		host: regexp.MustCompile(`(^|\.)facebook\.com$`),
		path: regexp.MustCompile(`^/marketplace/item/\d+/?$`),
	},
	"mercadolibre": {
		currency: "COP",
		search: func(a searchArgs) string {
			q, lo, hi, page := a.Query, a.MinPrice, a.MaxPrice, a.Page
			slug := strings.Trim(regexp.MustCompile(`[^\p{L}\p{N}]+`).ReplaceAllString(
				strings.ToLower(q), "-"), "-")
			u := "https://listado.mercadolibre.com.co/" + url.PathEscape(slug)
			if page > 1 {
				u += fmt.Sprintf("_Desde_%d", (page-1)*48+1)
			}
			if lo > 0 || hi > 0 {
				u += fmt.Sprintf("_PriceRange_%d-%d", lo, max(hi, lo))
			}
			return u + "_NoIndex_True"
		},
		searchJS: mlSearchJS, itemJS: mlItemJS,
		host: regexp.MustCompile(`(^|\.)mercadolibre\.com\.co$`),
	},
	"amazon": {
		currency: "USD",
		search: func(a searchArgs) string {
			q, lo, hi, page := a.Query, a.MinPrice, a.MaxPrice, a.Page
			v := url.Values{"k": {q}}
			if lo > 0 || hi > 0 {
				v.Set("rh", fmt.Sprintf("p_36:%d-%d", lo*100, max(hi, lo)*100))
			}
			if page > 1 {
				v.Set("page", strconv.Itoa(page))
			}
			return "https://www.amazon.com/s?" + v.Encode()
		},
		searchJS: amazonSearchJS, itemJS: amazonItemJS,
		host: regexp.MustCompile(`(^|\.)amazon\.com$`),
	},
}

func browserCtx() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 4*time.Minute)
}

func (h *Hub) marketSearch(raw json.RawMessage) (any, error) {
	var a struct {
		searchArgs
		Site  string `json:"site"`
		Limit int    `json:"limit"`
		Ads   bool   `json:"include_ads"`
	}
	if err := json.Unmarshal(raw, &a); err != nil {
		return nil, err
	}
	s, ok := site[a.Site]
	if !ok {
		return nil, fmt.Errorf("site must be mercadolibre (Colombia), amazon (amazon.com) " +
			"or facebook (Facebook Marketplace)")
	}
	a.Query = strings.TrimSpace(a.Query)
	if a.Query == "" || len(a.Query) > 200 {
		return nil, fmt.Errorf("query is required (at most 200 characters)")
	}
	if a.MinPrice < 0 || a.MaxPrice < 0 {
		return nil, fmt.Errorf("prices can't be negative")
	}
	a.Page = min(max(a.Page, 1), 5)
	if a.Limit <= 0 || a.Limit > 48 {
		a.Limit = 20
	}
	scrolls := 5 + rand.IntN(4)
	if a.Site == "facebook" {
		a.Location = strings.ToLower(strings.TrimSpace(a.Location))
		if a.Location == "" {
			a.Location = "newyork"
		}
		// Facebook ignores coordinates and centres each city on its own point; 50 km
		// around the default city reaches nearby towns.
		if a.Radius == 0 {
			a.Radius = 50
		}
		if a.Radius < 1 || a.Radius > 500 {
			return nil, fmt.Errorf("radius_km must be 1-500")
		}
		if !fbPlace.MatchString(a.Location) {
			return nil, fmt.Errorf("location is a Facebook Marketplace city slug such as " +
				"newyork or toronto")
		}
		if a.Days != 0 && a.Days != 1 && a.Days != 7 && a.Days != 30 {
			return nil, fmt.Errorf("days_since_listed must be 1, 7 or 30")
		}
		// No pages: Facebook loads more cards as you scroll.
		scrolls += 3 * (a.Page - 1)
	}
	ctx, cancel := browserCtx()
	defer cancel()
	target := s.search(a.searchArgs)
	var items []rawItem
	err := h.visit(ctx, target, scrolls, func(c *cdpConn) error {
		if a.Site == "facebook" {
			// A city Facebook doesn't know redirects to a generic search near
			// San Francisco instead of failing.
			var path string
			if err := c.eval(ctx, "location.pathname", &path); err != nil {
				return err
			}
			if !strings.HasPrefix(path, "/marketplace/"+a.Location+"/") {
				return fmt.Errorf("Facebook doesn't know the city %q (it fell back to "+
					"another place); use its Marketplace city name such as newyork or toronto",
					a.Location)
			}
		}
		return c.eval(ctx, s.searchJS, &items)
	})
	if err != nil {
		return nil, err
	}
	// Keep every card the page showed: the change tracking compares the whole
	// page, because Facebook reshuffles cards between loads and a top-N cut
	// would report the shuffle as new and vanished listings.
	all := []marketItem{}
	skipped := 0
	fallback := s.currency
	if a.Site == "facebook" {
		fallback = fbFallbackCurrency(a.Location, items)
	}
	for _, it := range items {
		if it.Title == "" || it.URL == "" || it.Price == "" {
			continue
		}
		if it.Ad && !a.Ads {
			skipped++
			continue
		}
		price, currency := splitCurrency(it.Price, fallback)
		was, _ := splitCurrency(it.Was, fallback)
		m := marketItem{
			Title: it.Title, Price: price, Was: was, Currency: currency, URL: it.URL,
			Image: it.Image, Rating: it.Rating, Reviews: it.Reviews, Seller: it.Seller,
			Shipping: strings.Join(strings.Fields(it.Shipping), " "), Ad: it.Ad,
			Location: it.Location, Listed: it.Listed,
		}
		if it.Intl {
			m.Warnings = append(m.Warnings, "international purchase")
		}
		if a.Site == "facebook" && placeholderPrice(price, currency) {
			m.Warnings = append(m.Warnings, "placeholder price (real price not shown)")
		}
		if strings.HasPrefix(m.Image, "data:") {
			m.Image = ""
		}
		all = append(all, m)
	}
	reply := map[string]any{
		"site": a.Site, "query": a.Query, "page": a.Page, "url": target,
		"note": "Card prices can differ from the product page; check finalists with market_item. " +
			"Show results to the user as a products block (see the tool description).",
	}
	if skipped > 0 {
		reply["ads_skipped"] = skipped
	}
	if a.Page == 1 {
		key := strings.ToLower(strings.Join([]string{a.Site, a.Location,
			strconv.Itoa(a.Radius), a.Query,
			strconv.Itoa(a.MinPrice), strconv.Itoa(a.MaxPrice), strconv.Itoa(a.Days)}, "|"))
		if err := h.compareSeen(key, all, reply); err != nil {
			reply["changes_error"] = err.Error()
		}
	}
	out := all[:min(len(all), a.Limit)]
	reply["results"] = out
	if len(all) > len(out) {
		reply["more_on_page"] = len(all) - len(out)
	}
	return reply, nil
}

type rawDetail struct {
	Title, Sub, Price, Was, Image, Seller, SellerInfo, Rating, Reviews, Shipping string
	Intl, Returns                                                                bool
	Bullets                                                                      []string
	Specs                                                                        map[string]string
}

func (h *Hub) marketItem(raw json.RawMessage) (any, error) {
	var a struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(raw, &a); err != nil {
		return nil, err
	}
	u, err := url.Parse(strings.TrimSpace(a.URL))
	if err != nil {
		return nil, fmt.Errorf("bad url")
	}
	name := ""
	for k, s := range site {
		if s.host.MatchString(strings.ToLower(u.Hostname())) &&
			(s.path == nil || s.path.MatchString(u.Path)) {
			name = k
		}
	}
	if name == "" {
		return nil, fmt.Errorf("market_item reads mercadolibre.com.co, amazon.com and " +
			"facebook.com/marketplace/item product pages; use web_fetch for other sites")
	}
	s := site[name]
	if name == "facebook" {
		u = &url.URL{Scheme: "https", Host: "www.facebook.com", Path: u.Path}
	}
	ctx, cancel := browserCtx()
	defer cancel()
	var d rawDetail
	err = h.visit(ctx, u.String(), 3+rand.IntN(4), func(c *cdpConn) error {
		return c.eval(ctx, s.itemJS, &d)
	})
	if err != nil {
		return nil, err
	}
	if d.Title == "" {
		return nil, fmt.Errorf("that page doesn't look like a product page")
	}
	price, currency := splitCurrency(d.Price, s.currency)
	was, _ := splitCurrency(d.Was, s.currency)
	item := marketItem{
		Title: d.Title, Price: price, Was: was, Currency: currency, URL: u.String(),
		Image: d.Image, Rating: d.Rating, Reviews: d.Reviews, Seller: d.Seller,
		Shipping: strings.Join(strings.Fields(d.Shipping), " "),
	}
	if name == "facebook" {
		item.Listed = d.Shipping
		item.Shipping = ""
		item.Warnings = fbFlags(d, price, currency, time.Now().Year())
		return map[string]any{
			"site": name, "item": item, "condition": d.Sub, "seller_info": d.SellerInfo,
			"description": strings.Join(d.Bullets, "\n"), "category": d.Specs["Category"],
			"note": "Facebook sellers have no ratings: judge by the description, photos, " +
				"price against similar listings and how long the seller has had Facebook.",
		}, nil
	}
	item.Warnings = redFlags(d)
	return map[string]any{
		"site": name, "item": item, "condition": d.Sub, "seller_info": d.SellerInfo,
		"free_returns": d.Returns, "highlights": d.Bullets, "specs": d.Specs,
	}, nil
}

var currencyPrefix = regexp.MustCompile(`^([A-Z]{0,3})\s*([$€£¥₹]?)\s*(\d.*)$`)

// currencySymbol maps the short prefixes Facebook and Amazon print to codes.
var currencySymbol = map[string]string{
	"CA$": "CAD", "C$": "CAD", "US$": "USD", "A$": "AUD", "AU$": "AUD", "MX$": "MXN",
	"R$": "BRL", "NZ$": "NZD", "HK$": "HKD", "S$": "SGD", "€": "EUR", "£": "GBP",
	"¥": "JPY", "₹": "INR",
}

// splitCurrency reads a localized price: Amazon shows "COP 1,155,142" to a
// local visitor and "$429.99" otherwise; MercadoLibre shows bare COP;
// Facebook shows "COP80,000" or "CA$500" by the listing's country.
func splitCurrency(price, fallback string) (string, string) {
	price = strings.TrimSpace(price)
	m := currencyPrefix.FindStringSubmatch(price)
	if m == nil {
		return strings.TrimPrefix(price, "$"), fallback
	}
	if len(m[1]) == 3 {
		return m[3], m[1]
	}
	if code, ok := currencySymbol[m[1]+m[2]]; ok {
		return m[3], code
	}
	return m[3], fallback
}

// fbCityCurrency is the money a Facebook city lists in, for bare "$" prices.
var fbCityCurrency = map[string]string{
	"bogota": "COP", "medellin": "COP", "cali": "COP", "barranquilla": "COP",
	"cartagena": "COP", "bucaramanga": "COP", "pereira": "COP", "manizales": "COP",
	"newyork": "USD", "toronto": "CAD", "vancouver": "CAD", "montreal": "CAD", "calgary": "CAD",
	"ottawa": "CAD", "edmonton": "CAD", "winnipeg": "CAD", "mississauga": "CAD",
	"hamilton": "CAD", "quebec": "CAD", "halifax": "CAD",
	"mexicocity": "MXN", "guadalajara": "MXN", "monterrey": "MXN",
	"london": "GBP", "madrid": "EUR", "barcelona": "EUR", "paris": "EUR", "berlin": "EUR",
}

// fbFallbackCurrency picks the currency for bare "$" cards: the city's, else
// the one most explicitly priced cards on the page show, else USD.
func fbFallbackCurrency(location string, items []rawItem) string {
	if c, ok := fbCityCurrency[location]; ok {
		return c
	}
	count := map[string]int{}
	best := ""
	for _, it := range items {
		if _, c := splitCurrency(it.Price, ""); c != "" {
			count[c]++
			if count[c] > count[best] {
				best = c
			}
		}
	}
	if best == "" {
		return "USD"
	}
	return best
}

var (
	randomSeller = regexp.MustCompile(`^(Vendido por )?[A-Z0-9]{10,}$`)
	screenInches = regexp.MustCompile(`([\d.,]+)\s*("|pulgadas|in)`)
	knownBrands  = []string{
		"lenovo", "hp", "asus", "acer", "dell", "msi", "apple", "samsung", "huawei",
		"lg", "microsoft", "gigabyte", "razer", "xiaomi", "toshiba", "sony",
	}
)

// redFlags marks listings whose own details contradict the title: generic
// brand, impossible specs, mismatched processor, an anonymous seller.
func redFlags(d rawDetail) []string {
	flags := []string{}
	spec := func(keys ...string) string {
		for k, v := range d.Specs {
			for _, want := range keys {
				if strings.EqualFold(strings.TrimSpace(k), want) {
					return v
				}
			}
		}
		return ""
	}
	title := strings.ToLower(d.Title)
	brand := strings.ToLower(spec("Marca", "Brand"))
	if brand == "generic" || brand == "genérico" || brand == "universal version" {
		flags = append(flags, "spec sheet says the brand is \""+spec("Marca", "Brand")+"\"")
	}
	for _, b := range knownBrands {
		if strings.Contains(" "+title+" ", " "+b+" ") && brand != "" &&
			!strings.Contains(brand, b) {
			flags = append(flags, "title says "+b+" but the spec brand is \""+brand+"\"")
			break
		}
	}
	if m := screenInches.FindStringSubmatch(spec("Tamaño de la pantalla", "Screen Size",
		"Standing screen display size")); m != nil {
		if v, err := strconv.ParseFloat(strings.ReplaceAll(m[1], ",", "."), 64); err == nil &&
			v < 7 {
			flags = append(flags, fmt.Sprintf("spec screen size is %s\"", m[1]))
		}
	}
	cpuBrand := strings.ToLower(spec("Marca del procesador", "CPU Manufacturer"))
	cpuLine := strings.ToLower(spec("Línea del procesador", "CPU Model") + " " +
		spec("Modelo del procesador"))
	if cpuBrand == "mediatek" &&
		(strings.Contains(cpuLine, "core") || strings.Contains(cpuLine, "ryzen")) {
		flags = append(flags, "processor brand MediaTek with an Intel/AMD model")
	}
	if strings.Contains(title, "rtx") &&
		!strings.Contains(strings.ToLower(fmt.Sprint(d.Specs)), "rtx") &&
		len(d.Specs) > 5 {
		flags = append(flags, "title mentions RTX but the specs don't")
	}
	if randomSeller.MatchString(strings.TrimSpace(d.Seller)) {
		flags = append(flags, "seller name looks auto-generated")
	}
	if d.Intl {
		flags = append(flags, "international purchase (longer shipping, harder returns)")
	}
	if d.Rating == "" && d.Reviews == "" {
		flags = append(flags, "no reviews")
	}
	return flags
}
