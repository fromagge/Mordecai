package hub

import (
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Market searches remember what they showed, so asking the same search again
// (same site, place, words, prices and age) says what changed since: listings
// that are new, prices that moved, and listings that no longer show up.

const marketSeenKeep = 90 * 24 * time.Hour

type seenRow struct {
	title, price, currency string
	lastSeen               int64
}

func (h *Hub) compareSeen(key string, out []marketItem, reply map[string]any) error {
	now := time.Now().UnixMilli()
	var prevAt int64
	err := h.db.QueryRow(`SELECT at FROM market_searches WHERE search=?`, key).Scan(&prevAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	// Runs are told apart by time; keep it moving even within one millisecond.
	now = max(now, prevAt+1)
	prev := map[string]seenRow{}
	if prevAt > 0 {
		rows, err := h.db.Query(
			`SELECT url,title,price,currency,last_seen FROM market_seen WHERE search=?`, key)
		if err != nil {
			return err
		}
		for rows.Next() {
			var u string
			var r seenRow
			if err := rows.Scan(&u, &r.title, &r.price, &r.currency, &r.lastSeen); err != nil {
				rows.Close()
				return err
			}
			prev[u] = r
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
	}
	current := map[string]bool{}
	newCount, priceChanges := 0, 0
	for i := range out {
		it := &out[i]
		current[it.URL] = true
		if prevAt == 0 {
			continue
		}
		r, seen := prev[it.URL]
		switch {
		case !seen:
			it.New = true
			newCount++
		case r.price != it.Price:
			it.PrevPrice = r.price
			priceChanges++
		}
	}
	gone := []map[string]string{}
	for u, r := range prev {
		if r.lastSeen == prevAt && !current[u] && len(gone) < 20 {
			gone = append(gone, map[string]string{
				"title": r.title, "price": r.price, "currency": r.currency, "url": u,
			})
		}
	}
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, it := range out {
		if _, err := tx.Exec(
			`INSERT INTO market_seen(search,url,title,price,currency,first_seen,last_seen)
			VALUES(?,?,?,?,?,?,?)
			ON CONFLICT(search,url) DO UPDATE SET title=excluded.title,
			price=excluded.price, currency=excluded.currency, last_seen=excluded.last_seen`,
			key, it.URL, it.Title, it.Price, it.Currency, now, now,
		); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(
		`INSERT INTO market_searches(search,at) VALUES(?,?)
		ON CONFLICT(search) DO UPDATE SET at=excluded.at`, key, now,
	); err != nil {
		return err
	}
	cutoff := time.Now().Add(-marketSeenKeep).UnixMilli()
	if _, err := tx.Exec(`DELETE FROM market_seen WHERE last_seen < ?`, cutoff); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM market_searches WHERE at < ?`, cutoff); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if prevAt == 0 {
		reply["changes"] = "first time this search ran; ask again later to see what changed"
		return nil
	}
	reply["last_searched"] = time.UnixMilli(prevAt).Format(time.RFC3339)
	reply["changes"] = map[string]any{
		"new": newCount, "price_changed": priceChanges, "no_longer_showing": gone,
		"scanned": len(out),
		"note": "Counts cover every listing on the page (scanned), not only the results " +
			"returned. new and prev_price are marked on each result. A listing no longer " +
			"showing may be sold or removed, or may just have dropped out of these results.",
	}
	return nil
}

// placeholderPrice spots the "COP 1" / "COP 1,234" / "COP 1,111,111" prices Facebook sellers
// put on listings whose real price they only give by message.
func placeholderPrice(price, currency string) bool {
	if currency != "COP" {
		return false
	}
	digits := strings.NewReplacer(",", "", ".", "").Replace(price)
	n, err := strconv.Atoi(digits)
	if err != nil || n <= 0 {
		return false
	}
	repeated := len(digits) >= 4 && strings.Count(digits, digits[:1]) == len(digits)
	return n < 1000 || digits == "1234" || digits == "123456" || repeated
}

// fbFlags are the red flags a Facebook listing can show without ratings: a
// brand-new account, a placeholder price, or no description.
func fbFlags(d rawDetail, price, currency string, year int) []string {
	flags := []string{}
	var joined int
	if _, err := fmt.Sscanf(d.SellerInfo, "Joined Facebook in %d", &joined); err == nil &&
		joined >= year-1 {
		flags = append(flags, fmt.Sprintf("seller joined Facebook in %d", joined))
	}
	if placeholderPrice(price, currency) {
		flags = append(flags, "placeholder price (real price not shown)")
	}
	if len(d.Bullets) == 0 || strings.TrimSpace(strings.Join(d.Bullets, "")) == "" {
		flags = append(flags, "no description")
	}
	return flags
}
