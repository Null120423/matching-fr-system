import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppController } from './app.controller';
import { CONSTANTS } from './contanst';
import { AppointmentController } from './modules/appointment/appointment.controller';
import { AuthModule } from './modules/auth/auth.module';
import { MatchingUploadController } from './modules/matching-upload/matching-upload.controller';
import { NotificationController } from './modules/notification/notification.controller';
import { SagaModule } from './modules/saga/saga.module';
import { UserController } from './modules/user/user.controller';

@Module({
  imports: [
    JwtModule.register({
      secret: CONSTANTS.JWT_SECRET,
      signOptions: { expiresIn: CONSTANTS.JWT_EXPIRATION_TIME },
    }),
    AuthModule,
    SagaModule,
  ],
  controllers: [
    AppController,
    UserController,
    AppointmentController,
    MatchingUploadController,
    NotificationController,
  ],
  providers: [],
})
export class AppModule {}
