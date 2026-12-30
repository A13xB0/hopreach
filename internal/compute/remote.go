package compute

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"

	"hopreach/internal/gpujob"
)

// remoteConfigured reports whether a broker address was configured at all —
// if not, Margins skips the remote branch entirely rather than making a
// doomed HTTP call to nothing on every single pass.
func (e *Engine) remoteConfigured() bool {
	return e.brokerAddr != ""
}

// remoteAvailable additionally confirms a worker is actually connected right
// now — used by Available (and hence the per-tier GPU-gating check), which
// needs to know before committing to a whole pass, not just after a submit
// attempt already failed.
func (e *Engine) remoteAvailable() bool {
	if !e.remoteConfigured() {
		return false
	}
	resp, err := http.Get(fmt.Sprintf("http://%s/gpu/status", e.brokerAddr))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var status struct {
		WorkerConnected bool `json:"worker_connected"`
	}
	return json.NewDecoder(resp.Body).Decode(&status) == nil && status.WorkerConnected
}

func (e *Engine) nextJobID() string {
	e.jobMu.Lock()
	defer e.jobMu.Unlock()
	e.jobSeq++
	return fmt.Sprintf("job-%d-%d", time.Now().UnixNano(), e.jobSeq)
}

// remoteProgressPollInterval is how often marginsRemote polls
// /gpu/progress while its one /gpu/submit call is still outstanding —
// frequent enough to feel live in the UI, infrequent enough that polling
// itself is never a meaningful cost next to an actual coverage pass.
const remoteProgressPollInterval = 500 * time.Millisecond

// remoteTries and remoteRetryWait give a worker that dropped out time to
// reconnect.
const remoteTries = 4

var remoteRetryWait = 20 * time.Second

// marginsRemoteRetrying is marginsRemote, tried again if there is no CPU to
// fall back to.
func (e *Engine) marginsRemoteRetrying(job gpujob.Job, progressFn func(done, total int)) (margins []float32, missingTiles int, err error) {
	for try := 1; ; try++ {
		margins, missingTiles, err = e.marginsRemote(job, progressFn)
		if err == nil || !e.gpuOnly || try == remoteTries {
			return margins, missingTiles, err
		}
		log.Printf("coverage: remote GPU try %d of %d failed: %v", try, remoteTries, err)
		time.Sleep(remoteRetryWait)
	}
}

// marginsRemote submits one whole coverage pass to the broker and blocks
// until the result arrives (or the broker's own job timeout fires and it
// responds with an error). The elevation grid itself is never sent — only
// bounds, sites, and propagation parameters; the worker fetches/caches its
// own DEM tiles from e.demTileURLBase, since a low-powered VPS likely also
// means a modest-bandwidth link not worth spending on shipping a multi-GB
// grid.
//
// The actual submit call still only completes once, in one HTTP round
// trip — but while it's outstanding, this polls the broker's separately
// tracked per-job progress (fed by Progress frames the worker sends over
// its WebSocket connection as gpucompute.ComputeMargins' own dispatch loop
// reports rows done) so progressFn sees real incremental updates instead
// of just an opening 0/total and a closing total/total either side of one
// long silent wait.
//
// missingTiles is how many terrain tiles the worker couldn't get and took as
// sea level; 0 from a worker too old to say.
func (e *Engine) marginsRemote(job gpujob.Job, progressFn func(done, total int)) (margins []float32, missingTiles int, err error) {
	job.ID, job.DemTileURLBase = e.nextJobID(), e.demTileURLBase
	imageWidth, imageHeight := job.ImageWidth, job.ImageHeight
	body, err := json.Marshal(job)
	if err != nil {
		return nil, 0, fmt.Errorf("remote GPU: encoding job: %w", err)
	}

	if progressFn != nil {
		progressFn(0, imageHeight)
	}

	type submitOutcome struct {
		data    []byte
		missing int
		err     error
	}
	outcomeCh := make(chan submitOutcome, 1)
	go func() {
		data, missing, err := e.submitRemoteJob(body, imageWidth, imageHeight)
		outcomeCh <- submitOutcome{data, missing, err}
	}()

	ticker := time.NewTicker(remoteProgressPollInterval)
	defer ticker.Stop()
	for {
		select {
		case outcome := <-outcomeCh:
			if outcome.err != nil {
				return nil, 0, outcome.err
			}
			margins := gpujob.BytesToFloat32LE(outcome.data)
			if progressFn != nil {
				progressFn(imageHeight, imageHeight)
			}
			return margins, outcome.missing, nil
		case <-ticker.C:
			if progressFn == nil {
				continue
			}
			if done, total := e.pollRemoteProgress(job.ID); total > 0 {
				progressFn(done, total)
			}
		}
	}
}

// submitRemoteJob does the actual blocking POST /gpu/submit call —
// factored out of marginsRemote so that function can run it in a goroutine
// and poll progress concurrently while it's outstanding.
func (e *Engine) submitRemoteJob(body []byte, imageWidth, imageHeight int) ([]byte, int, error) {
	resp, err := http.Post(fmt.Sprintf("http://%s/gpu/submit", e.brokerAddr), "application/json", bytes.NewReader(body))
	if err != nil {
		return nil, 0, fmt.Errorf("remote GPU: submitting job: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errResp gpujob.Result
		_ = json.NewDecoder(resp.Body).Decode(&errResp)
		if errResp.Error != "" {
			return nil, 0, fmt.Errorf("remote GPU: %s", errResp.Error)
		}
		return nil, 0, fmt.Errorf("remote GPU: broker returned status %d", resp.StatusCode)
	}

	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, 0, fmt.Errorf("remote GPU: reading result: %w", err)
	}
	if len(data) != imageWidth*imageHeight*4 {
		return nil, 0, fmt.Errorf("remote GPU: result size %d doesn't match expected %d", len(data), imageWidth*imageHeight*4)
	}
	missing, _ := strconv.Atoi(resp.Header.Get(gpujob.MissingTilesHeader)) // absent: none
	return data, missing, nil
}

// pollRemoteProgress is a best-effort read of the broker's tracked
// progress for jobID — any failure (network hiccup, broker briefly
// unreachable) just means this poll contributes no update, never an error
// that could disrupt the real submit/result flow above.
func (e *Engine) pollRemoteProgress(jobID string) (done, total int) {
	resp, err := http.Get(fmt.Sprintf("http://%s/gpu/progress?id=%s", e.brokerAddr, jobID))
	if err != nil {
		return 0, 0
	}
	defer resp.Body.Close()
	var p struct{ Done, Total int }
	if err := json.NewDecoder(resp.Body).Decode(&p); err != nil {
		return 0, 0
	}
	return p.Done, p.Total
}
