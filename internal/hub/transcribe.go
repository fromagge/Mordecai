package hub

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

var errNoTranscriber = errors.New("transcription is not set up")

const defaultTranscribeTimeout = 120 * time.Second

func (t Transcribe) configured() bool { return t.URL != "" || len(t.Cmd) > 0 }

func (t Transcribe) timeout() time.Duration {
	if d, err := time.ParseDuration(t.Timeout); err == nil && d > 0 {
		return d
	}
	return defaultTranscribeTimeout
}

func audioExtension(mediaType string) string {
	switch mediaType {
	case "audio/webm":
		return ".webm"
	case "audio/ogg", "audio/opus":
		return ".ogg"
	case "audio/mp4", "audio/aac":
		return ".m4a"
	case "audio/mpeg":
		return ".mp3"
	case "audio/wav", "audio/x-wav", "audio/wave":
		return ".wav"
	case "audio/flac", "audio/x-flac":
		return ".flac"
	}
	if exts, _ := mime.ExtensionsByType(mediaType); len(exts) > 0 {
		return exts[0]
	}
	return ".bin"
}

func (h *Hub) transcribe(ctx context.Context, blobID, mediaType string) (string, error) {
	return h.transcribeFile(ctx, filepath.Join(h.Config.DataDir, "images", blobID), mediaType)
}

const maxDictationBytes = 25 << 20

// transcribeAPI turns one dictated clip (POST /api/transcribe, the raw audio
// as the body) into text; nothing is kept.
func (h *Hub) transcribeAPI(w http.ResponseWriter, r *http.Request) {
	if !h.transcribeEnabled() {
		fail(w, 503, errNoTranscriber)
		return
	}
	if r.ContentLength > maxDictationBytes {
		fail(w, 413, fmt.Errorf("recording is larger than 25 MB"))
		return
	}
	f, err := os.CreateTemp("", "switchboard-dictation-")
	if err != nil {
		fail(w, 500, err)
		return
	}
	defer os.Remove(f.Name())
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, maxDictationBytes))
	f.Close()
	if err != nil {
		fail(w, 413, fmt.Errorf("recording is larger than 25 MB"))
		return
	}
	if n == 0 {
		fail(w, 400, fmt.Errorf("empty recording"))
		return
	}
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if !strings.HasPrefix(mediaType, "audio/") {
		mediaType = "audio/webm"
	}
	text, err := h.transcribeFile(r.Context(), f.Name(), mediaType)
	if err != nil {
		fail(w, 502, err)
		return
	}
	respond(w, 200, map[string]string{"text": text})
}

func (h *Hub) transcribeFile(ctx context.Context, path, mediaType string) (string, error) {
	return h.transcribeFileFor(ctx, "", path, mediaType)
}

// transcribeFileFor is transcribeFile for a chat's voice note: the GPU queue knows whose job it
// is, so the chat can show its place in line.
func (h *Hub) transcribeFileFor(
	ctx context.Context, sessionID, path, mediaType string,
) (string, error) {
	cfg, ok := h.transcribeConfig()
	if !ok {
		return "", errNoTranscriber
	}
	// The browser's length for a voice note arrives in ctx; otherwise measure the file here, before
	// the clip takes its place in the GPU queue.
	if h.gpu.enabled() && !gpuAudioHinted(ctx) {
		ctx = gpuHintAudio(ctx, probeAudioMS(ctx, path))
	}
	gate := func(ctx context.Context, fn func(context.Context) error) error {
		return h.gpu.Run(ctx, gpuWhisper, prioVoice, sessionID, fn)
	}
	return transcribeWith(ctx, cfg, path, mediaType, h.aiHealth.recordWhisper, gate)
}

// whisperGate runs a Whisper call at the top priority of the GPU queue.
func (h *Hub) whisperGate(ctx context.Context, fn func(context.Context) error) error {
	return h.gpu.Run(ctx, gpuWhisper, prioVoice, "", fn)
}

// transcribeWith tries the URL, then the command. seen, when set, is told how each real call of
// the URL went (for the health monitor). gate, when set, runs the URL call in the GPU queue; the
// command runs on the CPU and never waits.
func transcribeWith(
	ctx context.Context, cfg Transcribe, path, mediaType string,
	seen func(time.Duration, error), gate func(context.Context, func(context.Context) error) error,
) (string, error) {
	var urlErr error
	if cfg.URL != "" {
		var text string
		call := func(ctx context.Context) error {
			started := time.Now()
			var err error
			text, err = transcribeURL(ctx, cfg, path, mediaType)
			if seen != nil {
				seen(time.Since(started), err)
			}
			return err
		}
		var err error
		if gate != nil {
			err = gate(ctx, call)
		} else {
			err = call(ctx)
		}
		if err == nil || len(cfg.Cmd) == 0 {
			return text, err
		}
		urlErr = err
	}
	text, err := transcribeCmd(ctx, cfg, path, mediaType)
	if err != nil && urlErr != nil {
		return "", fmt.Errorf("%v; command fallback: %v", urlErr, err)
	}
	return text, err
}

func transcribeURL(ctx context.Context, cfg Transcribe, path, mediaType string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	return transcribeURLBody(ctx, cfg, f, mediaType)
}

