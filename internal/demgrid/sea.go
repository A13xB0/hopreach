package demgrid

// FillSea raises everything below sea level to 0. Most of the sea comes as the
// depth of the seabed and some of it as 0, but radio only meets the surface.
// Land below sea level can't be told apart, so it's raised too.
//
// Call it after Repair, which needs the real heights to find false holes.
func FillSea(elev []float32) {
	for i, e := range elev {
		if e < 0 {
			elev[i] = 0
		}
	}
}
