package storage

import (
	"fmt"
	"log"
	"os"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// S3Storage is the older bucket (Backblaze B2), which can be read publicly. The
// photos of Maps were in it until that module went. Only Crew still uses it, see
// CrewStore.
type S3Storage struct {
	client *s3.Client
	bucket string
}

// NewS3Storage creates a new S3Storage from environment variables:
//
//	S3_ENDPOINT        – e.g. https://s3.eu-central-003.backblazeb2.com
//	S3_REGION          – e.g. eu-central-003
//	S3_ACCESS_KEY_ID   – Backblaze application key ID
//	S3_SECRET_ACCESS_KEY – Backblaze application key
//	S3_BUCKET          – bucket name
func NewS3Storage() (*S3Storage, error) {
	endpoint := os.Getenv("S3_ENDPOINT")
	region := os.Getenv("S3_REGION")
	accessKey := os.Getenv("S3_ACCESS_KEY_ID")
	secretKey := os.Getenv("S3_SECRET_ACCESS_KEY")
	bucket := os.Getenv("S3_BUCKET")

	if endpoint == "" || accessKey == "" || secretKey == "" || bucket == "" {
		return nil, fmt.Errorf("S3 config incomplete: S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET are required")
	}

	if region == "" {
		region = "auto"
	}

	client := s3.New(s3.Options{
		BaseEndpoint: aws.String(endpoint),
		Region:       region,
		Credentials:  credentials.NewStaticCredentialsProvider(accessKey, secretKey, ""),
		UsePathStyle: true,
	})

	log.Printf("[S3] Connected to %s bucket=%s", endpoint, bucket)

	return &S3Storage{client: client, bucket: bucket}, nil
}
