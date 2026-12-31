package planapi

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"hopreach/internal/meshmapper"
)

// Two failures and a success west of the wall, and one failure east of it.
// Everything the estimate has ever called strong worked.
const someTests = `{"source":"MeshMapper","generated_at":1798000000,"grid":{"lat":0.01,"lon":0.01},"cells":[
	[5600,-308,0,3,null,1,-1],[5601,-308,0,3,null,1,-1],[5602,-308,1,3,4,1,20],[5600,-290,0,3,null,1,-1]]}`

func withTests(t *testing.T, body string) *Handler {
	t.Helper()
	h := newTestHandler(wall)
	h.cfg.TestsFile = filepath.Join(t.TempDir(), meshmapper.FileName)
	if err := os.WriteFile(h.cfg.TestsFile, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return h
}

const besideTheWall = `{"sites":[{"lat":56,"lon":-3.1}],"area_km":15}`

func TestSiteCountsTheTestsItWouldReach(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, withTests(t, someTests), "site", besideTheWall))
	if a.Tests == nil || a.Tests.Source != "MeshMapper" || a.Tests.AsOf != 1798000000 {
		t.Fatalf("where they came from = %+v", a.Tests)
	}
	if got, want := *a.Sites[0].Tests, (Tests{Tried: 3, Failed: 2, LikelyFixed: 2, First: 1, Last: 1}); !reflect.DeepEqual(got, want) {
		t.Errorf("tests = %+v, want %+v", got, want)
	}
}

func TestOnlyTestsInsideTheOutlineCount(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, withTests(t, someTests), "site",
		`{"sites":[{"lat":56,"lon":-3.1}],"outline":[[55.95,-3.2],[56.0101,-3.2],[56.0101,-3.02],[55.95,-3.02]]}`))
	if got := a.Sites[0].Tests; got.Tried != 1 || got.Failed != 1 {
		t.Errorf("tests = %+v, want just the one inside", got)
	}
}

func TestCoverCountsEachFailedTestOnce(t *testing.T) {
	a := decode[CoverAnswer](t, post(t, withTests(t, someTests), "cover",
		`{"outline":[[55.9,-3.2],[56.1,-3.2],[56.1,-2.8],[55.9,-2.8]],"count":3}`))
	failed := 0
	for _, s := range a.Sites {
		failed += s.Tests.Failed
	}
	if failed != 3 {
		t.Errorf("%d failed tests over %d sites, want each of the 3 once", failed, len(a.Sites))
	}
}

func TestNoTestsIsNotAnError(t *testing.T) {
	for name, h := range map[string]*Handler{"no file": newTestHandler(wall), "broken file": withTests(t, "{")} {
		a := decode[SiteAnswer](t, post(t, h, "site", besideTheWall))
		if a.Tests != nil || a.Sites[0].Tests != nil {
			t.Errorf("%s: tests = %+v, want none", name, a.Tests)
		}
	}
}

func TestRatesAreHowOftenTheEstimateCameTrue(t *testing.T) {
	c := func(predicted, mask int) meshmapper.Cell {
		return meshmapper.Cell{Predicted: predicted, Mask: mask}
	}
	got := rates([]meshmapper.Cell{c(-1, 0), c(-1, 1), c(3, 0), c(12, 8), c(12, 2), c(meshmapper.PredictedUnknown, 1)})
	if want := [4]float64{0.5, 0, 0.5, 0.5}; got != want {
		t.Errorf("rates = %v, want %v", got, want)
	}
}
