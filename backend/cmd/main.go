package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime/debug"
	"strings"
	"syscall"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/api"
	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/middleware"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
	"fulmio/backend/internal/services"
	"fulmio/backend/internal/storage"
)

// defaultMemoryLimit is the Go soft memory limit when GOMEMLIMIT is unset. It
// stays below the 512 MB of the server, so the GC collects in time instead of
// letting the heap grow to twice its live size.
const defaultMemoryLimit = 384 << 20

func main() {
	// The runtime applies GOMEMLIMIT only from the process environment, not from .env.
	if _, ok := os.LookupEnv("GOMEMLIMIT"); !ok {
		debug.SetMemoryLimit(defaultMemoryLimit)
	}

	// Load .env file (from cmd directory)
	if err := config.LoadEnvFile(".env"); err != nil {
		log.Fatalf("Failed to load .env file: %v", err)
	}

	// The one account that decides about reports in Crew (see models/superadmin.go)
	models.SetSuperadmin(os.Getenv("SUPERADMIN"))
	models.SetCrewEncryption(os.Getenv("CREW_ENCRYPTION"))

	// Load database configuration
	dbConfig, err := db.GetConfigFromEnv()
	if err != nil {
		log.Fatalf("Failed to load database configuration: %v", err)
	}

	// Connect to database
	database, err := db.NewConnection(dbConfig)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	defer database.Close()

	// Initialize repositories
	favoriteRepo := repository.NewFavoriteRepository(database)
	userRepo := repository.NewUserRepository(database)
	pushRepo := repository.NewPushRepository(database)
	shoppingListRepo := repository.NewShoppingListRepository(database)
	coursesRepo := repository.NewCoursesRepository(database)
	financePlanRepo := repository.NewFinancePlanRepository(database)
	// Ensure push schema exists
	if err := pushRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure push schema: %v", err)
	}

	// Ensure favorites schema (sort settings table)
	if err := favoriteRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure favorites schema: %v", err)
	}

	vault, err := repository.NewPasswordVault(os.Getenv("PASSWORD_SECRET"))
	if err != nil {
		log.Fatalf("PASSWORD_SECRET: %v", err)
	}
	if vault == nil {
		log.Print("[WARN] PASSWORD_SECRET is not set: weak passwords could be guessed from a copy of the database. Make one: openssl rand -base64 48")
	}
	userRepo.UseVault(vault)

	// Ensure users schema (is_admin)
	if err := userRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure users schema: %v", err)
	}

	// Ensure shopping list schema exists
	if err := shoppingListRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure shopping list schema: %v", err)
	}

	// Ensure courses schema exists
	if err := coursesRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure courses schema: %v", err)
	}

	// Initialize forex repository and ensure schema exists
	forexRepo := repository.NewForexRepository(database)
	if err := forexRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure forex schema: %v", err)
	}

	if err := financePlanRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure finance plan schema: %v", err)
	}

	crewRepo := repository.NewCrewRepository(database)
	if err := crewRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure crew schema: %v", err)
	}

	// Who has agreed that something of theirs goes to an AI of another company
	aiConsentRepo := repository.NewAIConsentRepository(database)
	if err := aiConsentRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure ai_consents schema: %v", err)
	}

	// Initialize Analytics repository and ensure schema exists
	analyticsRepo := repository.NewAnalyticsRepository(database)
	if err := analyticsRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure analytics schema: %v", err)
	}

	consensusWeightsRepo := repository.NewConsensusWeightsRepository(database)
	if err := consensusWeightsRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure consensus weights schema: %v", err)
	}

	// Initialize Consumption (Verbrauchstracker) repository and ensure schema exists
	consumptionRepo := repository.NewConsumptionRepository(database)
	if err := consumptionRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure consumption schema: %v", err)
	}

	// Initialize invite links repository and ensure schema exists
	inviteRepo := repository.NewInviteRepository(database)
	if err := inviteRepo.EnsureSchema(); err != nil {
		log.Fatalf("Failed to ensure invite schema: %v", err)
	}

	// Initialize handlers
	favoritesHandler := api.NewFavoritesHandler(favoriteRepo)
	authHandler := api.NewAuthHandler(userRepo)
	authHandler.SetInviteRepository(inviteRepo)
	inviteHandler := api.NewInviteHandler(inviteRepo)
	weatherService := services.NewWeatherService()
	consensusWeightsHandler := api.NewConsensusWeightsHandler(consensusWeightsRepo)
	adminStatusHandler := api.NewAdminStatusHandler(userRepo, weatherService)
	shoppingListHandler := api.NewShoppingListHandler(shoppingListRepo)
	coursesService := services.NewCoursesService()
	coursesHandler := api.NewCoursesHandler(coursesRepo, coursesService)
	financePlanHandler := api.NewFinancePlanHandler(financePlanRepo)
	forexHandler := api.NewForexHandler()
	userForex := api.NewForexUserHandler(forexRepo)
	consumptionHandler := api.NewConsumptionHandler(consumptionRepo)
	dwdPollenService := services.NewDWDPollenService()
	meteoalarmService := services.NewMeteoalarmService()
	dwdPollenHandler := api.NewDWDPollenHandler(dwdPollenService)
	weatherWarningsService := services.NewWeatherWarningsService()
	weatherWarningsHandler := api.NewWeatherWarningsHandler(weatherWarningsService, meteoalarmService)
	dwdRadarNowcastService := services.NewDWDRadarNowcastService()
	dwdHymecNGService := services.NewDWDHymecNGService()
	dwdRadarNowcastHandler := api.NewDWDRadarNowcastHandler(dwdRadarNowcastService, dwdHymecNGService)
	dwdKonrad3DService := services.NewDWDKonrad3DService()
	dwdKonrad3DHandler := api.NewDWDKonrad3DHandler(dwdKonrad3DService)
	satCloudHandler := api.NewSatCloudHandler(services.NewSatCloudService())
	sunshineService := services.NewSunshineService()
	sunshineHandler := api.NewSunshineHandler(sunshineService)
	stationService := services.NewStationService()
	calibrationService := services.NewCalibrationService(stationService, sunshineService)
	stationHandler := api.NewStationHandler(stationService, calibrationService)
	bathymetryService := services.NewBathymetryService()
	bathymetryHandler := api.NewBathymetryHandler(bathymetryService)
	dashboardHandler := api.NewDashboardHandler(shoppingListRepo, coursesRepo, consumptionRepo, financePlanRepo)
	analyticsHandler := api.NewAnalyticsHandler(analyticsRepo)

	// The older bucket: Crew reads from it what was stored before it had one of
	// its own, and stores there without one (optional, the app works without it)
	s3Store, s3Err := storage.NewS3Storage()
	if s3Err != nil {
		log.Printf("[WARN] S3 storage not configured: %v", s3Err)
	}

	// Background jobs and the server run until SIGTERM (Render sends it on
	// every deploy) or Ctrl+C.
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	notifier := services.NewPushNotifier(pushRepo, favoriteRepo, userRepo, consumptionRepo, weatherWarningsService, dwdRadarNowcastService, dwdKonrad3DService, sunshineService, dwdPollenService, meteoalarmService)
	notifier.SetPrecipTypes(dwdHymecNGService)
	widgetService := services.NewWidgetService(favoriteRepo, userRepo, consensusWeightsRepo, weatherWarningsService, meteoalarmService, calibrationService)
	notifier.SetDayConsensus(widgetService)

	corsOrigins := os.Getenv("CORS_ORIGINS")
	if corsOrigins == "" {
		corsOrigins = "http://localhost:5173,http://localhost:3000,https://superapp-io32.onrender.com,https://www.fulmio.de,https://fulmio.de"
	}
	allowedOrigins := api.AllowedOrigins(corsOrigins)

	notifier.StartDailyScheduler(ctx)
	// The DWD loops all refresh every 5 minutes; offset them so their
	// downloads and parsing do not hit memory at the same moment.
	dwdRadarNowcastService.Start(ctx)
	startAfter(ctx, 100*time.Second, dwdHymecNGService.Start)
	startAfter(ctx, 200*time.Second, dwdKonrad3DService.Start)

	notifier.SetFinanceReminders(financePlanRepo)
	notifier.SetShoppingNotifications(shoppingListRepo)
	shoppingListHandler.SetTripNotifier(notifier.SendShoppingTrip)

	// Crew: channels with a live connection per open device
	crewHub := services.NewCrewHub()
	crewHandler := api.NewCrewHandler(crewRepo, userRepo, crewHub, services.NewCrewPusher(notifier, crewRepo), authHandler, allowedOrigins)
	crewFiles, crewFilesErr := storage.NewCrewStore(s3Store)
	if crewFilesErr != nil {
		log.Printf("[WARN] Crew: %v", crewFilesErr)
	}
	if crewFiles != nil {
		// Between the DWD loops: older files may have to move
		startAfter(ctx, 150*time.Second, crewHandler.SetFiles(crewFiles).Start)
	}
	openRouter := services.NewOpenRouter()
	if !openRouter.Ready() {
		log.Printf("[WARN] OPENROUTER_API_KEY not set, the agents of Crew cannot answer")
	}
	crewEngine := services.NewCrewEngine(crewRepo, userRepo, crewHub, openRouter)
	if crewFiles != nil {
		crewEngine.SetImages(crewFiles.Get)
	}
	crewVault, err := services.NewCrewVault(os.Getenv("CREW_KEY_SECRET"))
	if err != nil {
		log.Printf("[WARN] Crew: %v, servers cannot have an OpenRouter account of their own", err)
	}
	crewHandler.SetAgents(crewEngine, openRouter, crewVault)
	crewHandler.SetVoice(services.NewCrewVoice(), services.NewCrewICE())
	crewEngine.Start(ctx)
	crewHandler.StartModelRefresh(ctx)
	crewHandler.StartCallWatch(ctx)
	startAfter(ctx, 170*time.Second, crewHandler.StartReportWatch)
	startAfter(ctx, 190*time.Second, analyticsRepo.StartCleanup)

	// Soon after the start: until then nobody can install the app or update it
	appReleases, err := services.NewAppReleases(os.Getenv("APP_ANDROID_RELEASES"))
	if err != nil {
		log.Printf("[WARN] No app for Android on this server: %v", err)
	}
	if appReleases != nil {
		startAfter(ctx, 5*time.Second, appReleases.Start)
	}
	accountHandler := api.NewAccountHandler(userRepo, repository.NewAccountRepository(database), financePlanRepo, crewHandler)
	adminHandler := api.NewAdminHandler(userRepo, accountHandler)
	context.AfterFunc(ctx, crewHub.Close)

	pushHandler := api.NewPushHandler(pushRepo, notifier)
	widgetHandler := api.NewWidgetHandler(pushRepo, widgetService)

	// Setup Gin router (like gin.Default(), but the access log skips invite lookups,
	// whose path contains the plaintext invite token)
	r := gin.New()
	if err := api.ConfigureClientIP(r); err != nil {
		log.Fatalf("client IP setup: %v", err)
	}
	r.Use(gin.LoggerWithConfig(gin.LoggerConfig{
		Skip: func(c *gin.Context) bool {
			path := c.Request.URL.Path
			return strings.HasPrefix(path, "/api/auth/invite/") || strings.HasPrefix(path, "/api/crew/invites/")
		},
		// Coordinates and what people search for
		SkipQueryString: true,
	}), gin.Recovery())

	r.Use(api.RejectEmptyParams())

	// Limit request body size to prevent DoS via huge payloads
	// 11 MB for multipart uploads (photos), 26 MB for files of Crew, 1 MB for everything else
	crewUploads := regexp.MustCompile(api.CrewUploads)
	r.Use(func(c *gin.Context) {
		limit := int64(1 << 20) // 1 MB default
		if strings.Contains(c.Request.URL.Path, "/photos/upload") {
			limit = 11 << 20 // 11 MB for photo uploads
		} else if crewUploads.MatchString(c.Request.URL.Path) {
			limit = models.CrewMaxFileSize + 1<<20
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		c.Next()
	})

	// Prevent caching for API responses (critical for E2EE chat correctness)
	r.Use(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/api/") {
			c.Header("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate")
			c.Header("Pragma", "no-cache")
			c.Header("Expires", "0")
		}
		c.Next()
	})

	// Crowds of Crew wait here, before gzip takes memory for each of them
	r.Use(api.CrewQueue(api.CrewAtOnce))

	// Enable gzip compression for API responses and static assets.
	// Already-compressed formats are excluded (gzipping them wastes CPU).
	r.Use(gzip.Gzip(gzip.DefaultCompression, gzip.WithExcludedExtensions([]string{
		".png", ".gif", ".jpeg", ".jpg", ".webp", ".avif", ".woff", ".woff2", ".zip", ".gz", ".mp4", ".apk",
	}), gzip.WithExcludedPaths([]string{"/api/crew/files/", "/api/crew/admin/files/"}), gzip.WithExcludedPathsRegexs([]string{api.CrewUploads})))

	// Cache headers for static frontend assets. Vite emits hashed filenames
	// under /_app/immutable/, so those can be cached forever. The HTML shell,
	// service worker and manifest must always be revalidated so app updates
	// propagate.
	r.Use(func(c *gin.Context) {
		p := c.Request.URL.Path
		switch {
		case strings.HasPrefix(p, "/api/"):
			// API cache headers are handled above
		case strings.HasPrefix(p, "/_app/immutable/"):
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		case strings.HasPrefix(p, "/fonts/") || strings.HasPrefix(p, "/splash/") || strings.HasPrefix(p, "/weathericons/"):
			c.Header("Cache-Control", "public, max-age=604800")
		case p == "/favicon.svg" || p == "/apple-touch-icon.png" || p == "/icon-192.png" || p == "/icon-512.png" || p == "/badge-96.png":
			c.Header("Cache-Control", "public, max-age=86400")
		case p == "/" || p == "/index.html" || p == "/service-worker.js" || strings.HasSuffix(p, ".webmanifest"):
			c.Header("Cache-Control", "no-cache")
		}
		c.Next()
	})

	// Add UTF-8 middleware
	r.Use(func(c *gin.Context) {
		// Only set JSON content type for API responses.
		path := c.Request.URL.Path
		if strings.HasPrefix(path, "/api/") {
			c.Header("Content-Type", "application/json; charset=utf-8")
		}
		c.Next()
	})

	// Security headers
	r.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Header("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self), geolocation=(self)")
		c.Next()
	})

	// Add CORS middleware
	r.Use(cors.New(cors.Config{
		AllowOrigins:     allowedOrigins,
		CustomSchemas:    []string{api.IOSAppScheme},
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Accept", "Authorization", "X-User-ID"},
		ExposeHeaders:    []string{"Content-Length", "X-Weather-From-Cache", "X-Forex-From-Cache"},
		AllowCredentials: true,
	}))

	// Visitor analytics tracking (runs on every request, async)
	r.Use(middleware.AnalyticsMiddleware(analyticsRepo))

	// Module usage tracking (runs after auth sets user context)
	r.Use(middleware.ModuleTrackingMiddleware(analyticsRepo))

	// Health check endpoint
	r.GET("/api/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":   "ok",
			"database": "connected",
			"service":  "Fulmio Weather API",
		})
	})

	// Which versions of the apps in the stores still fit this server
	r.GET("/api/app/versions", api.AppVersions(os.Getenv, appReleases))
	// The app for Android from our own page, see mobile/README.md
	androidApp := []gin.HandlerFunc{api.IPRateLimitPerMinute(20), api.AndroidApp(appReleases)}
	r.GET("/api/app/android/"+services.AppReleaseFile, androidApp...)
	r.HEAD("/api/app/android/"+services.AppReleaseFile, androidApp...)

	// Authentication routes (public)
	authGroup := r.Group("/api/auth")
	passwordCheck := api.PasswordCheckLimit()
	{
		authGroup.POST("/login", authHandler.Login)
		authGroup.POST("/salt", api.IPRateLimitPerMinute(30), authHandler.Salt)
		authGroup.POST("/register", authHandler.Register)
		authGroup.POST("/recover/open", authHandler.OpenRecovery)
		authGroup.POST("/recover", authHandler.RecoverPassword)
		authGroup.GET("/pow-challenge", api.IPRateLimitPerMinute(20), authHandler.GetPowChallenge)
		authGroup.GET("/invite/:token", inviteHandler.GetInvite)
		authGroup.POST("/logout", middleware.AuthMiddleware(authHandler, userRepo), authHandler.Logout)
		authGroup.GET("/me", middleware.AuthMiddleware(authHandler, userRepo), authHandler.GetCurrentUser)
		authGroup.PUT("/theme", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateThemePreference)
		authGroup.PUT("/language", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateLanguage)
		authGroup.PUT("/weather-model", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateWeatherModel)
		authGroup.PUT("/weather-view-mode", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateWeatherViewMode)
		authGroup.PUT("/gps-default", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateUseGpsDefault)
		authGroup.PUT("/dashboard-order", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateDashboardWidgetOrder)
		authGroup.PUT("/enabled-modules", middleware.AuthMiddleware(authHandler, userRepo), authHandler.UpdateEnabledModules)
		authGroup.PUT("/change-password", middleware.AuthMiddleware(authHandler, userRepo), passwordCheck, authHandler.ChangePassword)
		authGroup.POST("/keys/open", middleware.AuthMiddleware(authHandler, userRepo), passwordCheck, authHandler.OpenKeys)
		authGroup.PUT("/keys", middleware.AuthMiddleware(authHandler, userRepo), passwordCheck, authHandler.PutKey)
		authGroup.PUT("/keys/password", middleware.AuthMiddleware(authHandler, userRepo), passwordCheck, authHandler.RewrapKey)
		authGroup.POST("/generate-recovery", middleware.AuthMiddleware(authHandler, userRepo), passwordCheck, authHandler.GenerateRecoveryCode)
		authGroup.POST("/delete-account", middleware.AuthMiddleware(authHandler, userRepo), passwordCheck, accountHandler.DeleteOwn)
	}

	// Push routes
	pushGroup := r.Group("/api/push")
	{
		// Public key can be fetched without auth (no user context required)
		pushGroup.GET("/public-key", pushHandler.GetPublicKey)
	}

	// Protected Push routes (require user context)
	pushProtected := r.Group("/api/push")
	pushProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		pushProtected.POST("/subscribe", api.UserRateLimitPerMinute(20), pushHandler.Subscribe)
		pushProtected.DELETE("/subscribe", pushHandler.Unsubscribe)
		pushProtected.GET("/status", pushHandler.Status)
		pushProtected.PUT("/devices/:id/off", pushHandler.SwitchOffDevice)
		pushProtected.POST("/test", api.UserRateLimitPerMinute(6), pushHandler.TestDevice)
		pushProtected.PUT("/quiet-hours", pushHandler.PutQuietHours)
		pushProtected.POST("/send-now", api.UserRateLimitPerMinute(6), pushHandler.SendNow)
		pushProtected.GET("/preferences", pushHandler.GetPreferences)
		pushProtected.PUT("/preferences", pushHandler.PutPreferences)
		pushProtected.GET("/widget-token", pushHandler.GetWidgetToken)
		pushProtected.POST("/widget-token", pushHandler.CreateWidgetToken)
		pushProtected.DELETE("/widget-token", pushHandler.DeleteWidgetToken)
	}

	// Protected Favorites API routes (Weather locations)
	favoritesGroup := r.Group("/api/favorites")
	favoritesGroup.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		favoritesGroup.GET("", favoritesHandler.GetFavorites)
		favoritesGroup.POST("", favoritesHandler.CreateFavorite)
		favoritesGroup.GET("/search", favoritesHandler.SearchFavorites)
		favoritesGroup.GET("/default", favoritesHandler.GetDefaultFavorite)
		favoritesGroup.GET("/settings", favoritesHandler.GetSortSettings)
		favoritesGroup.GET("/:id", favoritesHandler.GetFavorite)
		favoritesGroup.PUT("/:id", favoritesHandler.UpdateFavorite)
		favoritesGroup.PUT("/settings", favoritesHandler.UpdateSortSettings)
		favoritesGroup.PUT("/:id/default", favoritesHandler.SetDefaultFavorite)
		favoritesGroup.DELETE("/:id", favoritesHandler.DeleteFavorite)
	}

	// Protected Dashboard route (aggregated data)
	dashboardProtected := r.Group("/api/dashboard")
	dashboardProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		dashboardProtected.GET("", dashboardHandler.GetDashboard)
	}

	// Protected Weather routes
	weatherProtected := r.Group("/api/weather")
	weatherProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		weatherProtected.GET("/consensus-weights", consensusWeightsHandler.Get)
		weatherProtected.PUT("/consensus-weights", consensusWeightsHandler.Put)
		weatherProtected.DELETE("/consensus-weights", consensusWeightsHandler.Delete)
	}

	// Protected Shopping List routes (legacy item-based)
	shoppingListProtected := r.Group("/api/shopping-list")
	shoppingListProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		shoppingListProtected.GET("", shoppingListHandler.ListItems)
		shoppingListProtected.POST("", shoppingListHandler.CreateItem)
		shoppingListProtected.GET("/stats", shoppingListHandler.PurchaseStats)
		shoppingListProtected.PUT("/reorder", shoppingListHandler.ReorderItems)
		shoppingListProtected.PUT("/:id", shoppingListHandler.UpdateItem)
		shoppingListProtected.PUT("/:id/purchased", shoppingListHandler.SetPurchased)
		shoppingListProtected.PUT("/:id/unavailable", shoppingListHandler.SetUnavailable)
		shoppingListProtected.DELETE("/:id", shoppingListHandler.DeleteItem)
	}

	// Shopping Lists routes (new list-based with sharing)
	shoppingListsProtected := r.Group("/api/shopping-lists")
	shoppingListsProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		shoppingListsProtected.GET("", shoppingListHandler.GetLists)
		shoppingListsProtected.POST("", shoppingListHandler.CreateList)
		shoppingInvite := api.UserRateLimit(30, 10*time.Minute, "Das war gerade sehr oft. Bitte später noch einmal.")
		shoppingListsProtected.POST("/invitation", shoppingInvite, shoppingListHandler.Invitation)
		shoppingListsProtected.POST("/join", shoppingInvite, shoppingListHandler.JoinList)
		// A trip can push to other people, so it has a budget
		shoppingListsProtected.PUT("/trip", api.UserRateLimit(30, time.Hour, "Das war gerade sehr oft. Bitte später noch einmal."), shoppingListHandler.SetTrip)
		shoppingListsProtected.GET("/templates", shoppingListHandler.GetTemplates)
		shoppingListsProtected.PUT("/templates/:id", shoppingListHandler.SaveTemplate)
		shoppingListsProtected.DELETE("/templates/:id", shoppingListHandler.DeleteTemplate)
		shoppingListsProtected.GET("/notifications", shoppingListHandler.GetNotifications)
		shoppingListsProtected.PUT("/notifications", shoppingListHandler.PutNotifications)
		shoppingListsProtected.GET("/:listId", shoppingListHandler.GetList)
		shoppingListsProtected.PUT("/:listId", shoppingListHandler.UpdateList)
		shoppingListsProtected.DELETE("/:listId", shoppingListHandler.DeleteList)
		shoppingListsProtected.GET("/:listId/items", shoppingListHandler.GetListItems)
		shoppingListsProtected.POST("/:listId/share", shoppingListHandler.GenerateShareCode)
		shoppingListsProtected.DELETE("/:listId/share", shoppingListHandler.RevokeShareCode)
		shoppingListsProtected.DELETE("/:listId/members/:userId", shoppingListHandler.RemoveMember)
		shoppingListsProtected.POST("/:listId/leave", shoppingListHandler.LeaveList)
	}

	// Finanzplan: the plan arrives and leaves encrypted (see finance_plan_handler.go)
	financePlanProtected := r.Group("/api/finance-plan")
	financePlanProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		financePlanProtected.GET("", financePlanHandler.Get)
		financePlanProtected.PUT("", financePlanHandler.Save)
		financePlanProtected.GET("/version", financePlanHandler.Version)
		financePlanProtected.GET("/versions", financePlanHandler.Versions)
		financePlanProtected.GET("/key", financePlanHandler.Key)
		financePlanProtected.PUT("/key", financePlanHandler.PutKey)
		financePlanProtected.PUT("/pass", financePlanHandler.PutPass)
		financePlanProtected.GET("/versions/:version", financePlanHandler.VersionData)
		financePlanProtected.GET("/reminder", financePlanHandler.Reminder)
		financePlanProtected.PUT("/reminder", financePlanHandler.SaveReminder)
	}

	// Crew. The live connection signs in with its first message, not with a header.
	r.GET("/api/crew/live", api.IPRateLimitPerMinute(60), crewHandler.Live)
	crewProtected := r.Group("/api/crew")
	crewProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		crewWrite := api.UserRateLimit(60, time.Minute, "Das waren sehr viele Nachrichten. Bitte kurz warten.")
		crewUpload := api.UserRateLimit(60, 10*time.Minute, "Das waren sehr viele Bilder. Bitte später noch einmal.")
		crewFile := api.UserRateLimit(30, 10*time.Minute, "Das waren sehr viele Dateien. Bitte später noch einmal.")
		// Back and forth in short pieces, more often than anybody sends files
		crewRecording := api.UserRateLimit(100, 10*time.Minute, "Das waren sehr viele Sprachnachrichten. Bitte später noch einmal.")
		// Pictures, files and voice messages alike, nobody can tell them apart
		crewSealed := api.UserRateLimit(120, 10*time.Minute, "Das waren sehr viele Dateien. Bitte später noch einmal.")
		crewInvite := api.UserRateLimit(30, 10*time.Minute, "Das war gerade sehr oft. Bitte später noch einmal.")
		crewProtected.GET("/state", crewHandler.State)
		crewProtected.GET("/digest", crewHandler.Digest)
		crewProtected.GET("/waiting", crewHandler.Waiting)
		crewProtected.GET("/lines", crewHandler.Lines)
		crewProtected.GET("/search", api.UserRateLimit(60, time.Minute, "Zu viele Suchen. Bitte kurz warten."), crewHandler.Search)
		crewProtected.POST("/servers", crewInvite, crewHandler.CreateServer)
		crewProtected.PUT("/servers/:id", crewHandler.RenameServer)
		crewProtected.DELETE("/servers/:id", crewHandler.DeleteServer)
		crewProtected.POST("/servers/:id/leave", crewHandler.LeaveServer)
		crewProtected.PUT("/servers/:id/notify", crewHandler.SetServerNotify)
		crewProtected.PUT("/servers/:id/media", crewHandler.SetServerMedia)
		crewProtected.PUT("/servers/:id/filter", crewHandler.SetServerFilter)
		crewProtected.PUT("/filter", crewHandler.SetFilter)
		crewProtected.PUT("/typing", crewHandler.SetTyping)
		crewProtected.PUT("/receipts", crewHandler.SetReads)
		// Whoever asks for the password shares the limit with the account pages
		crewKeys := api.UserRateLimit(30, 10*time.Minute, "Das war gerade sehr oft. Bitte später noch einmal.")
		crewProtected.GET("/keys", crewHandler.Keys)
		crewProtected.PUT("/keys", crewKeys, crewHandler.SetKeys)
		crewProtected.PUT("/keys/secret", crewKeys, crewHandler.SetKeySecret)
		crewProtected.GET("/channels/:id/peer-keys", crewHandler.PeerKeys)
		crewProtected.GET("/channels/:id/sealed", crewHandler.SealedLines)
		crewProtected.GET("/words", crewHandler.Words)
		crewProtected.PUT("/channels/:id/pictures", crewHandler.ShowPictures)
		crewProtected.GET("/servers/:id/ai", crewHandler.ServerAI)
		crewProtected.PUT("/servers/:id/ai", crewHandler.SaveServerLimits)
		crewProtected.DELETE("/servers/:id/ai", crewHandler.DisconnectServerAI)
		crewProtected.PUT("/servers/:id/ai/key", api.UserRateLimit(10, 10*time.Minute, "Das waren viele Schlüssel. Bitte später noch einmal."), crewHandler.ConnectServerAI)
		crewProtected.GET("/servers/:id/ai/key", api.UserRateLimit(30, time.Minute, "Bitte kurz warten."), crewHandler.ServerKey)
		crewProtected.POST("/servers/:id/ai/sign-in", crewInvite, crewHandler.BeginSignIn)
		crewProtected.POST("/ai/sign-in", crewInvite, crewHandler.FinishSignIn)
		crewProtected.GET("/servers/:id/ai/spend", crewHandler.ServerSpend)
		crewServerTry := api.UserRateLimit(20, 10*time.Minute, "Das waren viele Proben. Bitte später noch einmal.")
		crewProtected.GET("/servers/:id/ai/setup", crewHandler.ServerSetup)
		crewProtected.POST("/servers/:id/ai/agents", crewWrite, crewHandler.SaveServerAgent)
		crewProtected.PUT("/servers/:id/ai/agents/:agent", crewWrite, crewHandler.SaveServerAgent)
		crewProtected.DELETE("/servers/:id/ai/agents/:agent", crewWrite, crewHandler.DeleteServerAgent)
		crewProtected.POST("/servers/:id/ai/agents/:agent/try", crewServerTry, crewHandler.TryServerAgent)
		crewProtected.GET("/servers/:id/ai/voices/:file", crewServerTry, crewHandler.ServerVoiceSample)
		crewProtected.GET("/servers/:id/ai/catalog", crewHandler.ServerCatalog)
		crewProtected.POST("/servers/:id/ai/tempo", crewServerTry, crewHandler.ServerMeasure)
		crewProtected.PUT("/servers/:id/ai/models", crewWrite, crewHandler.SaveServerModels)
		crewProtected.POST("/servers/:id/ai/skills", crewWrite, crewHandler.SaveServerSkill)
		crewProtected.PUT("/servers/:id/ai/skills/:skill", crewWrite, crewHandler.SaveServerSkill)
		crewProtected.DELETE("/servers/:id/ai/skills/:skill", crewWrite, crewHandler.DeleteServerSkill)
		crewProtected.PUT("/channels/:id/own-key", crewHandler.AllowOwnKey)
		crewProtected.GET("/servers/:id/members", crewHandler.ServerMembers)
		crewProtected.PUT("/servers/:id/members/:user", crewHandler.SetServerRole)
		crewProtected.DELETE("/servers/:id/members/:user", crewHandler.RemoveFromServer)
		crewProtected.POST("/servers/:id/invite", crewInvite, crewHandler.CreateInvite)
		crewProtected.DELETE("/servers/:id/invite", crewHandler.RevokeInvite)
		crewProtected.POST("/servers/:id/invitations", crewInvite, crewHandler.Invite)
		crewProtected.DELETE("/servers/:id/invitations/:user", crewHandler.Uninvite)
		crewProtected.POST("/invitations/:id", crewInvite, crewHandler.AnswerInvitation)
		crewProtected.GET("/invites/:code", crewInvite, crewHandler.InviteInfo)
		crewProtected.POST("/channels", crewInvite, crewHandler.CreateChannel)
		crewProtected.GET("/people", crewHandler.Acquaintances)
		crewProtected.POST("/direct", crewInvite, crewHandler.OpenDirect)
		crewProtected.POST("/requests/:id", crewInvite, crewHandler.AnswerRequest)
		crewProtected.DELETE("/requests/:id", crewHandler.WithdrawRequest)
		crewProtected.PUT("/blocks/:user", crewInvite, crewHandler.Block)
		crewProtected.DELETE("/blocks/:user", crewHandler.Unblock)
		crewProtected.POST("/reports", api.UserRateLimit(20, time.Hour, "Das waren viele Meldungen. Bitte später noch einmal."), crewHandler.Report)
		crewProtected.GET("/reports", crewHandler.Reports)
		crewProtected.POST("/reports/seen", crewHandler.SeeReports)
		crewProtected.GET("/lockout", crewHandler.Lockout)
		crewProtected.POST("/channels/:id/close", crewHandler.CloseDirect)
		crewProtected.PUT("/channels/:id", crewHandler.UpdateChannel)
		crewProtected.DELETE("/channels/:id", crewHandler.DeleteChannel)
		crewProtected.PUT("/channels/:id/visibility", crewHandler.SetVisibility)
		crewProtected.POST("/channels/:id/leave", crewHandler.Leave)
		crewProtected.GET("/channels/:id/members", crewHandler.Members)
		crewProtected.POST("/channels/:id/members", crewInvite, crewHandler.AddMember)
		crewProtected.DELETE("/channels/:id/members/:user", crewHandler.RemoveMember)
		crewProtected.PUT("/channels/:id/notify", crewHandler.SetNotify)
		crewProtected.PUT("/channels/:id/read", crewHandler.MarkRead)
		crewProtected.GET("/channels/:id/messages", crewHandler.Messages)
		crewProtected.GET("/channels/:id/changes", crewHandler.Changes)
		crewProtected.POST("/channels/:id/messages", crewWrite, crewHandler.Send)
		crewProtected.POST("/channels/:id/photos/upload", crewUpload, crewHandler.UploadImage)
		crewProtected.POST("/channels/:id/files/upload", crewFile, crewHandler.UploadFile)
		crewProtected.POST("/channels/:id/recordings/upload", crewRecording, crewHandler.UploadRecording)
		crewProtected.POST("/channels/:id/sealed/upload", crewSealed, crewHandler.UploadSealed)
		crewProtected.POST("/invites/:code", crewInvite, crewHandler.JoinByInvite)
		crewProtected.PUT("/messages/:id", crewWrite, crewHandler.Edit)
		crewProtected.DELETE("/messages/:id", crewWrite, crewHandler.Delete)
		crewProtected.PUT("/messages/:id/reactions", crewWrite, crewHandler.React)
		crewProtected.GET("/channels/:id/keep", crewHandler.Kept)
		crewProtected.PUT("/channels/:id/keep", crewWrite, crewHandler.SetKeep)
		crewProtected.PUT("/channels/:id/media", crewHandler.SetChannelMedia)
		crewProtected.GET("/channels/:id/files", crewHandler.ChannelFiles)
		crewProtected.GET("/storage", crewHandler.MyFiles)
		crewProtected.DELETE("/attachments/:file", crewWrite, crewHandler.RemoveFile)
		crewProtected.GET("/images/:file", crewHandler.Image)
		crewProtected.GET("/files/:file", crewHandler.File)
		crewTry := api.UserRateLimit(20, 10*time.Minute, "Das waren viele Proben. Bitte später noch einmal.")
		crewProtected.PUT("/channels/:id/agents/:agent", crewInvite, crewHandler.PutAgent)
		crewProtected.DELETE("/channels/:id/agents/:agent", crewHandler.RemoveAgent)
		crewProtected.POST("/channels/:id/agents/:agent/try", crewTry, crewHandler.TryPersona)
		crewProtected.POST("/channels/:id/stop", crewHandler.Stop)
		crewProtected.GET("/channels/:id/memory", crewHandler.Memory)
		crewProtected.PUT("/channels/:id/memory", crewHandler.SwitchMemory)
		crewProtected.POST("/channels/:id/memory", crewWrite, crewHandler.SaveMemory)
		crewProtected.PUT("/channels/:id/memory/:entry", crewWrite, crewHandler.SaveMemory)
		crewProtected.DELETE("/channels/:id/memory/:entry", crewWrite, crewHandler.DeleteMemory)
		crewProtected.GET("/channels/:id/skills", crewHandler.Skills)
		crewProtected.POST("/channels/:id/skills", crewWrite, crewHandler.SaveSkill)
		crewProtected.PUT("/channels/:id/skills/:skill", crewWrite, crewHandler.SaveSkill)
		crewProtected.POST("/channels/:id/skills/:skill/accept", crewWrite, crewHandler.AcceptSkill)
		crewProtected.DELETE("/channels/:id/skills/:skill", crewWrite, crewHandler.DeleteSkill)
		crewProtected.GET("/agents", crewHandler.OwnAgents)
		crewProtected.POST("/agents", crewInvite, crewHandler.SaveOwnAgent)
		crewProtected.PUT("/agents/:agent", crewWrite, crewHandler.SaveOwnAgent)
		crewProtected.DELETE("/agents/:agent", crewWrite, crewHandler.DeleteOwnAgent)
		crewProtected.POST("/agents/:agent/try", crewTry, crewHandler.TryOwnAgent)
		crewProtected.GET("/voices/:file", crewTry, crewHandler.VoiceSample)
		crewProtected.GET("/voice/ice", api.UserRateLimit(30, time.Hour, "Das war gerade sehr oft. Bitte später noch einmal."), crewHandler.VoiceICE)
		crewProtected.POST("/channels/:id/voice/ask/:agent", api.UserRateLimit(20, time.Minute, "Zu viele Fragen. Bitte kurz warten."), crewHandler.VoiceAsk)
		crewProtected.GET("/voice/clips/:file", crewHandler.VoiceClip)
		crewProtected.GET("/channels/:id/jobs", crewHandler.Jobs)
		crewProtected.POST("/channels/:id/jobs", crewInvite, crewHandler.SaveJob)
		crewProtected.PUT("/channels/:id/jobs/:job", crewInvite, crewHandler.SaveJob)
		crewProtected.DELETE("/channels/:id/jobs/:job", crewHandler.DeleteJob)
		crewProtected.POST("/avatars", api.UserRateLimit(20, time.Hour, "Das waren sehr viele Bilder. Bitte später noch einmal."), crewHandler.UploadAvatar)
		crewProtected.GET("/avatars/:file", crewHandler.Avatar)
		// Superadmin only, each handler checks it
		crewProtected.GET("/admin/setup", crewHandler.AdminSetup)
		crewProtected.PUT("/admin/settings", crewHandler.AdminSaveSettings)
		crewProtected.GET("/admin/catalog", crewHandler.AdminCatalog)
		crewProtected.POST("/admin/tempo", crewHandler.AdminMeasure)
		crewProtected.PUT("/admin/models", crewHandler.AdminSaveModels)
		crewProtected.POST("/admin/agents", crewHandler.AdminSaveAgent)
		crewProtected.PUT("/admin/agents/:agent", crewHandler.AdminSaveAgent)
		crewProtected.DELETE("/admin/agents/:agent", crewHandler.AdminDeleteAgent)
		crewProtected.POST("/admin/agents/:agent/try", crewTry, crewHandler.AdminTry)
		crewProtected.PUT("/admin/channels/:id/agents/:agent/limit", crewHandler.AdminSetLimit)
		crewProtected.POST("/admin/skills", crewHandler.AdminSaveSkill)
		crewProtected.PUT("/admin/skills/:skill", crewHandler.AdminSaveSkill)
		crewProtected.DELETE("/admin/skills/:skill", crewHandler.AdminDeleteSkill)
		crewProtected.GET("/admin/storage", crewHandler.AdminStorage)
		crewProtected.POST("/admin/storage/check", crewTry, crewHandler.AdminCheckStorage)
		crewProtected.GET("/admin/spend", crewHandler.AdminSpend)
		crewProtected.GET("/admin/words", crewHandler.AdminWords)
		crewProtected.PUT("/admin/words", crewHandler.AdminSetWords)
		crewProtected.GET("/admin/reports", crewHandler.AdminReports)
		crewProtected.PUT("/admin/reports/:id", crewHandler.AdminSettleReport)
		crewProtected.DELETE("/admin/messages/:id", crewHandler.AdminDeleteMessage)
		crewProtected.GET("/admin/images/:file", crewHandler.AdminImage)
		crewProtected.GET("/admin/files/:file", crewHandler.AdminFile)
	}

	// Public DWD Pollen route (no auth needed, public data)
	r.GET("/api/dwd-pollen", dwdPollenHandler.GetPollen)

	// Official DWD CAP weather warnings
	r.GET("/api/weather/warnings", weatherWarningsHandler.GetWarnings)
	r.GET("/api/weather/warnings/abroad", api.IPRateLimitPerMinute(60), weatherWarningsHandler.GetAbroadWarnings)

	// What the place somebody is at is called, from a list of our own
	r.GET("/api/weather/place", api.IPRateLimitPerMinute(60), api.GetPlace)

	// DWD RV radar nowcast (point JSON; composite is ingested once on the server)
	r.GET("/api/weather/nowcast", dwdRadarNowcastHandler.GetNowcast)
	r.GET("/api/weather/nowcast/map", api.IPRateLimitPerMinute(30), dwdRadarNowcastHandler.GetNowcastMap)

	// Satellite cloud overlay for the radar map (EUMETSAT MTG, cropped per location)
	r.GET("/api/weather/clouds/map", api.IPRateLimitPerMinute(30), satCloudHandler.GetCloudMap)

	// Sunshine: satellite-measured so far, calibrated multi-model mix ahead
	r.GET("/api/weather/sunshine", api.IPRateLimitPerMinute(60), sunshineHandler.GetSunshine)

	// Homescreen widget: the token comes in a header, so it stays out of access logs
	r.GET("/api/widget", api.IPRateLimitPerMinute(30), widgetHandler.Get)

	// Measurements of the nearest DWD station and the model check against them
	r.GET("/api/weather/station", api.IPRateLimitPerMinute(60), stationHandler.GetStation)
	r.GET("/api/weather/calibration", api.IPRateLimitPerMinute(60), stationHandler.GetCalibration)

	// DWD KONRAD3D thunderstorm cell tracking (point JSON)
	r.GET("/api/weather/thunderstorm-cells", dwdKonrad3DHandler.GetCells)

	// Public bathymetry (water depth at coordinates)
	r.GET("/api/bathymetry", api.IPRateLimitPerMinute(30), bathymetryHandler.GetBathymetry)

	// Public Forex routes
	forexPublic := r.Group("/api/forex")
	{
		forexPublic.GET("/live", api.IPRateLimitPerMinute(30), forexHandler.GetLive)
	}

	// Protected Forex routes
	forexProtected := r.Group("/api/forex")
	forexProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		forexProtected.GET("/favorites", userForex.ListFavorites)
		forexProtected.POST("/favorites", userForex.AddFavorite)
		forexProtected.DELETE("/favorites/:id", userForex.DeleteFavorite)
		forexProtected.GET("/selection", userForex.GetSelection)
		forexProtected.PUT("/selection", userForex.UpsertSelection)
		forexProtected.GET("/prefs/sort", userForex.GetSortMode)
		forexProtected.PUT("/prefs/sort", userForex.SetSortMode)
	}

	// Protected Courses routes
	coursesProtected := r.Group("/api/courses")
	coursesProtected.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		coursesProtected.GET("", coursesHandler.ListCourses)
		coursesProtected.GET("/selections", coursesHandler.ListSelections)
		coursesProtected.POST("/selections", coursesHandler.AddSelection)
		coursesProtected.DELETE("/selections/:coinID", coursesHandler.DeleteSelection)
	}

	// Admin routes (protected)
	adminGroup := r.Group("/api/admin")
	adminGroup.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		// users
		adminGroup.GET("/users", adminHandler.GetUsers)
		adminGroup.PUT("/users/:id/admin", adminHandler.SetUserAdmin)

		adminGroup.PUT("/users/:id/shared-list", adminHandler.SetUserSharesDefaultList)
		adminGroup.PUT("/users/:id/permissions", adminHandler.SetUserPermissions)
		adminGroup.POST("/users", adminHandler.CreateUser)
		adminGroup.PUT("/users/:id", adminHandler.UpdateUser)
		adminGroup.DELETE("/users/:id", adminHandler.DeleteUser)
		// invite links
		adminGroup.GET("/invites", inviteHandler.ListInvites)
		adminGroup.POST("/invites", inviteHandler.CreateInvite)
		adminGroup.DELETE("/invites/:id", inviteHandler.RevokeInvite)
		// shared finance plans (membership only, never the plan)
		adminGroup.GET("/finance-plans", financePlanHandler.AdminList)
		adminGroup.POST("/finance-plans", financePlanHandler.AdminCreate)
		adminGroup.PUT("/finance-plans/:id", financePlanHandler.AdminUpdate)
		adminGroup.DELETE("/finance-plans/:id", financePlanHandler.AdminDelete)
		adminGroup.POST("/finance-plans/:id/members", financePlanHandler.AdminAddMember)
		adminGroup.DELETE("/finance-plans/:id/members/:userId", financePlanHandler.AdminRemoveMember)
		// status
		adminGroup.GET("/status", adminStatusHandler.Status)
		// weather
		adminGroup.POST("/status/weather/refresh-now", adminStatusHandler.RefreshWeatherNow)
		adminGroup.POST("/status/weather/clear-cache", adminStatusHandler.ClearWeatherCache)
		// analytics
		adminGroup.GET("/analytics/visitors", analyticsHandler.GetVisitorStats)
		adminGroup.GET("/analytics/modules", analyticsHandler.GetModuleUsage)
	}

	aiGroup := r.Group("/api/ai")
	aiGroup.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		aiConsentHandler := api.NewAIConsentHandler(aiConsentRepo, crewHandler)
		aiGroup.GET("/consent", aiConsentHandler.List)
		aiGroup.PUT("/consent/:service", aiConsentHandler.Give)
		aiGroup.DELETE("/consent/:service", aiConsentHandler.Withdraw)
	}

	// Protected Consumption (Verbrauchstracker) routes
	consumptionGroup := r.Group("/api/consumption")
	consumptionGroup.Use(middleware.AuthMiddleware(authHandler, userRepo))
	{
		// Locations
		consumptionGroup.GET("/locations", consumptionHandler.GetLocations)
		consumptionGroup.POST("/locations", consumptionHandler.CreateLocation)
		consumptionGroup.PUT("/locations/:id", consumptionHandler.UpdateLocation)
		consumptionGroup.DELETE("/locations/:id", consumptionHandler.DeleteLocation)
		consumptionGroup.GET("/locations/:id/summary", consumptionHandler.GetLocationSummary)
		consumptionGroup.GET("/locations/:id/series", consumptionHandler.GetLocationSeries)
		consumptionGroup.GET("/locations/:id/breakdown", consumptionHandler.GetLocationBreakdown)
		consumptionGroup.GET("/locations/:id/overview", consumptionHandler.GetLocationOverview)
		consumptionGroup.GET("/locations/:id/export.csv", consumptionHandler.ExportLocationCSV)
		// Meters
		consumptionGroup.GET("/meters", consumptionHandler.GetMeters)
		consumptionGroup.POST("/meters", consumptionHandler.CreateMeter)
		consumptionGroup.PUT("/meters/:id", consumptionHandler.UpdateMeter)
		consumptionGroup.DELETE("/meters/:id", consumptionHandler.DeleteMeter)
		consumptionGroup.GET("/meters/:id/stats", consumptionHandler.GetMeterStats)
		consumptionGroup.GET("/meters/:id/prediction", consumptionHandler.GetMeterPrediction)
		consumptionGroup.GET("/meters/:id/breakdown", consumptionHandler.GetMeterBreakdown)
		consumptionGroup.GET("/meters/:id/solar", consumptionHandler.GetSolarAnalysis)
		consumptionGroup.GET("/meters/:id/export.csv", consumptionHandler.ExportMeterCSV)
		// Tariff history
		consumptionGroup.GET("/meters/:id/prices", consumptionHandler.GetPricePeriods)
		consumptionGroup.POST("/meters/:id/prices", consumptionHandler.CreatePricePeriod)
		consumptionGroup.DELETE("/meters/:id/prices/:priceId", consumptionHandler.DeletePricePeriod)
		// Readings
		consumptionGroup.GET("/meters/:id/readings", consumptionHandler.GetReadings)
		consumptionGroup.POST("/meters/:id/readings", consumptionHandler.CreateReading)
		consumptionGroup.PUT("/meters/:id/readings/:date", consumptionHandler.UpdateReading)
		consumptionGroup.DELETE("/meters/:id/readings/:date", consumptionHandler.DeleteReading)
		// Dashboard
		consumptionGroup.GET("/dashboard", consumptionHandler.GetDashboard)
	}

	// Get port from environment or use default
	port := os.Getenv("PORT")
	if port == "" {
		port = "8089"
	}

	log.Printf("Starting Fulmio API server on :%s", port)

	// Serve frontend static files and provide SPA fallback for client-side routing
	// FRONTEND_DIST can override the default relative path
	distDir := os.Getenv("FRONTEND_DIST")
	if distDir == "" {
		// Default relative to backend/cmd when running via `go run ./cmd`
		distDir = "../../frontend/dist"
	}

	indexPath := filepath.Join(distDir, "index.html")

	// Serve app shell at root
	r.GET("/", func(c *gin.Context) {
		c.File(indexPath)
	})

	// SPA fallback with static file pass-through for GET/HEAD only
	r.NoRoute(func(c *gin.Context) {
		// API paths: keep JSON 404
		if strings.HasPrefix(c.Request.URL.Path, "/api/") {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}

		// Only allow GET/HEAD to reach SPA fallback
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}

		// Try serving a real static file from dist
		// Important: trim leading slash so Join does not drop distDir
		cleanPath := strings.TrimPrefix(c.Request.URL.Path, "/")
		requested := filepath.Join(distDir, filepath.Clean(cleanPath))
		if rel, err := filepath.Rel(distDir, requested); err == nil && !strings.HasPrefix(rel, "..") {
			if info, err := os.Stat(requested); err == nil && !info.IsDir() {
				c.File(requested)
				return
			}
		}

		// Otherwise serve SPA index
		c.File(indexPath)
	})

	if err := serve(ctx, r, port); err != nil {
		log.Fatal(err)
	}
	log.Println("Server stopped")
}

// serve runs the HTTP server until ctx ends, then lets running requests
// finish for up to 25 seconds: Render kills the process 30 seconds after
// SIGTERM. Before, r.Run had no timeouts at all, and a deploy cut off
// whatever was running (a save, an upload).
func serve(ctx context.Context, handler http.Handler, port string) error {
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       2 * time.Minute, // photo uploads up to 11 MB over a mobile network
		WriteTimeout:      5 * time.Minute, // attachments of Crew over a mobile network
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    1 << 20,
	}
	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	log.Printf("Listening on :%s", port)

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	log.Println("Shutting down, waiting for running requests")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	if err := <-errCh; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// startAfter runs start(ctx) after delay unless ctx ends first.
func startAfter(ctx context.Context, delay time.Duration, start func(context.Context)) {
	go func() {
		select {
		case <-ctx.Done():
		case <-time.After(delay):
			safe.Func("start background job", func() { start(ctx) })
		}
	}()
}
