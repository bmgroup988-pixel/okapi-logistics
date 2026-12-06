import { Controller, Get, Query } from '@nestjs/common';
import { RequirePermissions } from '../auth/decorators';
import { MessagerieService } from './messagerie.service';

/** Envoi des codes : état des canaux et journal des messages (sans code ni texte). */
@Controller('admin/messagerie')
export class MessagerieController {
  constructor(private readonly messagerie: MessagerieService) {}

  @Get()
  @RequirePermissions('audit:read')
  async etat(@Query('limite') limite?: string) {
    const journal = await this.messagerie.journal(Number(limite) || 100);
    return {
      canaux: this.messagerie.etat(),
      journal: journal.map((m) => ({ ...m, id: m.id.toString() })),
    };
  }
}
