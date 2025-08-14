# Triển Khai Saga Pattern trong Hệ Thống Microservices

## Tệp Tin Đã Triển Khai

Dưới đây là danh sách các tệp tin đã được triển khai để áp dụng Saga Pattern vào hệ thống:

### API Gateway (Orchestrator)
- `/api-gateway/src/modules/saga/saga.orchestrator.ts` - Class điều phối Saga
- `/api-gateway/src/modules/saga/saga.controller.ts` - Controller cho các API Saga
- `/api-gateway/src/modules/saga/saga.module.ts` - Module cho Saga

### Appointment Service
- `/appointment-nestjs-service/src/modules/appointments/appointment-saga.service.ts` - Saga service cho appointment

### Auth Service
- `/auth-nestjs-service/src/module/auth/auth-saga.service.ts` - Saga service cho auth

### Matching Service
- `/matching-nestjs-service/src/modules/matching/matching-saga.service.ts` - Saga service cho matching

## Các Luồng Saga Đã Triển Khai

### 1. User Registration Saga
- **Dịch vụ liên quan**: Auth Service, Notification Service
- **Pattern**: Orchestration-based
- **Xử lý thất bại**: Tài khoản vẫn được tạo nhưng ở trạng thái chưa xác thực, retry gửi email
- **Endpoint**: `POST /saga/register`

### 2. Appointment Saga
- **Dịch vụ liên quan**: Appointment Service, Notification Service
- **Pattern**: Choreography-based trong Appointment Service
- **Xử lý thất bại**: Appointment vẫn được tạo với trạng thái PENDING, retry gửi thông báo
- **Endpoint**: `POST /saga/appointments`

### 3. Swipe & Matching Saga
- **Dịch vụ liên quan**: Matching Service, Notification Service
- **Pattern**: Choreography-based trong Matching Service
- **Xử lý thất bại**: Friend Request vẫn được tạo, retry gửi thông báo match
- **Endpoint**: `POST /saga/swipe`

## Sơ Đồ Luồng Saga

### User Registration Saga
```
[Client] -> [API Gateway] -> [Auth Service (Tạo User)]
                          -> [Notification Service (Gửi Email)]
                          -> [Response]

Nếu gửi email thất bại:
- Không rollback user (giữ trạng thái chưa xác thực)
- Schedule retry gửi email
```

### Appointment Saga
```
[Client] -> [API Gateway] -> [Appointment Service (Tạo Appointment)]
                          -> [Notification Service (Gửi thông báo)]
                          -> [Appointment Service (Cập nhật status)]
                          -> [Response]

Nếu gửi thông báo thất bại:
- Giữ Appointment ở trạng thái PENDING
- Schedule retry gửi thông báo
```

### Swipe & Matching Saga
```
[Client] -> [API Gateway] -> [Matching Service (Tạo Swipe)]
                          -> [Matching Service (Kiểm tra Match)]
                          -> [Matching Service (Tạo Friend Request nếu Match)]
                          -> [Notification Service (Gửi thông báo Match)]
                          -> [Response]

Nếu gửi thông báo thất bại:
- Giữ Friend Request
- Schedule retry gửi thông báo match
```

## Hướng Dẫn Tích Hợp

1. **Đăng ký các module**:
   - Import `SagaModule` vào `AppModule` của API Gateway

2. **Sử dụng Saga Service**:
   - Inject `SagaOrchestrator` vào các controller cần xử lý giao dịch phân tán
   - Hoặc sử dụng các endpoint của `SagaController` trực tiếp

## Triển Khai Future State

Để cải tiến hệ thống Saga trong tương lai, có thể cân nhắc:

1. **Event-driven architecture**: Sử dụng RabbitMQ/Kafka để triển khai Event Sourcing cho Choreography Saga
2. **Retry mechanism**: Thêm Bull Queue để quản lý retry các thông điệp thất bại
3. **Monitoring**: Thêm hệ thống giám sát trạng thái của các Saga transaction
4. **Transaction log**: Lưu log chi tiết các bước của Saga để debug và rollback khi cần
