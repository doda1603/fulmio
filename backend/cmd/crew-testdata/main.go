// crew-testdata fills Crew with people, servers, channels and a lot of
// messages, so that it can be seen and tried out as if it were in use. No
// files, no push messages, no agents.
//
//	cd backend/cmd
//	go run ./crew-testdata                                   # only says what it would do, and where
//	go run ./crew-testdata -into <database>                  # writes, the database has to be named
//	go run ./crew-testdata -into <database> -remove          # takes everything out again
//
// The accounts it makes begin with 7e57da7a in their id. Nobody knows their
// password, an admin can set one in the app to sign in as one of them. Real
// accounts stay as they are, only the superadmin (or -me) joins in.
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/repository"
)

func main() {
	env := flag.String("env", ".env", "Datei mit den Zugangsdaten der Datenbank")
	into := flag.String("into", "", "Name der Datenbank, in die geschrieben werden darf")
	clear := flag.Bool("remove", false, "die Testdaten wieder entfernen")
	total := flag.Int("messages", 120000, "ungefähre Zahl der Nachrichten")
	seed := flag.Uint64("seed", 1, "andere Zahl, andere Gespräche")
	mine := flag.String("me", "", "Konto, das überall dabei ist (sonst der Superadmin)")
	flag.Parse()
	log.SetFlags(0)
	if err := run(*env, *into, *mine, *clear, *total, *seed); err != nil {
		log.Fatalf("Fehler: %v", err)
	}
}

func say(format string, args ...any) { fmt.Printf("  "+format+"\n", args...) }

func run(env, into, mine string, clear bool, total int, seed uint64) error {
	if err := config.LoadEnvFile(env); err != nil {
		return err
	}
	settings, err := db.GetConfigFromEnv()
	if err != nil {
		return err
	}
	conn, err := db.NewConnection(settings)
	if err != nil {
		return err
	}
	defer conn.Close()
	if into != "" && into != settings.Database {
		return fmt.Errorf("in %s steht die Datenbank %s, genannt ist %s", env, settings.Database, into)
	}
	if mine == "" {
		mine = os.Getenv("SUPERADMIN")
	}
	me, taken, err := accounts(conn, mine)
	if err != nil {
		return err
	}

	crew := repository.NewCrewRepository(conn)
	if into != "" {
		if err := crew.EnsureSchema(); err != nil {
			return err
		}
	}
	old, err := marked(conn, "users", "")
	if err != nil {
		return err
	}
	if clear {
		if into == "" {
			fmt.Printf("In %s liegen %d Testkonten. Zum Entfernen: -into %s -remove\n", settings.Database, len(old), settings.Database)
			return nil
		}
		fmt.Println("Entfernt aus", settings.Database)
		return remove(conn, crew, say)
	}
	if len(old) > 0 {
		return fmt.Errorf("in %s liegen schon Testdaten (%d Konten), erst mit -remove entfernen", settings.Database, len(old))
	}
	w, err := build(me, taken, total, seed, time.Now())
	if err != nil {
		return err
	}
	if into == "" {
		count := 0
		for _, c := range w.channels {
			count += len(c.messages)
		}
		fmt.Printf("Würde in %s schreiben: %d Konten, %d Server, %d Kanäle und Unterhaltungen, %d Nachrichten.\nZum Schreiben: -into %s\n",
			settings.Database, len(w.people), len(w.servers), len(w.channels), count, settings.Database)
		return nil
	}
	fmt.Println("Geschrieben in", settings.Database)
	return write(conn, w, say)
}

// accounts finds the real account, and all names that are in use.
func accounts(conn *sqlx.DB, mine string) (*person, map[string]bool, error) {
	rows := []struct {
		ID   string `db:"id"`
		Name string `db:"username"`
	}{}
	if err := conn.Select(&rows, `SELECT id, username FROM users`); err != nil {
		return nil, nil, err
	}
	var me *person
	taken := map[string]bool{}
	for _, row := range rows {
		taken[strings.ToLower(row.Name)] = true
		if mine != "" && strings.EqualFold(row.Name, mine) {
			me = &person{id: row.ID, name: row.Name}
		}
	}
	if me == nil {
		return nil, nil, fmt.Errorf("das Konto, das dabei sein soll, gibt es nicht (SUPERADMIN oder -me)")
	}
	return me, taken, nil
}
