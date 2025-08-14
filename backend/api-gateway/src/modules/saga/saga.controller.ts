import { Body, Controller, Post, Request } from '@nestjs/common';
import { SagaOrchestrator } from './saga.orchestrator';

@Controller('saga')
export class SagaController {
  constructor(private readonly sagaOrchestrator: SagaOrchestrator) {}

  /**
   * API cho đăng ký người dùng (Orchestrated Saga)
   */
  @Post('register')
  async register(@Body() registerData: any) {
    return this.sagaOrchestrator.registerUserSaga(registerData);
  }

  /**
   * API cho tạo appointment (Orchestrated Saga)
   * Yêu cầu xác thực JWT
   */
  @Post('appointments')
  async createAppointment(@Body() appointmentData: any, @Request() req) {
    return this.sagaOrchestrator.createAppointmentSaga(
      appointmentData,
      req.user.id,
    );
  }

  /**
   * API cho swipe và matching (Orchestrated Saga)
   * Yêu cầu xác thực JWT
   */
  @Post('swipe')
  async createSwipe(@Body() swipeData: any, @Request() req) {
    // Thêm userId của người đăng nhập vào từ JWT
    const completeSwipeData = {
      ...swipeData,
      fromUserId: req.user.id,
    };
    return this.sagaOrchestrator.createSwipeSaga(completeSwipeData);
  }
}
