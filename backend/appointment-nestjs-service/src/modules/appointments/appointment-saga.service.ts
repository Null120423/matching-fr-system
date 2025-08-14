import { Injectable } from '@nestjs/common';
import { Client, ClientGrpc, Transport } from '@nestjs/microservices';
import { join } from 'path';
import { lastValueFrom } from 'rxjs';
import { AppointmentEntity, AppointmentStatus } from 'src/entities';
import { AppointmentRepository } from 'src/repositories';
import { CreateAppointmentDto } from './dto';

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
export class AppointmentSagaService {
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

  constructor(private readonly repo: AppointmentRepository) {}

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
   * Saga flow cho việc tạo appointment
   * 1. Tạo appointment với trạng thái PENDING
   * 2. Gửi thông báo tới người nhận
   * 3. Nếu gửi thông báo thành công, cập nhật trạng thái thành CONFIRMED
   * 4. Nếu gửi thông báo thất bại, giữ trạng thái PENDING và retry sau
   */
  async createAppointmentSaga(
    fromUserId: string,
    createAppointmentDto: CreateAppointmentDto,
  ): Promise<AppointmentEntity> {
    // STEP 1: Tạo appointment với trạng thái PENDING
    console.log('[Saga] Step 1: Creating appointment with PENDING status');
    const dateOnly = new Date(createAppointmentDto.date);
    const [hours, minutes] = createAppointmentDto.time.split(':').map(Number);

    const datetime = new Date(dateOnly);
    datetime.setUTCHours(hours);
    datetime.setUTCMinutes(minutes);
    datetime.setUTCSeconds(0);
    datetime.setUTCMilliseconds(0);

    const newAppointment = new AppointmentEntity();
    newAppointment.fromUserId = fromUserId;
    newAppointment.toUserId = createAppointmentDto.toUserId;
    newAppointment.activity = createAppointmentDto.activity;
    newAppointment.activityType = createAppointmentDto.activityType;
    newAppointment.date = new Date(createAppointmentDto.date);
    newAppointment.time = createAppointmentDto.time;
    newAppointment.datetime = datetime;
    newAppointment.duration = createAppointmentDto.duration;
    newAppointment.location = createAppointmentDto.location;
    newAppointment.notes = createAppointmentDto.notes;
    newAppointment.status = AppointmentStatus.PENDING;

    // Lưu appointment với status PENDING
    const savedAppointment = await this.repo.save(newAppointment);
    console.log(`[Saga] Appointment created with ID: ${savedAppointment.id}`);

    try {
      // STEP 2: Gửi thông báo
      console.log('[Saga] Step 2: Sending notification to recipient');
      await lastValueFrom(
        this.notificationService.createNotification({
          userId: createAppointmentDto.toUserId,
          type: 'APPOINTMENT_REQUEST',
          title: 'New Appointment Request',
          content: `You have a new appointment request for ${createAppointmentDto.activity} on ${createAppointmentDto.date} at ${createAppointmentDto.time}`,
        }),
      );
      console.log('[Saga] Notification sent successfully');

      // STEP 3: Cập nhật trạng thái nếu thành công
      console.log('[Saga] Step 3: Updating appointment status to ACCEPTED');
      savedAppointment.status = AppointmentStatus.ACCEPTED;
      const updatedAppointment = await this.repo.save(savedAppointment);
      console.log(
        `[Saga] Appointment ${updatedAppointment.id} status updated to ACCEPTED`,
      );
      return updatedAppointment;
    } catch (error) {
      // STEP 4: Xử lý lỗi - giữ status PENDING và lên lịch retry sau
      console.error('[Saga] Failed to send notification:', error);
      console.log(
        '[Saga] Keeping appointment in PENDING status, scheduling retry later',
      );

      // Có thể triển khai retry logic ở đây hoặc sử dụng một message queue riêng
      this.scheduleNotificationRetry(
        savedAppointment.id,
        savedAppointment.toUserId,
      );

      return savedAppointment;
    }
  }

