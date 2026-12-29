package services

import (
	"math"
	"testing"
	"time"
)

const konradSampleXML = `<?xml version="1.0" ?>
<konrad3d data_model_name="KONRAD3D" data_model_version="1.7">
  <cells reference_time="2026-08-23T15:45:00Z" ensemble_member_id="0">
    <feature identifier="21" type="3D_reflectivity_feature">
      <geometry>
        <centroid_3d>
          <geodetic_coordinate>
            <latitude unit="degrees">48.00000</latitude>
            <longitude unit="degrees">10.00000</longitude>
          </geodetic_coordinate>
        </centroid_3d>
        <polygons_projected>
          <geodetic_coordinates>
            <polygon no="0" unit="degrees">
              <latitudes>48.04 48.04 47.96 47.96</latitudes>
              <longitudes>9.96 10.03 10.03 9.96</longitudes>
            </polygon>
          </geodetic_coordinates>
        </polygons_projected>
      </geometry>
      <intensity>
        <severity unit="severity_points">8</severity>
        <hail_flag>1</hail_flag>
        <heavy_rain_flag>0</heavy_rain_flag>
        <gust_flag>1</gust_flag>
        <maximum_estimated_wind_gust unit="km/h">88.5</maximum_estimated_wind_gust>
        <heavy_rain_potential unit="mm">-1000000000.00</heavy_rain_potential>
      </intensity>
      <lightning>
        <lightning_rate unit="strokes/5min">12</lightning_rate>
      </lightning>
      <mesocyclone>
        <mesocyclone_severity_index unit="severity_points">0</mesocyclone_severity_index>
        <number_assigned_mesocyclones>0</number_assigned_mesocyclones>
      </mesocyclone>
      <tracking>
        <number_detections>3</number_detections>
        <cell_speed unit="km/h">44.6</cell_speed>
      </tracking>
      <forecast>
        <centroid_forecasts>
        <centroid_forecast forecast_time="2026-08-23T15:50:00Z">
          <geodetic_coordinate>
            <latitude unit="degrees">48.00000</latitude>
            <longitude unit="degrees">10.05000</longitude>
          </geodetic_coordinate>
        </centroid_forecast>
        <centroid_forecast forecast_time="2026-08-23T15:55:00Z">
          <geodetic_coordinate>
            <latitude unit="degrees">48.00000</latitude>
            <longitude unit="degrees">10.10000</longitude>
          </geodetic_coordinate>
        </centroid_forecast>
        </centroid_forecasts>
      </forecast>
    </feature>
    <feature identifier="22" type="3D_reflectivity_feature">
      <geometry>
        <centroid_3d>
          <geodetic_coordinate>
            <latitude unit="degrees">50.00000</latitude>
            <longitude unit="degrees">8.00000</longitude>
          </geodetic_coordinate>
        </centroid_3d>
      </geometry>
      <intensity>
        <severity unit="severity_points">0</severity>
        <hail_flag>0</hail_flag>
        <heavy_rain_flag>1</heavy_rain_flag>
        <gust_flag>0</gust_flag>
        <maximum_estimated_wind_gust unit="km/h">40</maximum_estimated_wind_gust>
        <heavy_rain_potential unit="mm">12.5</heavy_rain_potential>
      </intensity>
      <lightning>
        <lightning_rate unit="strokes/5min">0</lightning_rate>
      </lightning>
      <mesocyclone>
        <mesocyclone_severity_index unit="severity_points">3</mesocyclone_severity_index>
        <number_assigned_mesocyclones>1</number_assigned_mesocyclones>
      </mesocyclone>
      <tracking>
        <number_detections>1</number_detections>
        <cell_speed unit="km/h">30</cell_speed>
      </tracking>
      <forecast>
        <centroid_forecasts>
        </centroid_forecasts>
      </forecast>
    </feature>
  </cells>
</konrad3d>`