// transcribeURLBody posts the audio read from r to the transcription server.
func transcribeURLBody(
	ctx context.Context, cfg Transcribe, r io.Reader, mediaType string,
) (string, error) {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	header := textproto.MIMEHeader{}
	header.Set(
		"Content-Disposition",
		mime.FormatMediaType("form-data", map[string]string{
			"name": "file", "filename": "audio" + audioExtension(mediaType),
		}),
	)
	header.Set("Content-Type", mediaType)
	part, err := mw.CreatePart(header)
	if err != nil {
		return "", err
	}
	if _, err = io.Copy(part, r); err != nil {
		return "", err
	}
	mw.WriteField("response_format", "json")
	mw.WriteField("temperature", "0")
	if cfg.Model != "" {
		mw.WriteField("model", cfg.Model)
	}
	if err = mw.Close(); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, cfg.timeout())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", cfg.URL, &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("transcription service: %v", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode != 200 {
		return "", fmt.Errorf(
			"transcription service returned %d: %s",
			res.StatusCode,
			clip(strings.TrimSpace(string(raw)), 300),
		)
	}
	var reply struct {
		Text  string `json:"text"`
		Error string `json:"error"`
	}
	if err = json.Unmarshal(raw, &reply); err != nil {
		return "", fmt.Errorf("transcription service sent no JSON text")
	}
	if reply.Error != "" {
		return "", fmt.Errorf("transcription service: %s", clip(reply.Error, 300))
	}
	return strings.TrimSpace(reply.Text), nil
}

func transcribeCmd(ctx context.Context, cfg Transcribe, path, mediaType string) (string, error) {
	dir, err := os.MkdirTemp("", "switchboard-transcribe-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	file := filepath.Join(dir, "audio"+audioExtension(mediaType))
	if err = os.Symlink(path, file); err != nil {
		return "", err
	}
	args := make([]string, 0, len(cfg.Cmd)+1)
	substituted := false
	for _, a := range cfg.Cmd {
		if strings.Contains(a, "{file}") {
			substituted = true
			a = strings.ReplaceAll(a, "{file}", file)
		}
		args = append(args, a)
	}
	if !substituted {
		args = append(args, file)
	}
	ctx, cancel := context.WithTimeout(ctx, cfg.timeout())
	defer cancel()
	cmd := exec.CommandContext(ctx, args[0], args[1:]...)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			detail := clip(strings.TrimSpace(string(exit.Stderr)), 300)
			if detail != "" {
				return "", fmt.Errorf("transcription command failed: %s", detail)
			}
		}
		if ctx.Err() != nil {
			return "", fmt.Errorf("transcription command timed out")
		}
		return "", fmt.Errorf("transcription command: %v", err)
	}
	return strings.TrimSpace(clip(string(out), 1<<20)), nil
}

// silentWAV is half a second of 16 kHz mono silence, enough to exercise a transcriber.
func silentWAV() []byte { return silentWAVFor(500 * time.Millisecond) }

// silentWAVFor is d of 16 kHz mono 16-bit silence.
func silentWAVFor(d time.Duration) []byte {
	const rate = 16000
	samples := int(d.Seconds() * rate)
	data := samples * 2
	b := make([]byte, 44, 44+data)
	copy(b[0:], "RIFF")
	binary.LittleEndian.PutUint32(b[4:], uint32(36+data))
	copy(b[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(b[16:], 16)
	binary.LittleEndian.PutUint16(b[20:], 1) // PCM
	binary.LittleEndian.PutUint16(b[22:], 1) // mono
	binary.LittleEndian.PutUint32(b[24:], rate)
	binary.LittleEndian.PutUint32(b[28:], rate*2)
	binary.LittleEndian.PutUint16(b[32:], 2)
	binary.LittleEndian.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	binary.LittleEndian.PutUint32(b[40:], uint32(data))
	return append(b, make([]byte, data)...)
}

// transcribeTestAPI (POST /api/settings/transcribe/test) transcribes a silent clip through the
// saved setup, or through the settings in the body when there is one (so unsaved edits can be
// tried). It works even while voice notes are switched off. An empty transcript is a success.
func (h *Hub) transcribeTestAPI(w http.ResponseWriter, r *http.Request) {
	t := h.settings().Transcribe
	if body, _ := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20)); len(
		bytes.TrimSpace(body),
	) > 0 {
		v, err := decodeSection("transcribe", h.settingsDefaults(), body)
		if err != nil {
			fail(w, 400, err)
			return
		}
		t = *v.(*TranscribeSettings)
	}
	t.Enabled = true
	cfg, ok := t.config()
	if !ok {
		respond(w, 200, map[string]any{"ok": false, "ms": 0, "error": errNoTranscriber.Error()})
		return
	}
	f, err := os.CreateTemp("", "switchboard-transcribe-test-")
	if err != nil {
		fail(w, 500, err)
		return
	}
	defer os.Remove(f.Name())
	_, err = f.Write(silentWAV())
	f.Close()
	if err != nil {
		fail(w, 500, err)
		return
	}
	started := time.Now()
	_, err = transcribeWith(r.Context(), cfg, f.Name(), "audio/wav", nil, h.whisperGate)
	out := map[string]any{"ok": err == nil, "ms": time.Since(started).Milliseconds()}
	if err != nil {
		out["error"] = clip(err.Error(), 400)
	}
	respond(w, 200, out)
}
