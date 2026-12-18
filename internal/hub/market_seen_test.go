package hub

import (
	"strings"
	"testing"
)

func TestFacebookSearchURL(t *testing.T) {
	got := site["facebook"].search(searchArgs{
		Query: "bicicleta", MinPrice: 100000, MaxPrice: 500000, Location: "newyork",
		Radius: 50, Days: 7, Newest: true,
	})
	want := "https://www.facebook.com/marketplace/newyork/search?daysSinceListed=7" +
		"&maxPrice=500000&minPrice=100000&query=bicicleta&radius=50&sortBy=creation_time_descend"
	if got != want {
		t.Errorf("got %s", got)
	}
	h := &Hub{}
	for _, bad := range []string{
		`{"site":"facebook","query":"x","location":"../groups"}`,
		`{"site":"facebook","query":"x","days_since_listed":3}`,
		`{"site":"facebook","query":"x","radius_km":900}`,
	} {
		if _, err := h.marketSearch([]byte(bad)); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
	for _, bad := range []string{
		"https://www.facebook.com/groups/123/",
		"https://www.facebook.com/marketplace/you/selling",
	} {
		if _, err := h.marketItem([]byte(`{"url":"` + bad + `"}`)); err == nil ||
			!strings.Contains(err.Error(), "market_item reads") {
			t.Errorf("%s: %v", bad, err)
		}
	}
}

func TestFacebookFlags(t *testing.T) {
	for p, want := range map[string]bool{
		"120": true, "1,234": true, "1,111,111": true, "111,111,111": true,
		"1,000,000": false, "150,000": false, "Free": false, "0": false,
	} {
		if placeholderPrice(p, "COP") != want {
			t.Errorf("%s: want %v", p, want)
		}
	}
	if placeholderPrice("120", "USD") {
		t.Error("USD 120 flagged")
	}
	d := rawDetail{SellerInfo: "Joined Facebook in 2026"}
	f := strings.Join(fbFlags(d, "1,234", "COP", 2026), "; ")
	for _, want := range []string{"joined Facebook in 2026", "placeholder", "no description"} {
		if !strings.Contains(f, want) {
			t.Errorf("missing %q in %s", want, f)
		}
	}
	ok := rawDetail{SellerInfo: "Joined Facebook in 2009", Bullets: []string{"Nueva"}}
	if f := fbFlags(ok, "150,000", "COP", 2026); len(f) != 0 {
		t.Errorf("good listing flagged: %v", f)
	}
}

func TestMarketSeenChanges(t *testing.T) {
	h, _, _ := testHub(t)
	item := func(id, price string) marketItem {
		return marketItem{Title: "Bici " + id, Price: price, Currency: "COP",
			URL: "https://www.facebook.com/marketplace/item/" + id + "/"}
	}
	first := map[string]any{}
	if err := h.compareSeen("k", []marketItem{item("1", "100"), item("2", "200")}, first); err != nil {
		t.Fatal(err)
	}
	if _, ok := first["changes"].(string); !ok {
		t.Fatalf("first run: %v", first)
	}
	out := []marketItem{item("1", "90"), item("3", "300")}
	second := map[string]any{}
	if err := h.compareSeen("k", out, second); err != nil {
		t.Fatal(err)
	}
	c := second["changes"].(map[string]any)
	if c["new"] != 1 || c["price_changed"] != 1 || out[0].PrevPrice != "100" || !out[1].New {
		t.Fatalf("changes %v items %+v", c, out)
	}
	gone := c["no_longer_showing"].([]map[string]string)
	if len(gone) != 1 || gone[0]["title"] != "Bici 2" {
		t.Errorf("gone %v", gone)
	}
	// An item missing for two runs is reported only the first time.
	third := map[string]any{}
	if err := h.compareSeen("k", out, third); err != nil {
		t.Fatal(err)
	}
	if g := third["changes"].(map[string]any)["no_longer_showing"].([]map[string]string); len(
		g,
	) != 0 {
		t.Errorf("third gone %v", g)
	}
}