func TestParseKonradXML(t *testing.T) {
	issued, cells, err := parseKonradXML([]byte(konradSampleXML))
	if err != nil {
		t.Fatal(err)
	}
	if got := issued.UTC().Format(time.RFC3339); got != "2026-08-23T15:45:00Z" {
		t.Fatalf("issued = %s", got)
	}
	if len(cells) != 2 {
		t.Fatalf("cells = %d, want 2", len(cells))
	}

	c := cells[0]
	if c.ID != "21" || c.Lat != 48 || c.Lon != 10 {
		t.Fatalf("cell = %+v", c)
	}
	if !c.Hail || !c.Gust || c.HeavyRain {
		t.Fatalf("flags = hail:%v gust:%v rain:%v", c.Hail, c.Gust, c.HeavyRain)
	}
	if c.MaxGustKmh != 88.5 {
		t.Fatalf("maxGust = %v", c.MaxGustKmh)
	}
	if c.HeavyRainMm != 0 {
		t.Fatalf("sentinel should map to 0, got %v", c.HeavyRainMm)
	}
	if c.SeverityPoints != 8 || c.LightningRate != 12 || c.SpeedKmh != 44.6 {
		t.Fatalf("metrics = %+v", c)
	}
	if len(c.Polygon) != 4 {
		t.Fatalf("polygon = %v", c.Polygon)
	}
	if c.Polygon[0][0] != 9.96 || c.Polygon[0][1] != 48.04 {
		t.Fatalf("polygon[0] = %v, want [9.96 48.04]", c.Polygon[0])
	}
	if len(c.Forecasts) != 2 || c.Forecasts[0].Lon != 10.05 {
		t.Fatalf("forecasts = %+v", c.Forecasts)
	}

	second := cells[1]
	if !second.HeavyRain || second.HeavyRainMm != 12.5 {
		t.Fatalf("heavy rain = %+v", second)
	}
	if !second.Mesocyclone {
		t.Fatal("mesocyclone expected")
	}
}

func TestAssessKonradCells_overhead(t *testing.T) {
	_, cells, err := parseKonradXML([]byte(konradSampleXML))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 8, 23, 15, 45, 0, 0, time.UTC)
	got := assessKonradCells(cells, 48.0, 10.0, now)
	if len(got) != 1 {
		t.Fatalf("assessed = %d, want 1 (cell 22 too far)", len(got))
	}
	if !got[0].Overhead {
		t.Fatal("expected overhead at cell centroid")
	}
	if got[0].DistanceKm > konradOverheadDistance {
		t.Fatalf("distance = %v", got[0].DistanceKm)
	}
}

func TestAssessKonradCells_approachingEastbound(t *testing.T) {
	_, cells, err := parseKonradXML([]byte(konradSampleXML))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 8, 23, 15, 45, 0, 0, time.UTC)
	// Query point sits on the eastbound path, ~3.7 km east of the centroid.
	got := assessKonradCells(cells, 48.0, 10.05, now)
	if len(got) != 1 {
		t.Fatalf("assessed = %d, want 1", len(got))
	}
	a := got[0]
	if a.Overhead {
		t.Fatal("should not be overhead")
	}
	if !a.Approaching {
		t.Fatal("cell path crosses the point — expected approaching")
	}
	if a.EtaMinutes < 4 || a.EtaMinutes > 6 {
		t.Fatalf("eta = %d, want ~5", a.EtaMinutes)
	}
	if a.ClosestApproachKm > 1 {
		t.Fatalf("closest = %v, want ~0", a.ClosestApproachKm)
	}
}

func TestAssessKonradCells_recedingNotApproaching(t *testing.T) {
	_, cells, err := parseKonradXML([]byte(konradSampleXML))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 8, 23, 15, 45, 0, 0, time.UTC)
	// Point behind the moving cell (west of it) — cell moves away.
	got := assessKonradCells(cells, 48.0, 9.9, now)
	if len(got) != 1 {
		t.Fatalf("assessed = %d, want 1", len(got))
	}
	if got[0].Approaching {
		t.Fatal("receding cell must not be approaching")
	}
}

func TestAssessKonradCells_pointInPolygon(t *testing.T) {
	_, cells, err := parseKonradXML([]byte(konradSampleXML))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 8, 23, 15, 45, 0, 0, time.UTC)
	// Point inside the fixture polygon but ~4 km from the centroid:
	// only the polygon (not the 3 km radius) can make it overhead.
	got := assessKonradCells(cells, 48.035, 10.02, now)
	if len(got) != 1 {
		t.Fatalf("assessed = %d, want 1", len(got))
	}
	if got[0].DistanceKm <= konradOverheadDistance {
		t.Fatalf("distance = %v, want > 3 km for a meaningful polygon test", got[0].DistanceKm)
	}
	if !got[0].Overhead {
		t.Fatal("point inside polygon should count as overhead")
	}
}

func TestGetCellsForPoint_emptyIsAvailable(t *testing.T) {
	// A successful fetch with zero detected cells is a valid state
	// (no convection over Germany), not "data unavailable".
	svc := &DWDKonrad3DService{}
	svc.cells = nil
	svc.hasData = true
	svc.issuedAt = time.Date(2026, 8, 24, 16, 0, 0, 0, time.UTC)
	svc.fetchedAt = time.Now()

	res := svc.GetCellsForPoint(52.52, 13.41)
	if !res.Available {
		t.Fatalf("empty cell set should be available, got %+v", res)
	}
	if len(res.Cells) != 0 {
		t.Fatalf("cells = %d, want 0", len(res.Cells))
	}
}

