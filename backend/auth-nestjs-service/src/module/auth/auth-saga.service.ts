/* eslint-disable @typescript-eslint/no-misused-promises */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, ClientGrpc, Transport } from '@nestjs/microservices';
import { randomBytes } from 'crypto';
import { join } from 'path';
import { lastValueFrom } from 'rxjs';
import { UserEntity } from 'src/entities';
import { UserRepository } from 'src/repositories/user.repository';
import { SignUpRequestDTO } from './dto';

// Interface cho Notification Service gRPC client
interface NotificationServiceGrpc {
  createNotification(data: {
    userId: string;
    type: string;
    content: string;
    title: string;
    expoToken?: string;
  }): any;
}

@Injectable()
export class AuthSagaService {
  @Client({
    transport: Transport.GRPC,
    options: {
      url: process.env.NOTIFICATION_SERVICE_URL || '0.0.0.0:50053',
      package: 'notification',
      protoPath: join(__dirname, '../../../../../proto/notification.proto'),
    },
  })
  private readonly notificationClient: ClientGrpc;
  private notificationService: NotificationServiceGrpc;

  constructor(
    private readonly repo: UserRepository,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit() {
    this.notificationService =
      this.notificationClient.getService<NotificationServiceGrpc>(
        'NotificationService',
      );
    console.log(
      '[Saga] notificationService methods:',
      Object.keys(this.notificationService),
    );
  }

  /**
   * Saga flow cho đăng ký người dùng
   * 1. Tạo tài khoản người dùng với trạng thái chưa xác thực
   * 2. Gửi email xác thực
   * 3. Nếu gửi email thất bại, giữ tài khoản chưa xác thực và lên lịch retry sau
   */
  async signUpSaga(signUpDTO: SignUpRequestDTO) {
    // Kiểm tra user đã tồn tại chưa
    console.log('[Saga] Step 1: Checking if user already exists');
    if (await this.repo.findOneBy({ username: signUpDTO.username })) {
      throw new UnauthorizedException('User already exists!');
    }

    if (signUpDTO.password !== signUpDTO.confirmPassword) {
      throw new UnauthorizedException('Password not match!');
    }

    console.log('[Saga] Step 2: Creating new user with unverified status');
    // Tạo mã xác thực ngẫu nhiên
    const verificationCode = this.generateVerificationCode();

    // Tạo tài khoản mới với trạng thái chưa xác thực
    const newUser = new UserEntity();
    newUser.username = signUpDTO.username;
    newUser.password = signUpDTO.password;
    newUser.email = signUpDTO.email;
    newUser.emailVerificationCode = verificationCode;
    newUser.isEmailVerified = false;

    // Lưu user vào database
    const savedUser = await this.repo.save(newUser);
    console.log(`[Saga] User created with ID: ${savedUser.id}`);

    try {
      // Bước 3: Gửi email xác thực
      console.log('[Saga] Step 3: Sending verification email');
      await lastValueFrom(
        this.notificationService.createNotification({
          userId: savedUser.id,
          type: 'EMAIL_VERIFICATION',
          title: 'Verify your email',
          content: `Your verification code is: ${verificationCode}. Please use this code to verify your account.`,
        }),
      );

      console.log('[Saga] Verification email sent successfully');
      return {
        message:
          'User registered successfully! Please check your email for verification.',
        userId: savedUser.id,
      };
    } catch (error) {
      // Bước 4: Xử lý lỗi - không rollback user, giữ trạng thái unverified và lên lịch retry
      console.error('[Saga] Failed to send verification email:', error);

      // Lên lịch retry gửi email xác thực
      this.scheduleEmailRetry(savedUser.id, savedUser.email, verificationCode);

      return {
        message:
          'User registered successfully! Verification email will be sent shortly.',
        userId: savedUser.id,
      };
    }
  }

  /**
   * Saga flow cho việc xác thực email
   */
  async verifyEmailSaga(userId: string, code: string) {
    console.log(`[Saga] Step 1: Verifying email for user ${userId}`);
    // Tìm user
    const user = await this.repo.findOne({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Kiểm tra mã xác thực
    if (user.emailVerificationCode !== code) {
      throw new UnauthorizedException('Invalid verification code');
    }

    console.log('[Saga] Step 2: Updating user status to verified');
    // Cập nhật trạng thái xác thực
    user.isEmailVerified = true;
    user.emailVerificationCode = '';

    await this.repo.save(user);
    console.log(`[Saga] User ${userId} email verified successfully`);

    try {
      // Gửi thông báo xác thực thành công
      console.log('[Saga] Step 3: Sending verification success notification');
      await lastValueFrom(
        this.notificationService.createNotification({
          userId: user.id,
          type: 'EMAIL_VERIFIED',
          title: 'Email Verified',
          content:
            'Your email has been verified successfully. You can now use all features of our application.',
        }),
      );

      console.log('[Saga] Verification success notification sent');
      return { message: 'Email verified successfully' };
    } catch (error) {
      // Xử lý lỗi - không cần rollback vì việc xác thực đã hoàn thành
      console.error(
        '[Saga] Failed to send verification success notification:',
        error,
      );
      return { message: 'Email verified successfully' };
    }
  }

  /**
   * Helper method để tạo mã xác thực ngẫu nhiên
   */
  private generateVerificationCode(): string {
    return randomBytes(4).toString('hex');
  }

  /**
   * Helper method để lên lịch retry gửi email xác thực
   */
  private scheduleEmailRetry(
    userId: string,
    email: string,
    verificationCode: string,
  ) {
    console.log(`[Saga] Scheduling email retry for user ${userId}`);

    // Giả lập schedule với setTimeout (trong production nên dùng Bull queue hoặc tương tự)
    setTimeout(async () => {
      try {
        console.log(`[Saga] Retrying verification email for user ${userId}`);

        await lastValueFrom(
          this.notificationService.createNotification({
            userId: userId,
            type: 'EMAIL_VERIFICATION',
            title: 'Verify your email',
            content: `Your verification code is: ${verificationCode}. Please use this code to verify your account.`,
          }),
        );

        console.log('[Saga] Retry verification email sent successfully');
      } catch (error) {
        console.error('[Saga] Retry verification email failed:', error);
        // Có thể thử lại hoặc đánh dấu cần can thiệp thủ công
      }
    }, 60000); // retry sau 1 phút
  }
}
