package db

import (
	"fmt"
	"log"
	"os"
	"time"

	_ "github.com/go-sql-driver/mysql"
	"github.com/jmoiron/sqlx"
)

type Config struct {
	Host     string
	Port     string
	User     string
	Password string
	Database string
}

// NewConnection creates a new database connection
func NewConnection(config Config) (*sqlx.DB, error) {
	// Build DSN (Data Source Name). Without the timeouts a database that stops
	// answering holds every request (and its connection) forever. readTimeout
	// stays above InnoDB's lock wait (50 s) and leaves room for the ALTERs of
	// EnsureSchema at startup. interpolateParams puts the (escaped) values into
	// the query on this side: otherwise every query with parameters goes to the
	// remote database twice, once to prepare it and once to run it.
	dsn := fmt.Sprintf("%s:%s@tcp(%s:%s)/%s?charset=utf8mb4&interpolateParams=true&parseTime=True&loc=Local&timeout=10s&readTimeout=90s&writeTimeout=30s",
		config.User,
		config.Password,
		config.Host,
		config.Port,
		config.Database,
	)

	// Connect to database
	db, err := sqlx.Connect("mysql", dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to connect to database: %w", err)
	}

	// Test the connection
	if err := db.Ping(); err != nil {
		return nil, fmt.Errorf("failed to ping database: %w", err)
	}

	// Set connection pool settings
	db.SetMaxOpenConns(25)
	// As many may rest as may be open: with 5 a busy moment closed connections
	// only to open them again right away, which takes several trips each time.
	// Those nobody needs end after ConnMaxIdleTime.
	db.SetMaxIdleConns(25)
	// The database is remote: recycle connections before a server-side
	// wait_timeout or a NAT drops them under us.
	db.SetConnMaxLifetime(30 * time.Minute)
	db.SetConnMaxIdleTime(5 * time.Minute)

	log.Println("Successfully connected to MariaDB database")
	return db, nil
}

// GetConfigFromEnv loads database configuration from environment variables
// Returns error if required environment variables are missing
func GetConfigFromEnv() (Config, error) {
	config := Config{}

	var err error
	config.Host, err = getRequiredEnv("DB_HOST")
	if err != nil {
		return config, err
	}

	config.Port, err = getRequiredEnv("DB_PORT")
	if err != nil {
		return config, err
	}

	config.User, err = getRequiredEnv("DB_USER")
	if err != nil {
		return config, err
	}

	config.Password, err = getRequiredEnv("DB_PASSWORD")
	if err != nil {
		return config, err
	}

	config.Database, err = getRequiredEnv("DB_NAME")
	if err != nil {
		return config, err
	}

	return config, nil
}

func getRequiredEnv(key string) (string, error) {
	value := os.Getenv(key)
	if value == "" {
		return "", fmt.Errorf("required environment variable %s is not set", key)
	}
	return value, nil
}
