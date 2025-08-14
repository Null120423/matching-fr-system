# Matching FR System API Testing with Postman

This directory contains Postman collections and environments for testing the Matching FR System APIs.

## Prerequisites

1. Make sure [Postman](https://www.postman.com/downloads/) is installed on your system.
2. Ensure the backend services are running (use the docker-compose file in the root directory).

## Getting Started

### Import the Collection and Environment

1. Open Postman
2. Click on "Import" button in the upper left corner
3. Browse to the `postman` directory and select both:
   - `matching-fr-system.postman_collection.json`
   - `matching-fr-system-environment.json`
4. After import, select the "Matching FR System Environment" from the environment dropdown in the top-right corner

## Using the Collection

### Authentication Flow

1. First, use the "Sign Up" request to create a new user
2. Then, use the "Sign In" request to authenticate and get tokens
3. The access token will automatically be saved to the environment variables
4. All other requests will use this token for authentication

### Testing Appointments

1. Use "Create Appointment" to create a new appointment
2. The appointment ID will be returned in the response
3. Copy this ID into the `appointmentId` environment variable
4. Now you can use "Get Appointment by ID" and "Update Appointment Status" requests

## Test Scenarios

### Scenario 1: User Registration and Authentication

1. Register a new user with "Sign Up"
2. Try to sign in with invalid credentials (should fail)
3. Sign in with correct credentials (should succeed)
4. Try accessing a protected endpoint (like "Get All Appointments")
5. Sign out the user
6. Try accessing the protected endpoint again (should fail)

### Scenario 2: Appointment Management

1. Sign in as User 1
2. Create an appointment with User 2
3. Sign out
4. Sign in as User 2
5. View received appointments (should see the appointment from User 1)
6. Accept the appointment
7. Sign out
8. Sign in as User 1
9. View sent appointments (should see the appointment as accepted)

## Tips

- To see the request and response details, check the "Console" tab in Postman
- If you get authentication errors, your token might have expired. Try signing in again.
- Use the "Pre-request Script" tab in requests to automatically set tokens if needed
