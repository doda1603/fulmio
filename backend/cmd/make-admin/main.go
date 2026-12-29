// make-admin gives an account the rights of an admin. A new installation has none:
// register in the app first, then run this once from backend/cmd, where .env is.
//
//	go run ./make-admin <username>
//
// Nobody gets these rights through the app, or by the name they choose.
package main

import (
	"fmt"
	"log"
	"os"

	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/repository"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: go run ./make-admin <username>")
	}
	if err := config.LoadEnvFile(".env"); err != nil {
		log.Fatalf("no .env here, run this from backend/cmd: %v", err)
	}
	cfg, err := db.GetConfigFromEnv()
	if err != nil {
		log.Fatal(err)
	}
	conn, err := db.NewConnection(cfg)
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close()

	users := repository.NewUserRepository(conn)
	user, err := users.GetUserByUsername(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	if user == nil {
		log.Fatalf("there is no account %q in database %q, register it in the app first", os.Args[1], cfg.Database)
	}
	if err := users.SetAdmin(user.ID, true); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("%s is an admin of database %q now\n", user.Username, cfg.Database)
}
