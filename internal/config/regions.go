package config

import (
	"fmt"
	"strings"

	"gopkg.in/yaml.v3"
)

// MapRegion is one entry of regions: an area, and which repeaters to show in it.
type MapRegion struct {
	Name string `yaml:"name"`
	// BoundaryPath and BoundaryURL work as in RegionConfig. One is required.
	BoundaryPath string    `yaml:"boundary_path"`
	BoundaryURL  string    `yaml:"boundary_url"`
	Scopes       ScopeRule `yaml:"scopes"`
}

// ScopeRule says which scopes a repeater needs. The zero value needs none.
type ScopeRule struct {
	Any   bool     // any scope at all
	Names []string // one of these, without the leading "#"
}

// UnmarshalYAML rejects an empty scopes, which is what an unquoted #name
// turns into.
func (r *MapRegion) UnmarshalYAML(n *yaml.Node) error {
	for i := 0; n.Kind == yaml.MappingNode && i+1 < len(n.Content); i += 2 {
		if v := n.Content[i+1]; n.Content[i].Value == "scopes" && v.Tag == "!!null" {
			return fmt.Errorf("line %d: scopes is empty; put quotes around names that start with #", v.Line)
		}
	}
	type plain MapRegion
	return n.Decode((*plain)(r))
}

// UnmarshalYAML accepts "any" or a list of scope names.
func (s *ScopeRule) UnmarshalYAML(n *yaml.Node) error {
	if n.Kind == yaml.ScalarNode && n.Value == "any" {
		s.Any = true
		return nil
	}
	var names []string
	if n.Kind != yaml.SequenceNode || n.Decode(&names) != nil || len(names) == 0 {
		return fmt.Errorf(`line %d: scopes must be any, or a list such as ["#abc"]`, n.Line)
	}
	for _, name := range names {
		if name = strings.TrimPrefix(name, "#"); name == "" {
			return fmt.Errorf("line %d: scopes has an empty name", n.Line)
		}
		s.Names = append(s.Names, name)
	}
	return nil
}

// Allows reports whether a repeater on these scopes passes the rule.
func (s ScopeRule) Allows(scopes []string) bool {
	if s.Any {
		return len(scopes) > 0
	}
	if len(s.Names) == 0 {
		return true
	}
	for _, have := range scopes {
		for _, want := range s.Names {
			if strings.TrimPrefix(have, "#") == want {
				return true
			}
		}
	}
	return false
}

func (c Config) validateRegions() error {
	if len(c.Regions) == 0 {
		return nil
	}
	if c.Region.BoundaryPath != "" || c.Region.BoundaryURL != "" || c.Region.RequiredScope != "" {
		return fmt.Errorf("set regions, or region's boundary_path, boundary_url and required_scope, not both")
	}
	for i, r := range c.Regions {
		if r.Name == "" {
			return fmt.Errorf("regions: entry %d needs a name", i+1)
		}
		if (r.BoundaryPath == "") == (r.BoundaryURL == "") {
			return fmt.Errorf("regions: %s needs either boundary_path or boundary_url", r.Name)
		}
	}
	return nil
}
