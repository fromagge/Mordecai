package hub

import "testing"

func TestShoppingAPI(t *testing.T) {
	_, call := researchSetup(t)
	var item ShoppingItem
	call("POST", "/api/shopping", map[string]string{"text": " Tent ", "note": "https://x.co"}, 200, &item)
	if item.Text != "Tent" || item.Done || item.ID == 0 {
		t.Fatalf("added %+v", item)
	}
	call("POST", "/api/shopping", map[string]string{"text": "  "}, 400, nil)
	var second ShoppingItem
	call("POST", "/api/shopping", map[string]string{"text": "Sleeping bag"}, 200, &second)
	call("PATCH", "/api/shopping/"+itoa(item.ID), map[string]any{"done": true}, 200, &item)
	if !item.Done || item.Note != "https://x.co" {
		t.Fatalf("patched %+v", item)
	}
	var list []ShoppingItem
	call("GET", "/api/shopping", nil, 200, &list)
	if len(list) != 2 || list[0].ID != second.ID || !list[1].Done {
		t.Fatalf("list order (open first) %+v", list)
	}
	call("DELETE", "/api/shopping?done=1", nil, 200, nil)
	call("GET", "/api/shopping", nil, 200, &list)
	if len(list) != 1 || list[0].ID != second.ID {
		t.Fatalf("after clear %+v", list)
	}
	call("DELETE", "/api/shopping/"+itoa(second.ID), nil, 200, nil)
	call("DELETE", "/api/shopping/"+itoa(second.ID), nil, 404, nil)
	call("PATCH", "/api/shopping/abc", map[string]any{"done": true}, 404, nil)
}
