import { Global, Module } from '@nestjs/common';
import { CodesService } from './codes.service';
import { ConfirmationService } from './confirmation.service';
import { MessagerieController } from './messagerie.controller';
import { MessagerieService } from './messagerie.service';

/** Codes à usage unique par SMS, WhatsApp et e-mail (repris d'OKAPI PAY). */
@Global()
@Module({
  controllers: [MessagerieController],
  providers: [MessagerieService, CodesService, ConfirmationService],
  exports: [MessagerieService, CodesService, ConfirmationService],
})
export class MessagerieModule {}
