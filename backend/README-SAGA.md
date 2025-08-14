# Matching-FR Backend - Saga Pattern Implementation

## Tổng quan hệ thống

Hệ thống được xây dựng dựa trên kiến trúc microservices, gồm các thành phần chính:

- **API Gateway:** Đầu mối nhận request từ client, chuyển tiếp đến các service thông qua gRPC.
- **Auth Service:** Quản lý xác thực, đăng ký người dùng, profile và thông tin cá nhân.
- **Appointment Service:** Quản lý lịch hẹn, đặt lịch và cập nhật trạng thái.
- **Matching Service:** Quản lý quá trình ghép cặp người dùng dựa trên sở thích.
- **Notification Service:** Gửi thông báo qua nhiều kênh (email, push notification).

Các service giao tiếp với nhau thông qua gRPC, sử dụng Protocol Buffers để định nghĩa các message và service interfaces. Docker Compose được sử dụng để orchestrate toàn bộ hệ thống.

## Saga Pattern và ứng dụng

### Tổng quan về Saga Pattern

Saga pattern là một cơ chế quản lý giao dịch phân tán, giúp duy trì tính nhất quán dữ liệu giữa nhiều microservice. Trong Saga pattern có hai loại chính:
- **Choreography-based Saga:** Các service tự giao tiếp và phản ứng với events của nhau.
- **Orchestration-based Saga:** Có một service trung tâm điều phối toàn bộ quá trình.

Hệ thống của chúng tôi áp dụng kết hợp cả hai loại tùy theo luồng nghiệp vụ.

### Kịch bản áp dụng Saga Pattern

#### 1. Đặt lịch hẹn (Appointment Saga)

**Luồng thành công:**
- **Bước 1:** Client gửi request tạo lịch hẹn đến API Gateway
- **Bước 2:** API Gateway chuyển request đến Appointment Service thông qua gRPC
- **Bước 3:** Appointment Service kiểm tra tính hợp lệ và tạo lịch hẹn với status "PENDING"
- **Bước 4:** Appointment Service gửi thông tin lịch hẹn tới Notification Service
- **Bước 5:** Notification Service gửi thông báo xác nhận đến người dùng liên quan
- **Bước 6:** Appointment Service cập nhật trạng thái "CONFIRMED" và trả về thành công

**Luồng thất bại và Compensating Transactions:**
- Nếu Notification Service không gửi được thông báo:
  - Ghi log lỗi và thử lại (retry mechanism)
  - Nếu vẫn thất bại, đánh dấu lịch hẹn cần kiểm tra thủ công
- Nếu Appointment Service không tạo được lịch hẹn:
  - Trả về lỗi cho client
  - Không có compensating transaction cần thiết

**Code Implementation:**
```typescript
// Trong AppointmentsService
async createAppointment(fromUserId: string, dto: CreateAppointmentDto): Promise<AppointmentEntity> {
  // 1. Tạo lịch hẹn với trạng thái PENDING
  const appointment = await this.repo.save({
    fromUserId,
    toUserId: dto.toUserId,
    // ... các trường khác
    status: AppointmentStatus.PENDING
  });
  
  try {
    // 2. Gửi thông báo
    await this.notificationService.createNotification({
      userId: dto.toUserId,
      type: 'APPOINTMENT_CREATED',
      title: 'New Appointment Request',
      content: `You have a new appointment request from ${fromUser.username}`
    });
    
    // 3. Cập nhật trạng thái thành CONFIRMED nếu thông báo được gửi
    appointment.status = AppointmentStatus.CONFIRMED;
    return await this.repo.save(appointment);
  } catch (error) {
    // 4. Xử lý lỗi và compensating transaction
    console.error('Failed to send notification:', error);
    // Thử lại hoặc đánh dấu cần xử lý thủ công
    return appointment;
  }
}
```

#### 2. Đăng ký người dùng (User Registration Saga)

