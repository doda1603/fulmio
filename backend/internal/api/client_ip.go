package api

import (
	"net/netip"

	"github.com/gin-gonic/gin"
)

// internalProxies are the address ranges of the hops inside the hosting
// platform. Only their X-Forwarded-For entries are trusted.
var internalProxies = []string{
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"100.64.0.0/10", // carrier-grade NAT, used inside some clouds
	"127.0.0.0/8",
	"::1/128",
	"fc00::/7",
}

// ConfigureClientIP makes c.ClientIP() return an address the client cannot
// choose. Login, registration, recovery and the public weather endpoints
// limit by it.
//
// On Render every request passes Cloudflare, which sets CF-Connecting-IP to
// the address it sees. Render itself passes a client-supplied X-Forwarded-For
// on unfiltered and only appends to it: with gin's default (trust every
// proxy) the leftmost, freely chosen entry won, so each attempt could claim a
// new address. Without the Cloudflare header (local runs) X-Forwarded-For is
// read from the right and only entries added by internal hops are skipped.
func ConfigureClientIP(r *gin.Engine) error {
	r.TrustedPlatform = gin.PlatformCloudflare
	return r.SetTrustedProxies(internalProxies)
}

// clientNetwork is what the limits count by. With IPv6 every connection has a
// whole /64 to itself, some 18 quintillion addresses: counted one by one there
// would be no limit at all.
func clientNetwork(ip string) string {
	address, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	if address = address.Unmap(); address.Is4() {
		return address.String()
	}
	network, err := address.WithZone("").Prefix(64)
	if err != nil {
		return ip
	}
	return network.String()
}
