import { z } from 'zod';
import { painelAgenda, mudarCompromisso, textoConfirmacao, textoCancelamento, horariosLivres } from '../agenda.js';
import { enviarTexto } from '../whatsapp.js';
import { formatarSP } from '../horarios.js';

export default {
  nome: 'agenda_do_diretor',
  titulo: 'Agenda do Diretor',
  descricao: 'Mostra os compromissos marcados pela Central e os próximos horários livres do Prof. Isaías; confirma ou cancela um compromisso (a pessoa é avisada pelo WhatsApp). Só confirme ou cancele quando o Diretor pedir.',
  parametros: { acao: z.enum(['ver', 'confirmar', 'cancelar']).default('ver'), id: z.string().optional() },
  async executar({ acao, id }) {
    if (acao !== 'ver' && id) {
      const c = mudarCompromisso(id, acao === 'confirmar' ? 'confirmado' : 'cancelado');
      await enviarTexto(c.contato, acao === 'confirmar' ? textoConfirmacao(c) : textoCancelamento(c), { doAtendente: true }).catch(() => {});
    }
    const p = painelAgenda();
    return {
      compromissos: p.compromissos.map((c) => ({ id: c.id, quando: formatarSP(c.inicio), nome: c.nome, assunto: c.assunto, tipo: c.tipo, status: c.status })),
      proximosLivres: horariosLivres({ maximo: 6 }).map((h) => h.texto),
    };
  },
};
