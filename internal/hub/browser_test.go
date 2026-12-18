package hub

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

func TestBrowserURLGuards(t *testing.T) {
	ctx := context.Background()
	for _, bad := range []string{
		"http://127.0.0.1:9222/json/list",
		"http://localhost:7777/api/state",
		"http://192.168.10.108:7777/",
		"http://169.254.169.254/latest/meta-data",
		"file:///etc/passwd",
		"javascript:alert(1)",
		"https://user:pw@example.com/",
		"https://www.amazon.com/gp/cart/view.html",
		"https://www.amazon.com/gp/buy/spc/handlers/display.html",
		"https://www.amazon.com/ap/signin",
		"https://www.mercadolibre.com.co/gz/checkout/buy",
		"https://myaccount.mercadolibre.com.co/purchases",
		"https://www.mercadopago.com.co/activities",
	} {
		if _, err := browserURL(ctx, bad); err == nil {
			t.Errorf("%s was allowed", bad)
		}
	}
}

func TestSplitCurrency(t *testing.T) {
	for in, want := range map[string][2]string{
		"COP 1,155,142": {"1,155,142", "COP"},
		"$429.99":       {"429.99", "USD"},
		"1.999.900":     {"1.999.900", "USD"},
		"USD$19.99":     {"19.99", "USD"},
		"CA$500":        {"500", "CAD"},
		"COP80,000":     {"80,000", "COP"},
		"€15":           {"15", "EUR"},
		"Free":          {"Free", "USD"},
	} {
		price, cur := splitCurrency(in, "USD")
		if price != want[0] || cur != want[1] {
			t.Errorf("%q: %q %q", in, price, cur)
		}
	}
}

func TestRedFlagsCatchFakeListing(t *testing.T) {
	fake := rawDetail{
		Title:  "Laptop Gamer Msi Thin 15 Rtx 4060 I5 16gb Ram 512gb Ssd",
		Seller: "Vendido por UUTREN67595COR",
		Intl:   true,
		Specs: map[string]string{
			"Marca": "Korda", "Tamaño de la pantalla": "1 \"",
			"Marca del procesador": "MediaTek", "Línea del procesador": "Core i5",
		},
	}
	flags := strings.Join(redFlags(fake), " | ")
	for _, want := range []string{"korda", "screen size", "MediaTek", "auto-generated",
		"international", "no reviews"} {
		if !strings.Contains(flags, want) {
			t.Errorf("missing %q in %s", want, flags)
		}
	}
	real := rawDetail{
		Title: "Portátil Lenovo IdeaPad Slim 3 15AMN8 Ryzen 5 16gb 512gb", Seller: "Lenovo",
		Rating: "4.9", Reviews: "66",
		Specs: map[string]string{"Marca": "Lenovo", "Tamaño de la pantalla": "15.6 \""},
	}
	if f := redFlags(real); len(f) != 0 {
		t.Errorf("real listing flagged: %v", f)
	}
}

func TestMarketSearchURLs(t *testing.T) {
	ml := site["mercadolibre"].search(searchArgs{
		Query: "Portátil 16GB", MinPrice: 1500000, MaxPrice: 2000000, Page: 2,
	})
	if ml != "https://listado.mercadolibre.com.co/port%C3%A1til-16gb_Desde_49"+
		"_PriceRange_1500000-2000000_NoIndex_True" {
		t.Errorf("ml %s", ml)
	}
	amz := site["amazon"].search(
		searchArgs{Query: "laptop 16gb", MinPrice: 300, MaxPrice: 500, Page: 1},
	)
	if amz != "https://www.amazon.com/s?k=laptop+16gb&rh=p_36%3A30000-50000" {
		t.Errorf("amazon %s", amz)
	}
	h := &Hub{}
	for _, bad := range []string{`{"site":"ebay","query":"x"}`, `{"site":"amazon","query":""}`} {
		if _, err := h.marketSearch([]byte(bad)); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
	if _, err := h.marketItem([]byte(`{"url":"https://example.com/p/1"}`)); err == nil {
		t.Error("market_item read a non-market site")
	}
}

func TestScoutNeedsLogin(t *testing.T) {
	_, srv, _ := testHub(t)
	for _, path := range []string{"/scout/", "/scout/ws", "/scout/boot.js"} {
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 401 {
			t.Errorf("%s without login: %d", path, resp.StatusCode)
		}
	}
}
