// Fulmio weather widget PRO for Scriptable
// ==========================================
// Shows detailed current weather + 2h precipitation forecast
// Uses the Open-Meteo API with automatic weather model
//
// Installation:
// 1. Install the Scriptable app (free in the App Store)
// 2. Paste this script into Scriptable
// 3. Add a widget to the Home Screen → choose Scriptable → select this script
//
// Widget size: LARGE recommended for all details

// ==================== CONFIGURATION ====================
const CONFIG = {
    API_BASE: "https://api.open-meteo.com/v1/forecast",
    WEATHER_MODEL: "best_match",
    GRADIENT_START: "#1e40af",
    GRADIENT_END: "#4f46e5",
    CACHE_MINUTES: 15,
};

// ==================== WEATHER ICONS ====================
const WEATHER_ICONS = {
    0: "☀️", 1: "🌤️", 2: "⛅", 3: "☁️",
    45: "🌫️", 48: "🌫️",
    51: "🌧️", 53: "🌧️", 55: "🌧️", 56: "🌧️", 57: "🌧️",
    61: "🌧️", 63: "🌧️", 65: "🌧️", 66: "🌧️", 67: "🌧️",
    71: "🌨️", 73: "🌨️", 75: "❄️", 77: "🌨️",
    80: "🌦️", 81: "🌦️", 82: "⛈️",
    85: "�️", 86: "🌨️",
    95: "⛈️", 96: "⛈️", 99: "⛈️",
};

// Wind direction
const WIND_DIRECTIONS = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
function getWindDirection(degrees) {
    if (degrees == null) return "–";
    const idx = Math.round(degrees / 45) % 8;
    return WIND_DIRECTIONS[idx];
}

// UV index color
function getUVColor(uv) {
    if (uv >= 11) return "#7c3aed"; // Extreme
    if (uv >= 8) return "#dc2626";  // Very high
    if (uv >= 6) return "#ea580c";  // High
    if (uv >= 3) return "#eab308";  // Moderate
    return "#22c55e";               // Low
}

// ==================== GET LOCATION ====================
async function getLocation() {
    try {
        Location.setAccuracyToThreeKilometers();
        const location = await Location.current();
        return { latitude: location.latitude, longitude: location.longitude };
    } catch (e) {
        console.error("Standort-Fehler:", e);
        return { latitude: 52.52, longitude: 13.41 }; // Fallback: Berlin
    }
}

async function getLocationName(lat, lon) {
    try {
        const locations = await Location.reverseGeocode(lat, lon);
        if (locations && locations.length > 0) {
            const loc = locations[0];
            return loc.locality || loc.city || loc.name || "Unbekannt";
        }
    } catch (e) {
        console.error("Geocoding-Fehler:", e);
    }
    return "Aktueller Standort";
}

// ==================== FETCH WEATHER DATA ====================
async function fetchWeather(lat, lon) {
    const currentParams = [
        "temperature_2m",
        "relative_humidity_2m",
        "apparent_temperature",
        "weather_code",
        "wind_speed_10m",
        "wind_direction_10m",
        "wind_gusts_10m",
        "cloud_cover",
        "surface_pressure",
        "precipitation",
    ].join(",");

    const dailyParams = [
        "temperature_2m_max",
        "temperature_2m_min",
        "sunshine_duration",
        "uv_index_max",
        "precipitation_probability_max",
        "sunrise",
        "sunset",
    ].join(",");

    const url = CONFIG.API_BASE +
        "?latitude=" + lat +
        "&longitude=" + lon +
        "&current=" + currentParams +
        "&daily=" + dailyParams +
        "&hourly=dew_point_2m,precipitation_probability" +
        "&timezone=auto" +
        "&forecast_days=2" +
        "&models=" + CONFIG.WEATHER_MODEL;

    const req = new Request(url);
    const data = await req.loadJSON();

    if (!data || !data.current) {
        throw new Error("Keine Wetterdaten erhalten");
    }

    return data;
}