// Older / flattened layout: centroid_forecasts as a direct child of <feature>.
const konradFlatForecastXML = `<?xml version="1.0" ?>
<konrad3d data_model_name="KONRAD3D" data_model_version="1.7">
  <cells reference_time="2026-08-23T15:45:00Z" ensemble_member_id="0">
    <feature identifier="99" type="3D_reflectivity_feature">
      <geometry>
        <centroid_3d>
          <geodetic_coordinate>
            <latitude unit="degrees">48.00000</latitude>
            <longitude unit="degrees">10.00000</longitude>
          </geodetic_coordinate>
        </centroid_3d>
      </geometry>
      <intensity>
        <severity unit="severity_points">1</severity>
        <hail_flag>0</hail_flag>
        <heavy_rain_flag>0</heavy_rain_flag>
        <gust_flag>0</gust_flag>
      </intensity>
      <tracking>
        <number_detections>1</number_detections>
        <cell_speed unit="km/h">20</cell_speed>
      </tracking>
      <centroid_forecasts>
        <centroid_forecast forecast_time="2026-08-23T15:50:00Z">
          <geodetic_coordinate>
            <latitude unit="degrees">48.01000</latitude>
            <longitude unit="degrees">10.02000</longitude>
          </geodetic_coordinate>
        </centroid_forecast>
      </centroid_forecasts>
    </feature>
  </cells>
</konrad3d>`

func TestParseKonradXML_flatCentroidForecasts(t *testing.T) {
	_, cells, err := parseKonradXML([]byte(konradFlatForecastXML))
	if err != nil {
		t.Fatal(err)
	}
	if len(cells) != 1 {
		t.Fatalf("cells = %d", len(cells))
	}
	if len(cells[0].Forecasts) != 1 || cells[0].Forecasts[0].Lon != 10.02 {
		t.Fatalf("flat forecasts = %+v", cells[0].Forecasts)
	}
}

func TestZipLonLat(t *testing.T) {
	if got := zipLonLat("10.0 10.1", "48.0 48.1"); len(got) != 2 {
		t.Fatalf("zip = %v", got)
	}
	if got := zipLonLat("10.0", "48.0 48.1"); got != nil {
		t.Fatalf("mismatch should be nil, got %v", got)
	}
	if got := zipLonLat("x", "y"); got != nil {
		t.Fatalf("invalid should be nil, got %v", got)
	}
}

func TestHaversineKm(t *testing.T) {
	d := haversineKm(48.0, 10.0, 48.0, 10.0)
	if d != 0 {
		t.Fatalf("same point = %v", d)
	}
	// 1 degree latitude ≈ 111 km
	d = haversineKm(48.0, 10.0, 49.0, 10.0)
	if math.Abs(d-111.2) > 1 {
		t.Fatalf("1 deg lat = %v", d)
	}
}

func TestParseKonradXML_heading(t *testing.T) {
	_, cells, err := parseKonradXML([]byte(konradSampleXML))
	if err != nil {
		t.Fatal(err)
	}
	if len(cells) == 0 || cells[0].HeadingDeg == nil {
		t.Fatal("expected a heading for the eastbound sample cell")
	}
	if h := *cells[0].HeadingDeg; h < 80 || h > 100 {
		t.Fatalf("heading = %v, want ~90 (east)", h)
	}
}

func TestKonradHeading(t *testing.T) {
	at := time.Date(2026, 8, 23, 16, 0, 0, 0, time.UTC)
	north := KonradCell{Lat: 50, Lon: 10, Forecasts: []KonradForecast{{Time: at, Lat: 50.1, Lon: 10}}}
	if h := konradHeading(north); h == nil || *h != 0 {
		t.Fatalf("north heading = %v, want 0", h)
	}
	southwest := KonradCell{Lat: 50, Lon: 10, Forecasts: []KonradForecast{{Time: at, Lat: 49.95, Lon: 9.93}}}
	if h := konradHeading(southwest); h == nil || *h < 215 || *h > 230 {
		t.Fatalf("southwest heading = %v, want ~222", h)
	}
	still := KonradCell{Lat: 50, Lon: 10, Forecasts: []KonradForecast{{Time: at, Lat: 50.001, Lon: 10.001}}}
	if h := konradHeading(still); h != nil {
		t.Fatalf("stationary cell heading = %v, want nil", *h)
	}
	if h := konradHeading(KonradCell{Lat: 50, Lon: 10}); h != nil {
		t.Fatal("cell without forecasts should have no heading")
	}
}
