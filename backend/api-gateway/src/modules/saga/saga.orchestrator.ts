import { Injectable } from '@nestjs/common';
import { Client, ClientGrpc, Transport } from '@nestjs/microservices';
import { join } from 'path';
import { lastValueFrom } from 'rxjs';

// Interface cho Auth Service gRPC client
interface AuthServiceGrpc {
  signUp(data: {
    username: string;
    email: string;
    password: string;
    confirmPassword: string;
  }): any;

  verifyEmail(data: { userId: string; code: string }): any;
}

// Interface cho Appointment Service gRPC client
interface AppointmentServiceGrpc {
  createAppointment(data: any): any;
  updateAppointmentStatus(data: any): any;
}

// Interface cho Matching Service gRPC client
interface MatchingServiceGrpc {
  createSwipe(data: any): any;
  updateFriendRequestStatus(data: any): any;
}

// Interface cho Notification Service gRPC client
interface NotificationServiceGrpc {
  createNotification(data: any): any;
}

/**
 * SagaOrchestrator là class quản lý và điều phối các saga trong hệ thống
 * Nó sử dụng pattern Orchestrator để điều phối các bước trong một saga
 */
@Injectable()
export class SagaOrchestrator {
  @Client({
    transport: Transport.GRPC,
    options: {
      url: process.env.AUTH_SERVICE_URL || '0.0.0.0:50051',
      package: 'auth',
      protoPath: join(__dirname, '../../../../proto/auth.proto'),
    },
  })
  private readonly authClient: ClientGrpc;
  private authService: AuthServiceGrpc;

  @Client({
    transport: Transport.GRPC,
    options: {
      url: process.env.APPOINTMENT_SERVICE_URL || '0.0.0.0:50052',
      package: 'appointment',
      protoPath: join(__dirname, '../../../../proto/appointment.proto'),
    },
  })
  private readonly appointmentClient: ClientGrpc;
  private appointmentService: AppointmentServiceGrpc;

  @Client({
    transport: Transport.GRPC,
    options: {
      url: process.env.MATCHING_SERVICE_URL || '0.0.0.0:50054',
      package: 'matching',
      protoPath: join(__dirname, '../../../../proto/matching.proto'),
    },
  })
  private readonly matchingClient: ClientGrpc;
  private matchingService: MatchingServiceGrpc;

  @Client({
    transport: Transport.GRPC,
    options: {
      url: process.env.NOTIFICATION_SERVICE_URL || '0.0.0.0:50053',
      package: 'notification',
      protoPath: join(__dirname, '../../../../proto/notification.proto'),
    },
  })
  private readonly notificationClient: ClientGrpc;
  private notificationService: NotificationServiceGrpc;

  onModuleInit() {
    this.authService =
      this.authClient.getService<AuthServiceGrpc>('AuthService');
    this.appointmentService =
      this.appointmentClient.getService<AppointmentServiceGrpc>(
        'AppointmentService',
      );
    this.matchingService =
      this.matchingClient.getService<MatchingServiceGrpc>('MatchingService');
    this.notificationService =
      this.notificationClient.getService<NotificationServiceGrpc>(
        'NotificationService',
      );
  }

  /**
   * Orchestrated Saga cho đăng ký người dùng
   * API Gateway điều phối toàn bộ quá trình và xử lý các lỗi
   */
  async registerUserSaga(registerData: {
    username: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) {
    try {
      console.log(
        '[Orchestrator] Step 1: Sending user registration to Auth Service',
      );
      // Bước 1: Tạo tài khoản người dùng qua Auth Service
      const user = await lastValueFrom<any>(
        this.authService.signUp(registerData),
      );

      try {
        console.log('[Orchestrator] Step 2: Sending welcome notification');
        // Bước 2: Gửi thông báo chào mừng
        await lastValueFrom(
          this.notificationService.createNotification({
            userId: user.id,
            type: 'WELCOME',
            title: 'Welcome to our platform!',
            content:
              'Thank you for registering. We hope you enjoy our service.',
          }),
        );
      } catch (notificationError) {
        // Ghi log lỗi nhưng không cần compensating transaction
        console.error(
          '[Orchestrator] Failed to send welcome notification:',
          notificationError,
        );
      }

      return {
        success: true,
        message: user.message,
        userId: user.userId,
      };
    } catch (error) {
      console.error('[Orchestrator] User registration saga failed:', error);
      return {
        success: false,
        message: error.message || 'Failed to register user',
      };
    }
  }

  /**
   * Orchestrated Saga cho tạo appointment
   */
  async createAppointmentSaga(appointmentData: any, userId: string) {
    try {
      console.log(
        '[Orchestrator] Step 1: Creating appointment via Appointment Service',
      );
      // Thêm thông tin người tạo appointment
      const appointmentRequest = {
        ...appointmentData,
        fromUserId: userId,
      };

      // Bước 1: Tạo appointment
      const appointment = await lastValueFrom(
        this.appointmentService.createAppointment(appointmentRequest),
      );

      try {
        // Bước 2: Gửi thông báo cho người được mời
        console.log('[Orchestrator] Step 2: Sending notification to recipient');
        await lastValueFrom(
          this.notificationService.createNotification({
            userId: appointmentData.toUserId,
            type: 'APPOINTMENT_REQUEST',
            title: 'New Appointment Request',
            content: `You have a new appointment request for ${appointmentData.activity} on ${appointmentData.date}`,
          }),
        );
      } catch (notificationError) {
        // Ghi log lỗi nhưng không rollback appointment
        console.error(
          '[Orchestrator] Failed to send appointment notification:',
          notificationError,
        );
      }

      return {
        success: true,
        appointment,
      };
    } catch (error) {
      console.error('[Orchestrator] Create appointment saga failed:', error);
      return {
        success: false,
        message: error.message || 'Failed to create appointment',
      };
    }
  }

  /**
   * Orchestrated Saga cho swipe và matching
   */
  async createSwipeSaga(swipeData: {
    fromUserId: string;
    toUserId: string;
    direction: string;
  }) {
    try {
      console.log('[Orchestrator] Step 1: Creating swipe via Matching Service');
      // Bước 1: Tạo swipe record
      const swipeResult = await lastValueFrom<any>(
        this.matchingService.createSwipe(swipeData),
      );

      // Nếu không có match, kết thúc saga
      if (!swipeResult.match) {
        return {
          success: true,
          match: false,
        };
      }

      // Nếu có match, gửi thông báo cho cả hai người dùng
      try {
        console.log(
          '[Orchestrator] Step 2: Sending match notifications to both users',
        );
        await Promise.all([
          lastValueFrom(
            this.notificationService.createNotification({
              userId: swipeData.fromUserId,
              type: 'MATCH',
              title: "It's a Match!",
              content: `You and another user have matched! You can now start chatting.`,
            }),
          ),
          lastValueFrom(
            this.notificationService.createNotification({
              userId: swipeData.toUserId,
              type: 'MATCH',
              title: "It's a Match!",
              content: `You and another user have matched! You can now start chatting.`,
            }),
          ),
        ]);
      } catch (notificationError) {
        // Ghi log lỗi nhưng không rollback match
        console.error(
          '[Orchestrator] Failed to send match notifications:',
          notificationError,
        );
      }

      return {
        success: true,
        match: true,
        friendRequest: swipeResult.friendRequest,
      };
    } catch (error) {
      console.error('[Orchestrator] Swipe saga failed:', error);
      return {
        success: false,
        message: error.message || 'Failed to process swipe',
      };
    }
  }
}
