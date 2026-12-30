package compute

import "math"

// DownsampleMargins box-averages src (srcWidth x srcHeight) down by factor
// in each dimension, skipping NaN ("no coverage") samples in the average
// and only producing NaN in the output where every contributing sample was
// also NaN — so a downsampled pixel straddling a coverage boundary reads as
// partial (blended) coverage rather than a jagged all-or-nothing edge.
func DownsampleMargins(src []float32, srcWidth, srcHeight, factor int) (dst []float32, dstWidth, dstHeight int) {
	if factor <= 1 {
		return src, srcWidth, srcHeight
	}
	dstWidth = (srcWidth + factor - 1) / factor
	dstHeight = (srcHeight + factor - 1) / factor
	dst = make([]float32, dstWidth*dstHeight)
	for dy := 0; dy < dstHeight; dy++ {
		syEnd := (dy + 1) * factor
		if syEnd > srcHeight {
			syEnd = srcHeight
		}
		for dx := 0; dx < dstWidth; dx++ {
			sxEnd := (dx + 1) * factor
			if sxEnd > srcWidth {
				sxEnd = srcWidth
			}
			var sum float32
			count := 0
			for sy := dy * factor; sy < syEnd; sy++ {
				rowOff := sy * srcWidth
				for sx := dx * factor; sx < sxEnd; sx++ {
					v := src[rowOff+sx]
					if !math.IsNaN(float64(v)) {
						sum += v
						count++
					}
				}
			}
			if count == 0 {
				dst[dy*dstWidth+dx] = float32(math.NaN())
			} else {
				dst[dy*dstWidth+dx] = sum / float32(count)
			}
		}
	}
	return dst, dstWidth, dstHeight
}
