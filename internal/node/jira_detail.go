package node

import (
	"encoding/json"
	"strings"
)

func (i *jiraIssue) UnmarshalJSON(data []byte) error {
	type plain jiraIssue
	var v plain
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	var raw struct {
		Fields map[string]json.RawMessage `json:"fields"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*i = jiraIssue(v)
	i.RawFields = raw.Fields
	return nil
}

func jiraSprint(raw json.RawMessage) string {
	var s []struct {
		Name  string `json:"name"`
		State string `json:"state"`
	}
	if json.Unmarshal(raw, &s) != nil {
		return ""
	}
	for idx := len(s) - 1; idx >= 0; idx-- {
		if s[idx].State == "active" {
			return s[idx].Name
		}
	}
	if len(s) > 0 {
		return s[len(s)-1].Name
	}
	return ""
}

func (i jiraIssue) detail(base, sprint, points string) map[string]any {
	data, _ := json.Marshal(i.summary(base, sprint))
	out := map[string]any{}
	json.Unmarshal(data, &out)
	var reporter struct {
		Name string `json:"displayName"`
	}
	json.Unmarshal(i.RawFields["reporter"], &reporter)
	out["reporter"] = reporter.Name
	for from, to := range map[string]string{
		"duedate": "due",
		"created": "created",
		points:    "story_points",
	} {
		var v any
		json.Unmarshal(i.RawFields[from], &v)
		out[to] = v
	}
	for from, to := range map[string]string{
		"components":  "components",
		"fixVersions": "fix_versions",
	} {
		var rows []struct{ Name string }
		json.Unmarshal(i.RawFields[from], &rows)
		names := []string{}
		for _, r := range rows {
			names = append(names, r.Name)
		}
		out[to] = names
	}
	var parent jiraIssue
	json.Unmarshal(i.RawFields["parent"], &parent)
	if parent.Key != "" {
		out["parent"] = parent.summary(base)
	} else {
		out["parent"] = nil
	}
	var children []jiraIssue
	json.Unmarshal(i.RawFields["subtasks"], &children)
	subtasks := []jiraSummary{}
	for _, v := range children {
		subtasks = append(subtasks, v.summary(base))
	}
	out["subtasks"] = subtasks
	var links []struct {
		Type    struct{ Name, Inward, Outward string }
		Inward  *jiraIssue `json:"inwardIssue"`
		Outward *jiraIssue `json:"outwardIssue"`
	}
	json.Unmarshal(i.RawFields["issuelinks"], &links)
	linked := []map[string]any{}
	for _, l := range links {
		for _, direction := range []string{"inward", "outward"} {
			target, label := l.Inward, l.Type.Inward
			if direction == "outward" {
				target, label = l.Outward, l.Type.Outward
			}
			if target == nil {
				continue
			}
			v := target.summary(base)
			linked = append(
				linked,
				map[string]any{
					"type":            l.Type.Name,
					"direction":       direction,
					"label":           label,
					"key":             v.Key,
					"summary":         v.Summary,
					"type_name":       v.Type,
					"status":          v.Status,
					"status_category": v.StatusCategory,
				},
			)
		}
	}
	out["links"] = linked
	var files []struct {
		Filename string
		Size     int64
		Created  string
		Author   struct {
			Name string `json:"displayName"`
		}
		Mime string `json:"mimeType"`
	}
	json.Unmarshal(i.RawFields["attachment"], &files)
	attachments := []map[string]any{}
	for _, f := range files {
		attachments = append(
			attachments,
			map[string]any{
				"filename": f.Filename,
				"size":     f.Size,
				"created":  f.Created,
				"author":   f.Author.Name,
				"mime":     f.Mime,
			},
		)
	}
	out["attachments"] = attachments
	return out
}

func jiraFieldNames(base string, custom ...string) string {
	fields := []string{base}
	for _, name := range custom {
		if name != "" {
			fields = append(fields, name)
		}
	}
	return strings.Join(fields, ",")
}
