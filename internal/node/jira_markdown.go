package node

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type adfNode struct {
	Type    string         `json:"type"`
	Text    string         `json:"text"`
	Attrs   map[string]any `json:"attrs"`
	Content []adfNode      `json:"content"`
	Marks   []struct {
		Type  string         `json:"type"`
		Attrs map[string]any `json:"attrs"`
	} `json:"marks"`
}

func attr(n adfNode, key string) string {
	v := n.Attrs[key]
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func mdEscape(s string) string {
	r := strings.NewReplacer(
		"\\",
		"\\\\",
		"*",
		"\\*",
		"_",
		"\\_",
		"[",
		"\\[",
		"]",
		"\\]",
		"`",
		"\\`",
		"#",
		"\\#",
		">",
		"\\>",
		"<",
		"\\<",
		"~",
		"\\~",
	)
	return r.Replace(s)
}
func adfMarkdown(raw json.RawMessage) string {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text
	}
	var n adfNode
	if json.Unmarshal(raw, &n) != nil {
		return ""
	}
	return strings.TrimSpace(renderADF(n))
}
func renderADF(n adfNode) string {
	var b strings.Builder
	for _, c := range n.Content {
		b.WriteString(renderADF(c))
	}
	text := b.String()
	switch n.Type {
	case "text":
		source := n.Text
		if len(n.Marks) == 0 {
			return mdEscape(source)
		}
		trimmed := strings.TrimSpace(source)
		if trimmed == "" {
			return source
		}
		start := strings.Index(source, trimmed)
		prefix, suffix := source[:start], source[start+len(trimmed):]
		text = mdEscape(trimmed)
		for _, m := range n.Marks {
			if m.Type == "code" {
				fence := "`"
				for strings.Contains(trimmed, fence) {
					fence += "`"
				}
				padding := ""
				if strings.HasPrefix(trimmed, "`") || strings.HasSuffix(trimmed, "`") {
					padding = " "
				}
				text = fence + padding + trimmed + padding + fence
			}
		}
		for _, m := range n.Marks {
			switch m.Type {
			case "strong":
				text = "**" + text + "**"
			case "em":
				text = "*" + text + "*"
			case "strike":
				text = "~~" + text + "~~"
			case "link":
				text = "[" + text + "](" + strings.ReplaceAll(
					fmt.Sprint(m.Attrs["href"]),
					")",
					"%29",
				) + ")"
			}
		}
		return prefix + text + suffix
	case "paragraph":
		return text + "\n\n"
	case "heading":
		level, _ := strconv.Atoi(attr(n, "level"))
		if level < 1 || level > 6 {
			level = 2
		}
		return strings.Repeat("#", level) + " " + strings.TrimSpace(text) + "\n\n"
	case "hardBreak":
		return "  \n"
	case "rule":
		return "\n---\n\n"
	case "bulletList", "orderedList":
		var rows []string
		start, _ := strconv.Atoi(attr(n, "order"))
		if start < 1 {
			start = 1
		}
		for i, c := range n.Content {
			prefix := "- "
			if n.Type == "orderedList" {
				prefix = fmt.Sprint(start+i) + ". "
			}
			row := strings.TrimSpace(renderADF(c))
			rows = append(
				rows,
				prefix+strings.ReplaceAll(row, "\n", "\n"+strings.Repeat(" ", len(prefix))),
			)
		}
		return strings.Join(rows, "\n") + "\n\n"
	case "listItem":
		return strings.TrimSpace(text) + "\n"
	case "codeBlock":
		var raw strings.Builder
		for _, c := range n.Content {
			raw.WriteString(c.Text)
		}
		fence := "```"
		for strings.Contains(raw.String(), fence) {
			fence += "`"
		}
		return fence + attr(n, "language") + "\n" + raw.String() + "\n" + fence + "\n\n"
	case "blockquote", "panel":
		if n.Type == "panel" {
			emoji := map[string]string{
				"info":    "ℹ️",
				"note":    "📝",
				"warning": "⚠️",
				"error":   "❌",
				"success": "✅",
			}[attr(n, "panelType")]
			text = emoji + " " + text
		}
		return "> " + strings.ReplaceAll(strings.TrimSpace(text), "\n", "\n> ") + "\n\n"
	case "mention":
		return "@" + strings.TrimPrefix(attr(n, "text"), "@")
	case "emoji":
		if t := attr(n, "text"); t != "" {
			return t
		}
		return attr(n, "shortName")
	case "inlineCard", "blockCard":
		u := attr(n, "url")
		suffix := ""
		if n.Type == "blockCard" {
			suffix = "\n\n"
		}
		return "[" + mdEscape(u) + "](" + strings.ReplaceAll(u, ")", "%29") + ")" + suffix
	case "media":
		label := attr(n, "alt")
		if label == "" {
			label = attr(n, "filename")
		}
		if label == "" {
			label = "Attachment"
		}
		return "📎 " + mdEscape(label)
	case "mediaSingle":
		return text + "\n\n"
	case "status":
		return "[" + mdEscape(attr(n, "text")) + "]"
	case "date":
		stamp := attr(n, "timestamp")
		if number, ok := n.Attrs["timestamp"].(float64); ok {
			stamp = strconv.FormatInt(int64(number), 10)
		}
		ms, err := strconv.ParseInt(stamp, 10, 64)
		if err == nil {
			return time.UnixMilli(ms).UTC().Format("2006-01-02")
		}
		return attr(n, "timestamp")
	case "table":
		rows := []string{}
		width := 0
		for _, r := range n.Content {
			if len(r.Content) > width {
				width = len(r.Content)
			}
		}
		for idx, r := range n.Content {
			cells := make([]string, width)
			for j, c := range r.Content {
				cells[j] = strings.ReplaceAll(
					strings.ReplaceAll(strings.TrimSpace(renderADF(c)), "|", "\\|"),
					"\n",
					"<br>",
				)
			}
			rows = append(rows, "| "+strings.Join(cells, " | ")+" |")
			if idx == 0 {
				sep := make([]string, width)
				for j := range sep {
					sep[j] = "---"
				}
				rows = append(rows, "| "+strings.Join(sep, " | ")+" |")
			}
		}
		return strings.Join(rows, "\n") + "\n\n"
	}
	return text
}

