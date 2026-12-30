package main

import (
	"testing"

	yconfig "hopreach/internal/config"
)

func TestResolvers(t *testing.T) {
	for in, want := range map[string]string{
		"# made by docker\nnameserver 127.0.0.11\noptions ndots:0\n": "127.0.0.11",
		"nameserver 10.0.0.1\nnameserver 2001:db8::1\n":              "10.0.0.1 [2001:db8::1]",
		"nameserver fe80::1%eth0\nnameserver nonsense\n":             "127.0.0.11",
		"": "127.0.0.11",
	} {
		if got := resolvers(in); got != want {
			t.Errorf("resolvers(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestBuildJSConfigCarriesBranding(t *testing.T) {
	yc := yconfig.Default()
	yc.Site.HomeURL = "https://net.example/"
	c := buildJSConfig(yc, "site-logo.png")
	if c.LogoURL != "site-logo.png" || c.HomeURL != "https://net.example/" {
		t.Errorf("got logoUrl=%q homeUrl=%q", c.LogoURL, c.HomeURL)
	}
}

func TestBuildJSConfigCarriesClusterMarkers(t *testing.T) {
	yc := yconfig.Default()
	if !buildJSConfig(yc, "").ClusterMarkers {
		t.Error("markers should be clustered unless the config says otherwise")
	}
	yc.Map.ClusterMarkers = false
	if buildJSConfig(yc, "").ClusterMarkers {
		t.Error("cluster_markers: false didn't reach the page")
	}
}
