#!/bin/zsh

echo "Starting Matching FR System backend services..."

# Navigate to the backend directory
cd "$(dirname "$0")"

# Start all services using docker-compose
docker-compose up -d

# Wait for services to be ready
echo "Waiting for services to be ready..."
sleep 10

# Check if services are running
echo "\nChecking service status:"
docker-compose ps

echo "\n=========================="
echo "API Gateway: http://localhost:3000"
echo "=========================="
echo "\nYou can now use Postman to test the APIs."
echo "Import the collections from the 'postman' directory."
echo "See postman/README.md for detailed instructions."