  /**
   * Saga flow cho việc update status của appointment
   * 1. Cập nhật trạng thái appointment
   * 2. Gửi thông báo tới người tạo appointment
   * 3. Nếu gửi thông báo thất bại, log lỗi và retry sau
   */
  async updateAppointmentStatusSaga(
    appointmentId: string,
    status: AppointmentStatus,
    userId: string,
  ): Promise<AppointmentEntity> {
    // STEP 1: Cập nhật trạng thái
    console.log(
      `[Saga] Step 1: Updating appointment ${appointmentId} status to ${status}`,
    );
    const appointment = await this.repo.findOne({
      where: { id: appointmentId },
    });

    if (!appointment) {
      throw new Error(`Appointment with ID ${appointmentId} not found`);
    }

    // Validate quyền cập nhật
    if (appointment.toUserId !== userId && appointment.fromUserId !== userId) {
      throw new Error('Unauthorized to update this appointment');
    }

    // Cập nhật trạng thái
    appointment.status = status;
    const updatedAppointment = await this.repo.save(appointment);
    console.log(`[Saga] Appointment status updated to ${status}`);

    try {
      // STEP 2: Gửi thông báo tới người tạo appointment
      console.log('[Saga] Step 2: Sending notification about status change');

      // Xác định người nhận thông báo (người còn lại)
      const recipientId =
        userId === appointment.fromUserId
          ? appointment.toUserId
          : appointment.fromUserId;

      // Tạo nội dung thông báo dựa trên trạng thái
      let title = 'Appointment Update';
      let content = `Your appointment has been updated to ${status}`;

      if (status === AppointmentStatus.ACCEPTED) {
        title = 'Appointment Accepted';
        content = `Your appointment request has been accepted!`;
      } else if (status === AppointmentStatus.DECLINED) {
        title = 'Appointment Declined';
        content = `Your appointment request has been declined.`;
      } else if (status === AppointmentStatus.CANCELLED) {
        title = 'Appointment Cancelled';
        content = `Your appointment has been cancelled.`;
      }

      await lastValueFrom(
        this.notificationService.createNotification({
          userId: recipientId,
          type: `APPOINTMENT_${status}`,
          title,
          content,
        }),
      );

      console.log('[Saga] Notification about status change sent successfully');
      return updatedAppointment;
    } catch (error) {
      // STEP 3: Xử lý lỗi - vẫn giữ status mới nhưng log lỗi
      console.error('[Saga] Failed to send status change notification:', error);

      // Không rollback trạng thái appointment, chỉ lên lịch retry gửi thông báo
      this.scheduleStatusNotificationRetry(appointmentId, status);

      return updatedAppointment;
    }
  }

  /**
   * Helper method để lên lịch retry gửi thông báo
   * Trong môi trường production, đây có thể là một message queue riêng
   */
  private scheduleNotificationRetry(
    appointmentId: string,
    recipientId: string,
  ) {
    console.log(
      `[Saga] Scheduling notification retry for appointment ${appointmentId}`,
    );

    // Giả lập schedule với setTimeout (trong production nên dùng Bull queue hoặc tương tự)
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    setTimeout(async () => {
      try {
        const appointment = await this.repo.findOne({
          where: { id: appointmentId },
        });

        if (appointment && appointment.status === AppointmentStatus.PENDING) {
          console.log(
            `[Saga] Retrying notification for appointment ${appointmentId}`,
          );

          await lastValueFrom(
            this.notificationService.createNotification({
              userId: recipientId,
              type: 'APPOINTMENT_REQUEST',
              title: 'New Appointment Request',
              // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
              content: `You have a new appointment request for ${appointment.activity} on ${appointment?.date}`,
            }),
          );

          console.log('[Saga] Retry notification sent successfully');

          // Cập nhật trạng thái thành CONFIRMED
          appointment.status = AppointmentStatus.ACCEPTED;
          await this.repo.save(appointment);
        }
      } catch (error) {
        console.error('[Saga] Retry notification failed:', error);
        // Có thể thử lại hoặc đánh dấu cần can thiệp thủ công
      }
    }, 60000); // retry sau 1 phút
  }

  /**
   * Helper method để lên lịch retry gửi thông báo thay đổi trạng thái
   */
  private scheduleStatusNotificationRetry(
    appointmentId: string,
    status: AppointmentStatus,
  ) {
    console.log(
      `[Saga] Scheduling status notification retry for appointment ${appointmentId}`,
    );

    // Sẽ triển khai tương tự như trên
    // eslint-disable-next-line @typescript-eslint/no-misused-promises, @typescript-eslint/require-await
    setTimeout(async () => {
      // Logic retry
      console.log({
        status,
      });
    }, 60000);
  }
}
