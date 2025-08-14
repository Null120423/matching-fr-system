import { Injectable } from '@nestjs/common';
import { Client, ClientGrpc, Transport } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { join } from 'path';
import { lastValueFrom } from 'rxjs';
import { FriendRequestEntity, SwipeEntity } from 'src/entities';
import { Repository } from 'typeorm';
import { CreateSwipeDto } from './dto/create-swipe.dto';

// Định nghĩa Direction enum cho swipe
enum SwipeDirection {
  LEFT = 'left',
  RIGHT = 'right',
}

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
export class MatchingSagaService {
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
    @InjectRepository(SwipeEntity)
    private swipeRepo: Repository<SwipeEntity>,
    @InjectRepository(FriendRequestEntity)
    private friendRequestRepo: Repository<FriendRequestEntity>,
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
   * Saga flow cho swipe và match
   * 1. Lưu thông tin swipe
   * 2. Kiểm tra xem có match không (người kia đã swipe right chưa)
   * 3. Nếu match, tạo friend request và gửi thông báo
   */
  async createSwipeSaga(
    createSwipeDto: CreateSwipeDto,
  ): Promise<{ match: boolean; friendRequest?: FriendRequestEntity }> {
    // STEP 1: Lưu thông tin swipe
    console.log('[Saga] Step 1: Creating swipe record');
    const newSwipe = new SwipeEntity();
    newSwipe.swiperId = createSwipeDto.swiperId;
    newSwipe.swipedId = createSwipeDto.swipedId;
    newSwipe.action = createSwipeDto.action as any;

    await this.swipeRepo.save(newSwipe);
    console.log(
      `[Saga] Swipe created from ${createSwipeDto.swiperId} to ${createSwipeDto.swipedId} with action ${createSwipeDto.action}`,
    );

    // Nếu swipe left, kết thúc flow
    // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-comparison
    if (createSwipeDto.action === SwipeDirection.LEFT) {
      return { match: false };
    }

    // STEP 2: Kiểm tra xem có match không
    console.log('[Saga] Step 2: Checking for match');
    const matchingSwipe = await this.swipeRepo.findOne({
      where: {
        swipedId: createSwipeDto.swipedId,
        swiperId: createSwipeDto.swiperId,
        action: createSwipeDto.action,
      } as any,
    });

    // Nếu không tìm thấy match, kết thúc flow
    if (!matchingSwipe) {
      console.log('[Saga] No match found');
      return { match: false };
    }

    // STEP 3: Tạo friend request khi có match
    console.log('[Saga] Step 3: Match found! Creating friend request');
    const newFriendRequest = new FriendRequestEntity();
    newFriendRequest.senderId = createSwipeDto.swiperId;
    newFriendRequest.receiverId = createSwipeDto.swipedId;
    newFriendRequest.status = 'pending' as any;

    const savedFriendRequest =
      await this.friendRequestRepo.save(newFriendRequest);
    console.log(
      `[Saga] Friend request created with ID: ${savedFriendRequest.id}`,
    );

    // STEP 4: Gửi thông báo match cho cả hai người dùng
    try {
      console.log('[Saga] Step 4: Sending match notifications');

      // Gửi thông báo cho người tạo swipe
      await lastValueFrom(
        this.notificationService.createNotification({
          userId: createSwipeDto.swipedId,
          type: 'MATCH',
          title: "It's a Match!",
          content: `You and another user have matched! You can now start chatting.`,
        }),
      );

      // Gửi thông báo cho người được swipe
      await lastValueFrom(
        this.notificationService.createNotification({
          userId: createSwipeDto.swiperId,
          type: 'MATCH',
          title: "It's a Match!",
          content: `You and another user have matched! You can now start chatting.`,
        }),
      );

      console.log('[Saga] Match notifications sent successfully');
      return { match: true, friendRequest: savedFriendRequest };
    } catch (error) {
      // Xử lý lỗi - vẫn giữ friend request nhưng lên lịch retry gửi thông báo
      console.error('[Saga] Failed to send match notification:', error);

      // Lên lịch retry gửi thông báo match
      this.scheduleMatchNotificationRetry(
        createSwipeDto.swipedId,
        createSwipeDto.swiperId,
      );

      return { match: true, friendRequest: savedFriendRequest };
    }
  }

