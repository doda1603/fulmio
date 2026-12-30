package main

import (
	"fmt"
	"os"

	"golang.org/x/crypto/bcrypt"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Println("Usage: go run main.go <password>")
		fmt.Println("Example: go run main.go mypassword123")
		os.Exit(1)
	}

	password := os.Args[1]

	// Generate hash
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		fmt.Printf("Error generating hash: %v\n", err)
		os.Exit(1)
	}

	fmt.Printf("Password: %s\n", password)
	fmt.Printf("Hash: %s\n", string(hash))
	fmt.Println()
	fmt.Println("SQL to insert user:")
	// Without password_salt it counts as one from before December 30, 2026, and changes over with the first sign-in
	fmt.Printf("INSERT INTO users (id, username, password, created_at, updated_at) VALUES (UUID(), 'your_username', '%s', NOW(), NOW());\n", string(hash))
	fmt.Println("SQL to give somebody else a new password (encrypted messages then need their recovery code):")
	fmt.Printf("UPDATE users SET password = '%s', password_salt = '', token_version = token_version + 1 WHERE username = 'your_username';\n", string(hash))
}
