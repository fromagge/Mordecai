package node

import (
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

const maxAnalysisImages = 5
const maxAnalysisImageBytes = 5 << 20

func imageFileName(index int, mediaType string) string {
	ext := map[string]string{
		"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
	}[mediaType]
	return fmt.Sprintf("image-%d%s", index+1, ext)
}

func (n *Node) writeAnalysisImages(images []proto.Image) (string, error) {
	if len(images) > maxAnalysisImages {
		return "", fmt.Errorf("at most %d images", maxAnalysisImages)
	}
	if err := os.MkdirAll(n.analysisDir(), 0700); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp(n.analysisDir(), "images-")
	if err != nil {
		return "", err
	}
	for i, img := range images {
		switch img.MediaType {
		case "image/png", "image/jpeg", "image/gif", "image/webp":
		default:
			os.RemoveAll(dir)
			return "", fmt.Errorf("unsupported image type %s", img.MediaType)
		}
		b, e := base64.StdEncoding.DecodeString(img.DataB64)
		if e != nil || len(b) == 0 || len(b) > maxAnalysisImageBytes {
			os.RemoveAll(dir)
			return "", fmt.Errorf("invalid image data")
		}
		if e = os.WriteFile(filepath.Join(dir, imageFileName(i, img.MediaType)), b, 0600); e != nil {
			os.RemoveAll(dir)
			return "", e
		}
	}
	return dir, nil
}

func imagePaths(input string, paths []string) string {
	var b strings.Builder
	b.WriteString(input)
	b.WriteString("\nScreenshot files, in the order listed above:\n")
	for _, p := range paths {
		fmt.Fprintf(&b, "- %s\n", p)
	}
	return b.String()
}
