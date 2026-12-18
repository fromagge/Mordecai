package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

// jiraEpicColors maps Jira's epic color keys to the colors the Jira UI draws them with.
var jiraEpicColors = map[string]string{
	"color_1": "#8777d9", "color_2": "#2684ff", "color_3": "#57d9a3", "color_4": "#ff7452",
	"color_5": "#ffc400", "color_6": "#c0b6f2", "color_7": "#00c7e6", "color_8": "#79e2f2",
	"color_9": "#ff8f73", "color_10": "#0065ff", "color_11": "#36b37e", "color_12": "#ff5630",
	"color_13": "#6554c0", "color_14": "#ff991f",
}

type jiraBoardEpic struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty"`
}

func (n *Node) jiraBoard(ctx context.Context, raw json.RawMessage) (any, error) {
	config := n.Config.Jira
	var p struct {
		Board int `json:"board"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || p.Board <= 0 {
		return nil, fmt.Errorf("a numeric board id is required")
	}
	email, token, err := config.credentials()
	if err != nil {
		return nil, err
	}
	client := jiraClient{
		config,
		email,
		token,
		&http.Client{
			Timeout:       20 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	client.discoverFields(ctx)
	base := fmt.Sprintf("/rest/agile/1.0/board/%d", p.Board)

	var board struct {
		ID       int    `json:"id"`
		Name     string `json:"name"`
		Type     string `json:"type"`
		Location struct {
			ProjectKey  string `json:"projectKey"`
			ProjectName string `json:"projectName"`
		} `json:"location"`
	}
	if _, err := client.request(ctx, http.MethodGet, base, nil, nil, &board); err != nil {
		return nil, err
	}
	var conf struct {
		ColumnConfig struct {
			Columns []struct {
				Name     string `json:"name"`
				Min      int    `json:"min"`
				Max      int    `json:"max"`
				Statuses []struct {
					ID string `json:"id"`
				} `json:"statuses"`
			} `json:"columns"`
		} `json:"columnConfig"`
		Estimation struct {
			Field struct {
				FieldID string `json:"fieldId"`
			} `json:"field"`
		} `json:"estimation"`
	}
	client.request(ctx, http.MethodGet, base+"/configuration", nil, nil, &conf)
	columns := []map[string]any{}
	for _, c := range conf.ColumnConfig.Columns {
		ids := []string{}
		for _, s := range c.Statuses {
			ids = append(ids, s.ID)
		}
		columns = append(columns, map[string]any{"name": c.Name, "status_ids": ids, "max": c.Max})
	}

	// Epics carry the color Jira paints their lozenges with; issues only reference them.
	epics := map[string]jiraBoardEpic{}
	for start := 0; start < 500; {
		var page struct {
			Values []struct {
				Key   string `json:"key"`
				Name  string `json:"name"`
				Color struct {
					Key string `json:"key"`
				} `json:"color"`
			} `json:"values"`
			IsLast bool `json:"isLast"`
		}
		if _, err := client.request(
			ctx,
			http.MethodGet,
			base+"/epic",
			url.Values{"maxResults": {"50"}, "startAt": {fmt.Sprint(start)}},
			nil,
			&page,
		); err != nil {
			break
		}
		for _, e := range page.Values {
			epics[e.Key] = jiraBoardEpic{e.Key, e.Name, jiraEpicColors[e.Color.Key]}
		}
		start += len(page.Values)
		if page.IsLast || len(page.Values) == 0 {
			break
		}
	}

	points := firstNonEmpty(conf.Estimation.Field.FieldID, config.pointsField)
	fields := jiraFieldNames(
		"summary,status,priority,issuetype,updated,created,labels,parent,assignee,fixVersions,subtasks",
		config.sprintField,
		points,
		config.flaggedField,
	)

	issues := func(path string, query url.Values, max int) ([]map[string]any, error) {
		out := []map[string]any{}
		for start := 0; start < max; {
			var page struct {
				Issues []json.RawMessage `json:"issues"`
				Total  int               `json:"total"`
			}
			q := url.Values{
				"fields":     {fields},
				"maxResults": {"100"},
				"startAt":    {fmt.Sprint(start)},
			}
			for k, v := range query {
				q[k] = v
			}
			if _, err := client.request(ctx, http.MethodGet, path, q, nil, &page); err != nil {
				return out, err
			}
			for _, raw := range page.Issues {
				out = append(out, boardIssue(raw, config, points, epics))
			}
			start += len(page.Issues)
			if len(page.Issues) == 0 || start >= page.Total {
				break
			}
		}
		return out, nil
	}

	var me struct {
		AccountID   string `json:"accountId"`
		DisplayName string `json:"displayName"`
	}
	client.request(ctx, http.MethodGet, "myself", nil, nil, &me)
	result := map[string]any{
		"id":           board.ID,
		"name":         board.Name,
		"type":         board.Type,
		"project_key":  board.Location.ProjectKey,
		"project_name": board.Location.ProjectName,
		"columns":      columns,
		"sprints":      []map[string]any{},
		"backlog":      []map[string]any{},
		"me":           map[string]string{"id": me.AccountID, "name": me.DisplayName},
	}

	// Kanban boards have no sprints: every issue on the board sits in a column. Like
	// Jira, done work older than two weeks drops off the board.
	if board.Type == "kanban" {
		list, err := issues(
			base+"/issue",
			url.Values{
				"jql": {"statusCategory != Done OR resolutiondate >= -14d OR updated >= -14d"},
			},
			800,
		)
		if err != nil {
			return nil, err
		}
		result["issues"] = list
		return result, nil
	}

	var sprints struct {
		Values []struct {
			ID          int    `json:"id"`
			Name        string `json:"name"`
			State       string `json:"state"`
			Goal        string `json:"goal"`
			StartDate   string `json:"startDate"`
			EndDate     string `json:"endDate"`
			OriginBoard int    `json:"originBoardId"`
		} `json:"values"`
	}
	client.request(
		ctx,
		http.MethodGet,
		base+"/sprint",
		url.Values{"state": {"active,future"}, "maxResults": {"20"}},
		nil,
		&sprints,
	)
	boardNames := map[int]string{board.ID: board.Name}
	outSprints := []map[string]any{}
	for _, s := range sprints.Values {
		list, err := issues(fmt.Sprintf("%s/sprint/%d/issue", base, s.ID), nil, 300)
		if err != nil {
			return nil, err
		}
		origin, ok := boardNames[s.OriginBoard]
		if !ok && s.OriginBoard > 0 {
			var b struct {
				Name string `json:"name"`
			}
			client.request(
				ctx,
				http.MethodGet,
				fmt.Sprintf("/rest/agile/1.0/board/%d", s.OriginBoard),
				nil,
				nil,
				&b,
			)
			origin, boardNames[s.OriginBoard] = b.Name, b.Name
		}
		outSprints = append(
			outSprints,
			map[string]any{
				"id":           s.ID,
				"name":         s.Name,
				"state":        s.State,
				"goal":         s.Goal,
				"start":        s.StartDate,
				"end":          s.EndDate,
				"origin_board": origin,
				"issues":       list,
			},
		)
	}
	backlog, err := issues(base+"/backlog", nil, 300)
	if err != nil {
		return nil, err
	}
	result["sprints"], result["backlog"] = outSprints, backlog
	return result, nil
}

// boardIssue is one issue as the board and backlog draw it: the search summary plus
// the epic lozenge, fix versions, flag, subtask count and assignee avatar.
func boardIssue(
	raw json.RawMessage,
	config *JiraConfig,
	points string,
	epics map[string]jiraBoardEpic,
) map[string]any {
	var issue jiraIssue
	json.Unmarshal(raw, &issue)
	var all struct {
		Fields map[string]json.RawMessage `json:"fields"`
	}
	json.Unmarshal(raw, &all)
	issue.RawFields = all.Fields
	var pts *float64
	if points != "" {
		var v float64
		if json.Unmarshal(all.Fields[points], &v) == nil {
			pts = &v
		}
	}
	var extra struct {
		Parent struct {
			Key    string `json:"key"`
			Fields struct {
				Summary string `json:"summary"`
				Type    struct {
					Name string `json:"name"`
				} `json:"issuetype"`
			} `json:"fields"`
		} `json:"parent"`
		Assignee struct {
			AccountID string            `json:"accountId"`
			Avatars   map[string]string `json:"avatarUrls"`
		} `json:"assignee"`
		Versions []struct {
			Name string `json:"name"`
		} `json:"fixVersions"`
		Subtasks []json.RawMessage `json:"subtasks"`
	}
	for k, dst := range map[string]any{
		"parent":      &extra.Parent,
		"assignee":    &extra.Assignee,
		"fixVersions": &extra.Versions,
		"subtasks":    &extra.Subtasks,
	} {
		if v, ok := all.Fields[k]; ok {
			json.Unmarshal(v, dst)
		}
	}
	out := map[string]any{
		"issue":     issue.summary(config.BaseURL, config.sprintField),
		"status_id": issue.Fields.Status.ID,
		"points":    pts,
	}
	if extra.Parent.Key != "" {
		epic, ok := epics[extra.Parent.Key]
		if !ok {
			epic = jiraBoardEpic{Key: extra.Parent.Key, Name: extra.Parent.Fields.Summary}
		}
		if epic.Name == "" {
			epic.Name = extra.Parent.Fields.Summary
		}
		out["epic"] = epic
	}
	if len(extra.Versions) > 0 {
		names := []string{}
		for _, v := range extra.Versions {
			names = append(names, v.Name)
		}
		out["versions"] = names
	}
	if config.flaggedField != "" {
		var flags []json.RawMessage
		if json.Unmarshal(all.Fields[config.flaggedField], &flags) == nil && len(flags) > 0 {
			out["flagged"] = true
		}
	}
	if len(extra.Subtasks) > 0 {
		out["subtasks"] = len(extra.Subtasks)
	}
	if extra.Assignee.AccountID != "" {
		out["assignee_id"] = extra.Assignee.AccountID
		out["assignee_avatar"] = extra.Assignee.Avatars["48x48"]
	}
	return out
}
