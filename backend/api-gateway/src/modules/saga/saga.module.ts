import { Module } from '@nestjs/common';
import { SagaController } from './saga.controller';
import { SagaOrchestrator } from './saga.orchestrator';

@Module({
  imports: [],
  providers: [SagaOrchestrator],
  controllers: [SagaController],
  exports: [SagaOrchestrator],
})
export class SagaModule {}
