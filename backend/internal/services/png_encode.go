package services

import (
	"bytes"
	"image"
	"image/png"
	"sync"
)

// pngEncoder writes the radar and cloud overlays. BestCompression keeps them
// small on the phone, but every new encoder builds about 1.4 MB of deflate
// state. A radar map has 25 frames, so without the pool one map allocated
// 35 MB for that alone; with it the state is reused across frames and requests.
var pngEncoder = png.Encoder{CompressionLevel: png.BestCompression, BufferPool: &pngBufferPool{}}

type pngBufferPool struct{ pool sync.Pool }

func (p *pngBufferPool) Get() *png.EncoderBuffer {
	b, _ := p.pool.Get().(*png.EncoderBuffer)
	return b
}

func (p *pngBufferPool) Put(b *png.EncoderBuffer) { p.pool.Put(b) }

// encodePNG returns img as a PNG with the shared encoder.
func encodePNG(img image.Image) ([]byte, error) {
	var buf bytes.Buffer
	if err := pngEncoder.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