var inlineMD = regexp.MustCompile("(\\*\\*[^*]+\\*\\*|`[^`]+`|\\[[^\\]]+\\]\\([^ )]+\\))")

func inlineADF(s string) []any {
	out := []any{}
	add := func(text string, marks []any) {
		v := map[string]any{"type": "text", "text": text}
		if len(marks) > 0 {
			v["marks"] = marks
		}
		out = append(out, v)
	}
	offset := 0
	for _, loc := range inlineMD.FindAllStringIndex(s, -1) {
		if loc[0] > offset {
			add(s[offset:loc[0]], nil)
		}
		token := s[loc[0]:loc[1]]
		mark := map[string]any{}
		text := token
		switch {
		case strings.HasPrefix(token, "**"):
			text = token[2 : len(token)-2]
			mark["type"] = "strong"
		case strings.HasPrefix(token, "`"):
			text = token[1 : len(token)-1]
			mark["type"] = "code"
		default:
			idx := strings.Index(token, "](")
			text = token[1:idx]
			mark["type"] = "link"
			mark["attrs"] = map[string]any{"href": token[idx+2 : len(token)-1]}
		}
		add(text, []any{mark})
		offset = loc[1]
	}
	if offset < len(s) {
		add(s[offset:], nil)
	}
	return out
}
func markdownADF(text string) any {
	blocks := []any{}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for i := 0; i < len(lines); i++ {
		line := lines[i]
		if strings.HasPrefix(line, "```") {
			lang := strings.TrimSpace(strings.TrimPrefix(line, "```"))
			code := []string{}
			for i++; i < len(lines) && !strings.HasPrefix(lines[i], "```"); i++ {
				code = append(code, lines[i])
			}
			blocks = append(
				blocks,
				map[string]any{
					"type":  "codeBlock",
					"attrs": map[string]any{"language": lang},
					"content": []any{
						map[string]any{"type": "text", "text": strings.Join(code, "\n")},
					},
				},
			)
			continue
		}
		if strings.HasPrefix(line, "- ") || strings.HasPrefix(line, "* ") {
			items := []any{}
			for ; i < len(lines) &&
				(strings.HasPrefix(lines[i], "- ") || strings.HasPrefix(lines[i], "* ")); i++ {
				items = append(
					items,
					map[string]any{
						"type": "listItem",
						"content": []any{
							map[string]any{"type": "paragraph", "content": inlineADF(lines[i][2:])},
						},
					},
				)
			}
			i--
			blocks = append(blocks, map[string]any{"type": "bulletList", "content": items})
			continue
		}
		blocks = append(blocks, map[string]any{"type": "paragraph", "content": inlineADF(line)})
	}
	return map[string]any{"type": "doc", "version": 1, "content": blocks}
}