// ==================== CREATE WIDGET ====================
async function createWidget() {
    const widget = new ListWidget();

    // Gradient background
    const gradient = new LinearGradient();
    gradient.locations = [0, 1];
    gradient.colors = [
        new Color(CONFIG.GRADIENT_START),
        new Color(CONFIG.GRADIENT_END),
    ];
    widget.backgroundGradient = gradient;
    widget.setPadding(12, 14, 12, 14);

    try {
        const location = await getLocation();
        const locationName = await getLocationName(location.latitude, location.longitude);
        const weather = await fetchWeather(location.latitude, location.longitude);

        const current = weather.current;
        const daily = weather.daily;
        const hourly = weather.hourly;

        // Extract values
        const temp = current.temperature_2m;
        const feelsLike = current.apparent_temperature;
        const humidity = current.relative_humidity_2m;
        const windSpeed = current.wind_speed_10m;
        const windDir = current.wind_direction_10m;
        const windGusts = current.wind_gusts_10m;
        const cloudCover = current.cloud_cover;
        const pressure = current.surface_pressure;
        const precipNow = current.precipitation;
        const weatherCode = current.weather_code;

        const tempMin = daily.temperature_2m_min[0];
        const tempMax = daily.temperature_2m_max[0];
        const tempMaxTomorrow = daily.temperature_2m_max[1];
        const uvMax = daily.uv_index_max[0];
        const precipProb = daily.precipitation_probability_max[0];
        const sunrise = daily.sunrise[0];
        const sunset = daily.sunset[0];
        const sunshineSeconds = daily.sunshine_duration[0];
        const sunshineHours = sunshineSeconds ? (sunshineSeconds / 3600).toFixed(1) : "0";

        const dewPoint = hourly.dew_point_2m ? hourly.dew_point_2m[new Date().getHours()] : null;
        const weatherIcon = WEATHER_ICONS[weatherCode] || "🌡️";

        // ========== ROW 1: header with icon, temp, place ==========
        const topStack = widget.addStack();
        topStack.layoutHorizontally();
        topStack.centerAlignContent();

        const iconText = topStack.addText(weatherIcon);
        iconText.font = Font.systemFont(32);

        topStack.addSpacer(8);

        const tempStack = topStack.addStack();
        tempStack.layoutVertically();

        const tempText = tempStack.addText(temp.toFixed(1) + "°");
        tempText.font = Font.boldSystemFont(26);
        tempText.textColor = Color.white();

        const minMaxText = tempStack.addText(tempMin.toFixed(0) + "° / " + tempMax.toFixed(0) + "°");
        minMaxText.font = Font.systemFont(10);
        minMaxText.textColor = new Color("#93c5fd");

        topStack.addSpacer();

        const locationStack = topStack.addStack();
        locationStack.layoutVertically();

        const locText = locationStack.addText(locationName);
        locText.font = Font.mediumSystemFont(11);
        locText.textColor = Color.white();
        locText.rightAlignText();

        const updateText = locationStack.addText(new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }));
        updateText.font = Font.systemFont(9);
        updateText.textColor = new Color("#93c5fd");
        updateText.rightAlignText();

        widget.addSpacer(4);

        // ========== ROW 2: feels like + trend ==========
        const feelsLikeDiff = feelsLike - temp;
        const tempTrendDiff = Math.round(tempMaxTomorrow - tempMax);

        if (Math.abs(feelsLikeDiff) >= 2 || Math.abs(tempTrendDiff) >= 2) {
            const infoStack = widget.addStack();
            infoStack.layoutHorizontally();

            if (Math.abs(feelsLikeDiff) >= 2) {
                const feelsText = infoStack.addText("Gefühlt: " + feelsLike.toFixed(0) + "°");
                feelsText.font = Font.systemFont(9);
                feelsText.textColor = new Color("#fde68a");
            }

            if (Math.abs(feelsLikeDiff) >= 2 && Math.abs(tempTrendDiff) >= 2) {
                infoStack.addSpacer(8);
            }

            if (Math.abs(tempTrendDiff) >= 2) {
                const trendIcon = tempTrendDiff > 0 ? "↗️" : "↘️";
                const trendSign = tempTrendDiff > 0 ? "+" : "";
                const trendText = infoStack.addText(trendIcon + " Max. Temp. morgen " + trendSign + tempTrendDiff + "°");
                trendText.font = Font.systemFont(9);
                trendText.textColor = new Color("#a5f3fc");
            }

            infoStack.addSpacer();
            widget.addSpacer(4);
        }

        // ========== ROW 3: detailed stats (2x3 grid) ==========
        const statsGrid = widget.addStack();
        statsGrid.layoutHorizontally();
        statsGrid.spacing = 6;

        // Column 1
        const col1 = statsGrid.addStack();
        col1.layoutVertically();
        col1.spacing = 2;

        addStatBox(col1, "UV", uvMax.toFixed(1), getUVColor(uvMax));
        addStatBox(col1, "Druck", Math.round(pressure) + "hPa");

        // Column 2
        const col2 = statsGrid.addStack();
        col2.layoutVertically();
        col2.spacing = 2;

        addStatBox(col2, "Wind", getWindDirection(windDir) + " " + Math.round(windSpeed) + "km/h");
        addStatBox(col2, "Böen", Math.round(windGusts) + "km/h");

        // Column 3
        const col3 = statsGrid.addStack();
        col3.layoutVertically();
        col3.spacing = 2;

        addStatBox(col3, "☔", precipProb + "%");
        addStatBox(col3, "Regen", precipNow.toFixed(1) + "mm");

        widget.addSpacer(4);

        // ========== ROW 4: mini stats ==========
        const miniStats = widget.addStack();
        miniStats.layoutHorizontally();
        miniStats.spacing = 8;

        const miniItems = [
            { icon: "💧", value: humidity + "%" },
            { icon: "🌡️", value: dewPoint != null ? dewPoint.toFixed(0) + "°" : "–" },
            { icon: "☁️", value: Math.round(cloudCover) + "%" },
            { icon: "☀️", value: sunshineHours + "h" },
        ];

        for (const item of miniItems) {
            const t = miniStats.addText(item.icon + item.value);
            t.font = Font.systemFont(9);
            t.textColor = new Color("#e0e7ff", 0.85);
        }

        miniStats.addSpacer();

        widget.addSpacer(4);

        // ========== ROW 5: sunrise/sunset ==========
        const sunStack = widget.addStack();
        sunStack.layoutHorizontally();
        sunStack.centerAlignContent();

        const sunriseTime = new Date(sunrise).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
        const sunsetTime = new Date(sunset).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

        const sunText = sunStack.addText("🌅 " + sunriseTime + "  •  🌇 " + sunsetTime);
        sunText.font = Font.systemFont(9);
        sunText.textColor = new Color("#fbbf24");

        sunStack.addSpacer();

    } catch (error) {
        const errorText = widget.addText("⚠️ Fehler: " + (error.message || "Unbekannt"));
        errorText.font = Font.systemFont(12);
        errorText.textColor = Color.white();
    }

    widget.refreshAfterDate = new Date(Date.now() + CONFIG.CACHE_MINUTES * 60 * 1000);
    return widget;
}

// Helper: create a stat box
function addStatBox(parent, label, value, customColor) {
    const box = parent.addStack();
    box.layoutVertically();
    box.centerAlignContent();
    box.backgroundColor = new Color("#ffffff", 0.1);
    box.cornerRadius = 6;
    box.setPadding(4, 8, 4, 8);
    box.size = new Size(85, 28);

    const labelText = box.addText(label);
    labelText.font = Font.systemFont(8);
    labelText.textColor = new Color("#93c5fd");
    labelText.centerAlignText();

    const valueText = box.addText(value);
    valueText.font = Font.boldSystemFont(10);
    valueText.textColor = customColor ? new Color(customColor) : Color.white();
    valueText.centerAlignText();
}

// ==================== RUN SCRIPT ====================
const widget = await createWidget();

if (config.runsInWidget) {
    Script.setWidget(widget);
} else {
    // Preview - medium widget
    widget.presentMedium();
}

Script.complete();
