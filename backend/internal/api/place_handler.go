package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/places"
)

// GetPlace GET /api/weather/place?lat=&lon=&lang= names the place somebody is
// at. The list is built in, nobody else gets to know the coordinates. Without
// a place nearby, at sea for example, the answer is empty.
func GetPlace(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}
	place, found, err := places.Nearest(lat, lon, c.Query("lang"))
	if err != nil {
		internalError(c, err, "")
		return
	}
	if !found {
		c.JSON(http.StatusOK, gin.H{})
		return
	}
	c.JSON(http.StatusOK, gin.H{"name": place.Name, "region": place.Region, "country_code": place.Country})
}