**Luồng thành công:**
- **Bước 1:** Client gửi thông tin đăng ký đến API Gateway
- **Bước 2:** Auth Service tạo tài khoản người dùng với trạng thái "chưa xác thực"
- **Bước 3:** Auth Service tạo mã xác thực và gửi thông tin đến Notification Service
- **Bước 4:** Notification Service gửi email xác thực đến người dùng
- **Bước 5:** Auth Service trả về thông tin đăng ký thành công

**Luồng thất bại và Compensating Transactions:**
- Nếu Notification Service không gửi được email xác thực:
  - Đặt lịch retry gửi lại email
  - Nếu vẫn thất bại sau nhiều lần, thông báo cho admin
- Tài khoản vẫn được tạo nhưng ở trạng thái "chưa xác thực" cho đến khi hoàn tất xác thực

**Code Implementation:**
```typescript
// Trong AuthService
async signUp(signUpDTO: SignUpRequestDTO) {
  // 1. Kiểm tra user đã tồn tại chưa
  if (await this.repo.findOneBy({ username: signUpDTO.username })) {
    throw new UnauthorizedException('User already exists!');
  }

  // 2. Tạo tài khoản mới (chưa xác thực)
  const newUser = new UserEntity();
  newUser.username = signUpDTO.username;
  newUser.password = signUpDTO.password;
  newUser.email = signUpDTO.email;
  newUser.emailVerificationCode = this.generateVerificationCode();
  newUser.isEmailVerified = false;

  const savedUser = await this.repo.save(newUser);

  try {
    // 3. Gửi email xác thực
    await this.notificationClient.createNotification({
      userId: savedUser.id,
      type: 'EMAIL_VERIFICATION',
      title: 'Verify your email',
      content: `Your verification code is: ${newUser.emailVerificationCode}`
    }).toPromise();
    
    return {
      message: 'User registered successfully! Please check your email for verification.',
      userId: savedUser.id
    };
  } catch (error) {
    // 4. Xử lý lỗi - không cần rollback user vì sẽ ở trạng thái unverified
    console.error('Failed to send verification email:', error);
    // Schedule retry later
    this.scheduleEmailRetry(savedUser.id, savedUser.email, savedUser.emailVerificationCode);
    
    return {
      message: 'User registered successfully! Verification email will be sent shortly.',
      userId: savedUser.id
    };
  }
}
```

#### 3. Matching và Friend Request Saga

**Luồng thành công:**
- **Bước 1:** Người dùng thực hiện swipe phải (like) trên một profile
- **Bước 2:** Matching Service kiểm tra xem có match không
- **Bước 3:** Nếu có match, tạo friend request và thông báo cho cả hai người dùng
- **Bước 4:** Notification Service gửi thông báo "It's a match!" cho cả hai người dùng

**Luồng thất bại và Compensating Transactions:**
- Nếu Notification Service không gửi được thông báo:
  - Friend request vẫn được tạo
  - Đặt lịch retry gửi thông báo
  - Hiển thị thông báo match khi người dùng mở ứng dụng lần tiếp theo

## Demo API

### 1. Đặt lịch hẹn API (Saga Flow)
`POST /api/appointments`
```json
{
  "toUserId": "b9ed81d6-6150-4de4-9237-64a55b4d9667",
  "activity": "Coffee Meeting",
  "activityType": "COFFEE",
  "date": "2025-08-20",
  "time": "14:30",
  "duration": 60,
  "location": {
    "name": "Starbucks Downtown",
    "address": "123 Main St",
    "coordinates": {
      "lat": 40.7128,
      "lng": -74.0060
    }
  },
  "notes": "Looking forward to meeting you!"
}
```

### 2. Đăng ký người dùng API (Saga Flow)
`POST /api/auth/register`
```json
{
  "username": "newuser2025",
  "email": "newuser@example.com",
  "password": "securePassword123",
  "confirmPassword": "securePassword123"
}
```

