package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestConfigureClientIP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	if err := ConfigureClientIP(r); err != nil {
		t.Fatal(err)
	}
	var got string
	r.GET("/ip", func(c *gin.Context) { got = c.ClientIP() })

	cases := []struct {
		name    string
		remote  string
		headers map[string]string
		want    string
	}{
		{
			name:    "Cloudflare header wins over a forged X-Forwarded-For",
			remote:  "10.1.2.3:4000",
			headers: map[string]string{"CF-Connecting-IP": "203.0.113.7", "X-Forwarded-For": "1.2.3.4, 203.0.113.7"},
			want:    "203.0.113.7",
		},
		{
			name:    "leftmost X-Forwarded-For entry is not trusted",
			remote:  "10.1.2.3:4000",
			headers: map[string]string{"X-Forwarded-For": "1.2.3.4, 198.51.100.9"},
			want:    "198.51.100.9",
		},
		{
			name:    "entries added by internal hops are skipped",
			remote:  "10.1.2.3:4000",
			headers: map[string]string{"X-Forwarded-For": "1.2.3.4, 198.51.100.9, 10.9.9.9"},
			want:    "198.51.100.9",
		},
		{
			name:    "a public peer cannot forward for anyone",
			remote:  "198.51.100.20:4000",
			headers: map[string]string{"X-Forwarded-For": "1.2.3.4"},
			want:    "198.51.100.20",
		},
		{
			name:   "no headers: the connection",
			remote: "127.0.0.1:5000",
			want:   "127.0.0.1",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/ip", nil)
			req.RemoteAddr = tc.remote
			for k, v := range tc.headers {
				req.Header.Set(k, v)
			}
			got = ""
			r.ServeHTTP(httptest.NewRecorder(), req)
			if got != tc.want {
				t.Errorf("ClientIP() = %q, want %q", got, tc.want)
			}
		})
	}
}