  /**
   * Saga flow cho việc cập nhật trạng thái friend request
   */
  async updateFriendRequestStatusSaga(
    friendRequestId: string,
    status: string,
    userId: string,
  ): Promise<FriendRequestEntity> {
    // STEP 1: Cập nhật trạng thái friend request
    console.log(
      `[Saga] Step 1: Updating friend request ${friendRequestId} status to ${status}`,
    );
    const friendRequest = await this.friendRequestRepo.findOne({
      where: { id: friendRequestId },
    });

    if (!friendRequest) {
      throw new Error(`Friend request with ID ${friendRequestId} not found`);
    }

    // Validate quyền cập nhật
    if (friendRequest.receiverId !== userId) {
      throw new Error('Unauthorized to update this friend request');
    }

    // Cập nhật trạng thái
    friendRequest.status = status as any;
    const updatedFriendRequest =
      await this.friendRequestRepo.save(friendRequest);
    console.log(`[Saga] Friend request status updated to ${status}`);

    try {
      // STEP 2: Gửi thông báo tới người gửi friend request
      console.log('[Saga] Step 2: Sending notification about status change');

      let title = 'Friend Request Update';
      let content = `Your friend request has been updated to ${status}`;

      if (status === 'accepted') {
        title = 'Friend Request Accepted';
        content = `Your friend request has been accepted! You can now chat with this user.`;
      } else if (status === 'declined') {
        title = 'Friend Request Declined';
        content = `Your friend request has been declined.`;
      }

      await lastValueFrom(
        this.notificationService.createNotification({
          userId: friendRequest.senderId,
          type: `FRIEND_REQUEST_${status.toUpperCase()}`,
          title,
          content,
        }),
      );

      console.log(
        '[Saga] Friend request status notification sent successfully',
      );
      return updatedFriendRequest;
    } catch (error) {
      // STEP 3: Xử lý lỗi - vẫn giữ status mới nhưng lên lịch retry gửi thông báo
      console.error(
        '[Saga] Failed to send friend request status notification:',
        error,
      );

      // Lên lịch retry
      this.scheduleFriendRequestStatusNotificationRetry(
        friendRequest.senderId,
        status,
      );

      return updatedFriendRequest;
    }
  }

  /**
   * Helper method để lên lịch retry gửi thông báo match
   */
  private scheduleMatchNotificationRetry(fromUserId: string, toUserId: string) {
    console.log(
      `[Saga] Scheduling match notification retry for users ${fromUserId} and ${toUserId}`,
    );
    // Giả lập schedule với setTimeout (trong production nên dùng Bull queue hoặc tương tự)
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    setTimeout(async () => {
      try {
        console.log(
          `[Saga] Retrying match notification for users ${fromUserId} and ${toUserId}`,
        );

        // Gửi lại thông báo cho cả hai người dùng
        await lastValueFrom(
          this.notificationService.createNotification({
            userId: fromUserId,
            type: 'MATCH',
            title: "It's a Match!",
            content: `You and another user have matched! You can now start chatting.`,
          }),
        );

        await lastValueFrom(
          this.notificationService.createNotification({
            userId: toUserId,
            type: 'MATCH',
            title: "It's a Match!",
            content: `You and another user have matched! You can now start chatting.`,
          }),
        );

        console.log('[Saga] Retry match notifications sent successfully');
      } catch (error) {
        console.error('[Saga] Retry match notification failed:', error);
      }
    }, 60000); // retry sau 1 phút
  }

  /**
   * Helper method để lên lịch retry gửi thông báo friend request status
   */
  private scheduleFriendRequestStatusNotificationRetry(
    userId: string,
    status: string,
  ) {
    console.log(
      `[Saga] Scheduling friend request status notification retry for user ${userId}`,
    );

    // Giả lập schedule với setTimeout
    // eslint-disable-next-line @typescript-eslint/no-misused-promises, @typescript-eslint/require-await
    setTimeout(async () => {
      // Logic retry
      console.log(status);
    }, 60000);
  }
}