### 3. Swipe và Matching API (Saga Flow)
`POST /api/matching/swipe`
```json
{
  "fromUserId": "37f9ffe0-6227-4611-83d4-e4e8123df03e",
  "toUserId": "bfcd2f89-5261-4eb0-a685-916ea03ca087", 
  "direction": "right"
}
```

## Triển khai Saga Pattern

### 1. Saga Orchestration

Cho các luồng phức tạp, chúng tôi sử dụng pattern Orchestration với API Gateway làm Orchestrator:

```typescript
// Ví dụ: API Gateway orchestrating User Registration Saga
@Post('auth/register')
async register(@Body() registerDto: RegisterDto) {
  try {
    // Bước 1: Gọi Auth Service để tạo user
    const user = await this.authClient.register(registerDto).toPromise();
    
    // Bước 2: Gọi Notification Service để gửi email
    try {
      await this.notificationClient.sendVerificationEmail({
        userId: user.id,
        email: registerDto.email,
        code: user.verificationCode
      }).toPromise();
    } catch (notificationError) {
      // Bước bù trừ: Đánh dấu tài khoản cần gửi lại email
      await this.authClient.markForEmailRetry(user.id).toPromise();
      console.error('Failed to send email, scheduled for retry', notificationError);
    }
    
    return {
      success: true,
      message: 'Registration successful, please check your email'
    };
  } catch (error) {
    return {
      success: false,
      message: error.message
    };
  }
}
```

### 2. Saga Choreography

Cho các luồng đơn giản, chúng tôi sử dụng pattern Choreography với event-driven approach:

```typescript
// Ví dụ: Appointment Service reacting to status changes
@GrpcMethod('AppointmentService', 'UpdateAppointmentStatus')
async updateAppointmentStatus(payload: UpdateAppointmentStatusDto) {
  const appointment = await this.appointmentsService.updateStatus(
    payload.appointmentId, 
    payload.status,
    payload.userId
  );
  
  // Phát event cho các service khác phản ứng
  if (payload.status === AppointmentStatus.ACCEPTED) {
    await this.notificationClient.createNotification({
      userId: appointment.fromUserId,
      type: 'APPOINTMENT_ACCEPTED',
      title: 'Appointment Accepted',
      content: `Your appointment request has been accepted!`
    }).toPromise();
  }
  
  return appointment;
}
```

## Cấu trúc hệ thống và giao tiếp

### Giao thức gRPC
Các service giao tiếp với nhau thông qua gRPC protocol, sử dụng protobuf để định nghĩa interfaces:

```proto
// Ví dụ từ notification.proto
service NotificationService {
  rpc CreateNotification(CreateNotificationRequest) returns (Notification);
  rpc GetNotifications(UserRequest) returns (NotificationListResponse);
  rpc MarkAsRead(NotificationIdRequest) returns (Notification);
}
```

### Database per Service
Mỗi service có database riêng để đảm bảo tính độc lập:
- Auth Service: Quản lý users và authentication
- Appointment Service: Quản lý appointments
- Matching Service: Quản lý swipes và friend requests
- Notification Service: Quản lý notifications

## Triển khai & chạy demo

```bash
# Cài đặt dependencies
cd api-gateway && npm install
cd ../auth-nestjs-service && npm install
cd ../appointment-nestjs-service && npm install
cd ../matching-nestjs-service && npm install
cd ../notification-spring-boot-service && ./mvnw clean install

# Chạy toàn bộ hệ thống
cd .. && docker-compose up --build
```

Truy cập API Gateway tại `http://localhost:3000`.

## Tham khảo

- [Saga Pattern - Microservices](https://microservices.io/patterns/data/saga.html)
- [NestJS gRPC Transport](https://docs.nestjs.com/microservices/grpc)
- [gRPC Java](https://github.com/grpc/grpc-java)
